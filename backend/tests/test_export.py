# ruff: noqa: F811
"""Exportar a Excel: el archivo trae lo que la persona ve y nada mas."""

from __future__ import annotations

import io
import re
import uuid
import zipfile
from datetime import UTC, date, datetime

from app.services.export import Row, build_workbook
from tests.test_access import (  # noqa: F401  (fixtures)
    ADMIN,
    client,
    db_session,
    google_login,
)
from tests.test_workspaces import OTHER, REVIEWER, login_as, people  # noqa: F401


def strings(content: bytes) -> str:
    """Todo el texto del libro: cadenas compartidas y nombres de hojas."""
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        return z.read("xl/sharedStrings.xml").decode() + z.read("xl/workbook.xml").decode()


def sheet_xml(content: bytes, n: int) -> str:
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        return z.read(f"xl/worksheets/sheet{n}.xml").decode()


def charts(content: bytes) -> int:
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        return sum(1 for n in z.namelist() if re.match(r"xl/charts/chart\d+\.xml", n))


def test_revisor_exporta_solo_lo_suyo(client, people, monkeypatch):
    c = login_as(monkeypatch, REVIEWER)
    r = c.get("/invoices/export.xlsx")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats")
    assert "attachment" in r.headers["content-disposition"]
    text = strings(r.content)
    assert "amigo.pdf" in text
    assert "otra.pdf" not in text and "vitrina.pdf" not in text
    assert "Dueño" not in text


def test_demo_exporta_solo_la_vitrina(client, people):
    client.post("/auth/demo")
    text = strings(client.get("/invoices/export.xlsx").content)
    assert "vitrina.pdf" in text
    assert "amigo.pdf" not in text and "otra.pdf" not in text


def test_admin_exporta_todo_con_el_dueno(client, people, monkeypatch):
    c = login_as(monkeypatch, ADMIN)
    text = strings(c.get("/invoices/export.xlsx").content)
    for name in ("vitrina.pdf", "amigo.pdf", "otra.pdf"):
        assert name in text
    assert "Dueño" in text


def _row(**kw) -> Row:
    base = dict(
        document_id=uuid.uuid4(),
        filename="f.pdf",
        status="Verificada",
        uploaded_at=datetime(2026, 11, 1, tzinfo=UTC),
        owner=None,
        pending_fields=0,
        currency="USD",
    )
    base.update(kw)
    return Row(**base)


def test_libro_completo_con_meses_huecos_monedas_y_lineas():
    rows = [
        _row(
            issue_date=date(2026, 1, 10),
            vendor_name="Super Selectos",
            total=100.0,
            subtotal=88.5,
            tax_amount=11.5,
            line_items=[
                {"description": "Cemento", "quantity": 2, "unit_price": 10, "amount": 20}
            ],
        ),
        _row(issue_date=date(2026, 3, 5), vendor_name="SUPER SELECTOS", total=50.0),
        _row(
            issue_date=date(2026, 3, 6),
            vendor_name="Ferre*Max",
            total=30.0,
            status="Por revisar",
            pending_fields=2,
        ),
        _row(issue_date=date(2026, 2, 1), vendor_name="Tienda", total=999.0, currency="EUR"),
        _row(status="No se pudo leer"),
    ]
    content = build_workbook(rows, owner_label="Facturas de prueba", with_owner=False)
    text = strings(content)
    for sheet in ("Resumen", "Facturas", "Por mes", "Por proveedor", "Detalle"):
        assert f'name="{sheet}"' in text
    assert charts(content) == 3
    # Enero, febrero (vacio en USD) y marzo: el hueco se ve.
    months = sheet_xml(content, 3)
    assert months.count("EDATE") >= 3 * 3
    # El mes mas alto y el proveedor principal, en USD y sin el EUR.
    assert "Enero 2026" in text
    # Mismo proveedor escrito distinto: una sola fila en Por proveedor.
    assert "Super Selectos" in text
    assert "1 en otra moneda" in text
    # El nombre con comodin va con valor fijo, no con SUMIFS.
    vendors = sheet_xml(content, 4)
    assert vendors.count("SUMIFS") == 1


def test_sin_sesion_no_hay_excel(client):
    assert client.get("/invoices/export.xlsx").status_code == 401


def test_libro_vacio_igual_se_abre():
    content = build_workbook([], owner_label="Nadie", with_owner=False)
    text = strings(content)
    assert "Todavía no hay facturas" in text
    assert charts(content) == 0
