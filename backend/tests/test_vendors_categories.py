# Las fixtures se importan y pytest las inyecta por nombre; ruff lo ve como
# redefinicion.
# ruff: noqa: F811
"""Proveedores unificados y categorias de gasto."""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import Document, DocumentStatus, ExtractedField, Invoice, User
from app.services import analyst, categories
from app.services.export import build_workbook
from app.services.extraction import InvoiceExtraction, heuristic_extraction
from app.services.vendors import (
    assign_canonical,
    canonicalize_owner,
    display_name,
    vendor_key,
)
from tests.test_access import ADMIN, client, db_session, google_login  # noqa: F401
from tests.test_analyst import scope_of
from tests.test_export import _row, charts, sheet_xml, strings
from tests.test_workspaces import OTHER, REVIEWER, login_as, people  # noqa: F401

# --- Normalizacion ---


def test_clave_sin_acentos_ni_sufijo_legal():
    assert display_name("Ferreteria El Constructor, S.A. de C.V.") == (
        "Ferreteria El Constructor"
    )
    assert display_name("Cuscatlans S.A. do C.V.") == "Cuscatlans"
    assert display_name("Servicios informaticos Pipil, S.A.") == (
        "Servicios informaticos Pipil"
    )
    assert display_name("Agro  Lopez, S. de R.L. de C.V.") == "Agro Lopez"
    # Un nombre que es solo el sufijo no queda vacio.
    assert display_name("S.A.") == "S.A."
    assert vendor_key("Ferretería El Constructor") == vendor_key(
        "Ferreteria El Constructor, S.A. de C.V."
    )
    assert vendor_key("CAFÉ de Altura   Ahuachapán") == "cafe de altura ahuachapan"


# --- Agrupacion contra la base ---


def _invoice(db, owner_id, vendor: str, total: float = 10, category: str | None = None):
    doc = Document(
        filename=f"{uuid.uuid4().hex[:6]}.pdf",
        mime_type="application/pdf",
        size_bytes=1,
        content_hash=uuid.uuid4().hex,
        storage_path="/nada",
        status=DocumentStatus.completed,
        owner_id=owner_id,
    )
    db.add(doc)
    db.flush()
    db.add(Invoice(document_id=doc.id, vendor_name=vendor, total=total, category=category))
    db.flush()
    return doc


def _canon(db, owner_id) -> dict[str, str]:
    rows = db.execute(
        select(Invoice.vendor_name, Invoice.vendor_canonical)
        .join(Document, Document.id == Invoice.document_id)
        .where(Document.owner_id == owner_id)
    ).all()
    return {r.vendor_name: r.vendor_canonical for r in rows}


def test_variantes_se_unen_y_proveedores_distintos_no(db_session, people):
    with db_session() as db:
        owner = db.scalar(select(User.id).where(User.email == REVIEWER))
        names = [
            "Ferreteria El Constructor, S.A. de C.V.",
            "Ferretería El Constructor",
            "Ferretena El Constructor",
            "Cafe de Altura Ahuachapan, S.A. de C.V.",
            "Café de Altura Ahuachapán",
            "Super Selectos",
            "Super Repuestos",
            "Farmacia San Nicolás",
            "Farmacia San Vicente",
        ]
        for name in names:
            _invoice(db, owner, name)
        canonicalize_owner(db, owner, only_missing=True)
        db.commit()
        canon = _canon(db, owner)

    ferre = {canon[n] for n in names[:3]}
    assert ferre == {"Ferretería El Constructor"}
    assert {canon[n] for n in names[3:5]} == {"Café de Altura Ahuachapán"}
    assert canon["Super Selectos"] != canon["Super Repuestos"]
    assert canon["Farmacia San Nicolás"] != canon["Farmacia San Vicente"]


def test_agrupacion_es_por_dueno_y_renombra_con_la_mejor_variante(db_session, people):
    with db_session() as db:
        mine = db.scalar(select(User.id).where(User.email == REVIEWER))
        other = db.scalar(select(User.id).where(User.email == OTHER))
        doc = _invoice(db, mine, "Ferreteria El Constructor, S.A. de C.V.")
        invoice = db.scalar(select(Invoice).where(Invoice.document_id == doc.id))
        invoice.vendor_canonical = assign_canonical(db, mine, invoice.vendor_name)
        db.flush()
        assert invoice.vendor_canonical == "Ferreteria El Constructor"

        # La otra cuenta no entra al grupo de esta (aunque se escriba distinto).
        other_doc = _invoice(db, other, "Ferretería El Constructorr")
        other_inv = db.scalar(select(Invoice).where(Invoice.document_id == other_doc.id))
        other_inv.vendor_canonical = assign_canonical(db, other, other_inv.vendor_name)
        db.flush()
        assert other_inv.vendor_canonical == "Ferretería El Constructorr"

        # Llega la variante con acentos a la misma cuenta: el grupo se renombra.
        canonical = assign_canonical(db, mine, "Ferretería El Constructor")
        assert canonical == "Ferretería El Constructor"
        db.commit()
        db.refresh(invoice)
        db.refresh(other_inv)
        assert invoice.vendor_canonical == "Ferretería El Constructor"
        assert other_inv.vendor_canonical == "Ferretería El Constructorr"


def test_corregir_el_proveedor_recalcula_el_canonico(client, people, monkeypatch, db_session):
    with db_session() as db:
        doc_id = uuid.UUID(people["friend"])
        db.scalar(select(Invoice).where(Invoice.document_id == doc_id)).vendor_canonical = "X"
        field = ExtractedField(
            document_id=doc_id, field_name="vendor_name", value_text="x", confidence=0.3
        )
        db.add(field)
        db.commit()
        field_id = field.id
    friend = login_as(monkeypatch, REVIEWER)
    r = friend.patch(
        f"/fields/{field_id}", json={"corrected_value": "Farmacia San Nicolás, S.A. de C.V."}
    )
    assert r.status_code == 200
    detail = friend.get(f"/documents/{doc_id}/invoice").json()
    assert detail["vendor_name"] == "Farmacia San Nicolás, S.A. de C.V."
    assert detail["vendor_canonical"] == "Farmacia San Nicolás"


# --- Categorias: extraccion ---


def test_categoria_invalida_o_ausente_es_otros():
    assert InvoiceExtraction.model_validate({}).category == "otros"
    assert InvoiceExtraction.model_validate({"category": "comida"}).category == "otros"
    assert InvoiceExtraction.model_validate({"category": None}).category == "otros"
    assert InvoiceExtraction.model_validate({"category": "Salud"}).category == "salud"


def test_heuristica_de_categoria():
    assert categories.guess("Gasolinera Puma Escalón") == "combustible"
    assert categories.guess("Servicios Informáticos Pipil") == "tecnologia"
    assert categories.guess("Super Selectos") == "alimentos"
    assert categories.guess("Café de Altura") == "restaurantes"
    assert categories.guess("Claro El Salvador") == "servicios"
    assert categories.guess("Distribuidora X", [{"description": "Paracetamol 500mg"}]) is None
    assert (
        categories.guess("Distribuidora X", [{"description": "Medicamento genérico"}])
        == "salud"
    )
    result = heuristic_extraction(
        [(1, "Ferreteria El Constructor, S.A. de C.V.\nTotal 10.00")]
    )
    assert result["category"] == "mantenimiento"
    assert heuristic_extraction([(1, "Nada reconocible\n1.00")])["category"] == "otros"


# --- Categorias: API ---


def test_lista_de_categorias_en_orden(client, monkeypatch):
    friend = TestClient(app)
    friend.post("/auth/demo")
    items = friend.get("/invoices/categories").json()
    assert [i["key"] for i in items] == list(categories.CATEGORIES)
    assert items[0] == {"key": "alimentos", "label": "Alimentos y supermercado"}


def test_cambiar_categoria_permisos_alcance_y_validacion(client, people, monkeypatch):
    friend = login_as(monkeypatch, REVIEWER)
    url = f"/documents/{people['friend']}/category"
    r = friend.put(url, json={"category": "salud"})
    assert r.status_code == 200
    assert r.json() == {"category": "salud", "category_label": "Salud y farmacia"}
    detail = friend.get(f"/documents/{people['friend']}/invoice").json()
    assert detail["category"] == "salud"
    assert detail["category_label"] == "Salud y farmacia"
    listed = friend.get("/documents").json()["items"][0]
    assert listed["category"] == "salud"
    assert listed["vendor"] == "Proveedor amigo.pdf"

    assert friend.put(url, json={"category": "juguetes"}).status_code == 422
    # Lo ajeno y la vitrina: 404.
    for doc in (people["other"], people["showcase"]):
        r = friend.put(f"/documents/{doc}/category", json={"category": "salud"})
        assert r.status_code == 404

    demo = TestClient(app)
    demo.post("/auth/demo")
    r = demo.put(f"/documents/{people['showcase']}/category", json={"category": "salud"})
    assert r.status_code == 403


def test_dashboard_por_categoria_respeta_el_alcance(client, people, monkeypatch, db_session):
    with db_session() as db:
        for doc_id, category in ((people["friend"], "salud"), (people["other"], "hogar")):
            invoice = db.scalar(
                select(Invoice).where(Invoice.document_id == uuid.UUID(doc_id))
            )
            invoice.category = category
        db.commit()

    friend = login_as(monkeypatch, REVIEWER)
    cats = friend.get("/dashboard/overview").json()["categories"]
    assert cats == [
        {
            "category": "salud",
            "label": "Salud y farmacia",
            "invoice_count": 1,
            "total_sum": 100,
        }
    ]

    admin = login_as(monkeypatch, ADMIN)
    overview = admin.get("/dashboard/overview").json()
    keys = {c["category"]: c for c in overview["categories"]}
    assert set(keys) == {"salud", "hogar", "sin_categoria"}
    assert keys["sin_categoria"]["label"] == "Sin clasificar"
    assert all(t["variants"] == 1 for t in overview["vendor_map"])


def test_dashboard_une_variantes_del_proveedor(client, people, monkeypatch, db_session):
    with db_session() as db:
        owner = db.scalar(select(User.id).where(User.email == REVIEWER))
        _invoice(db, owner, "Ferreteria El Constructor, S.A. de C.V.", total=50)
        _invoice(db, owner, "Ferretería El Constructor", total=70)
        canonicalize_owner(db, owner, only_missing=True)
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    overview = friend.get("/dashboard/overview").json()
    top = overview["vendors"][0]
    assert top["vendor_name"] == "Ferretería El Constructor"
    assert top["invoice_count"] == 2 and top["total_sum"] == 120
    tile = overview["vendor_map"][0]
    assert tile["vendor_name"] == "Ferretería El Constructor"
    assert tile["variants"] == 2
    assert len(tile["invoices"]) == 2


# --- Analista ---


def test_analista_por_categoria_y_filtro(db_session, people):
    with db_session() as db:
        owner = db.scalar(select(User.id).where(User.email == REVIEWER))
        _invoice(db, owner, "Farmacia San Nicolás", total=40, category="salud")
        _invoice(db, owner, "Farmacia San Nicolas, S.A. de C.V.", total=60, category="salud")
        canonicalize_owner(db, owner, only_missing=True)
        db.commit()

        q = analyst.Queries(db, scope_of(db_session, REVIEWER))
        result = q.run("totales_por_categoria", {})["categories"]
        assert result[0] == {
            "category": "Salud y farmacia",
            "invoice_count": 2,
            "with_total": 2,
            "total_sum": 100,
            "share_of_total": 0.5,
        }
        assert result[1]["category"] == "Sin clasificar"
        assert q.run("resumen", {"categoria": "salud"})["total_sum"] == 100
        assert q.run("resumen", {"categoria": "Salud y farmacia"})["count"] == 2
        assert q.run("resumen", {"categoria": "sin_categoria"})["total_sum"] == 100
        with pytest.raises(analyst.ToolInputError):
            q.run("resumen", {"categoria": "juguetes"})

        vendors = q.run("totales_por_proveedor", {"categoria": "salud"})["vendors"]
        assert vendors == [
            {
                "vendor_name": "Farmacia San Nicolás",
                "invoice_count": 2,
                "spelling_variants": 2,
                "total_sum": 100,
                "share_of_total": 1.0,
            }
        ]
        # El filtro difuso encuentra al grupo entero por cualquiera de sus formas.
        assert q.run("resumen", {"proveedor": "San Nicolas"})["count"] == 2

        # Otra cuenta no ve estas categorias.
        other = analyst.Queries(db, scope_of(db_session, OTHER))
        cats = other.run("totales_por_categoria", {})["categories"]
        assert [c["category"] for c in cats] == ["Sin clasificar"]


# --- Excel ---


def test_excel_trae_categoria_y_nombre_leido():
    rows = [
        _row(
            vendor_name="Ferreteria El Constructor, S.A. de C.V.",
            vendor_canonical="Ferretería El Constructor",
            category="mantenimiento",
            total=50.0,
        ),
        _row(
            vendor_name="Ferretería El Constructor",
            vendor_canonical="Ferretería El Constructor",
            category="mantenimiento",
            total=70.0,
        ),
        _row(vendor_name="Super Selectos", category="alimentos", total=30.0),
        _row(vendor_name="Sin categoria aun", total=5.0),
    ]
    for r in rows:
        r.issue_date = date(2026, 1, 15)
    content = build_workbook(rows, owner_label="Prueba", with_owner=False)
    text = strings(content)
    assert 'name="Por categoría"' in text
    assert "Ferretería y mantenimiento" in text and "Sin clasificar" in text
    assert "Nombre leído" in text
    assert "Ferreteria El Constructor, S.A. de C.V." in text

    # Mes, proveedores, estado y categorias.
    assert charts(content) == 4
    by_category = sheet_xml(content, 5)
    assert by_category.count("SUMIFS") == 3
    # Por proveedor: las dos variantes en una sola fila.
    vendors = sheet_xml(content, 4)
    assert vendors.count("SUMIFS") == 3  # Ferreteria, Super Selectos, Sin categoria aun


def test_backfill_clasifica_en_lote_con_el_modelo(db_session, monkeypatch):
    from types import SimpleNamespace

    from app.services.llm import LLMClient

    seen = {}

    def fake_create(self, *, purpose, model, **params):
        seen.update(purpose=purpose, prompt=params["messages"][0]["content"])
        text = '{"1": "salud", "2": "juguetes"}'
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)])

    monkeypatch.setattr(LLMClient, "create_message", fake_create)
    with db_session() as db:
        result = categories.classify_batch(
            db,
            [
                ("1", "Distribuidora X", [{"description": "Paracetamol"}]),
                ("2", "Otra", None),
                ("3", "Tercera", None),
            ],
        )
    assert result == {"1": "salud", "2": "otros", "3": "otros"}
    assert seen["purpose"] == "category_backfill"
    assert "Paracetamol" in seen["prompt"]
