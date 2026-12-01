# Las fixtures se importan de test_access y pytest las inyecta por nombre;
# ruff ve ese uso como una redefinicion.
# ruff: noqa: F811
"""Facturas electronicas (DTE de Hacienda) leidas del JSON, sin OCR ni modelo.

Lo que importa: los numeros salen exactos del JSON, la subida no gasta un
token (nada en llm_calls) y un JSON cualquiera se rechaza con un mensaje claro.
"""

from __future__ import annotations

import base64
import json
import pathlib
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.core.permissions import Role
from app.models import Chunk, Document, DocumentStatus, ExtractedField, Invoice, LLMCall, User
from app.services import dte
from app.services.storage import JSON_MIME, detect_mime_type
from app.workers import tasks
from tests.test_access import (  # noqa: F401  (fixtures)
    ADMIN,
    client,
    db_session,
    google_login,
)
from tests.test_workspaces import REVIEWER, login_as, pdf_bytes, upload, uploads  # noqa: F401

FIXTURES = pathlib.Path(__file__).parent / "fixtures" / "dte"


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def raw(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


def jws(document: dict) -> str:
    def b64(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).decode().rstrip("=")

    header = b64(json.dumps({"alg": "RS512"}).encode())
    payload = b64(json.dumps(document).encode())
    return f"{header}.{payload}.{b64(b'firma')}"


# --- Lectura ---


def test_factura_consumidor_final():
    parsed = dte.parse(fixture("fe_supermercado.json"))
    assert parsed.tipo_dte == "01"
    assert parsed.tipo_label == "Factura"
    # El nombre comercial, que es como la gente conoce al proveedor.
    assert parsed.value("vendor_name") == "Super Valle"
    assert parsed.fields["vendor_name"].source == "emisor.nombreComercial"
    assert parsed.value("vendor_tax_id") == "0614-201093-104-5"
    assert parsed.value("buyer_name") == "MARÍA FERNANDA LÓPEZ"
    assert parsed.value("buyer_tax_id") == "01234567-8"
    assert parsed.value("invoice_number") == "DTE-01-M001P001-000000000004521"
    assert parsed.value("issue_date") == "2026-11-14"
    assert parsed.value("currency") == "USD"
    # El IVA de la factura va incluido: subtotal + IVA = total.
    assert parsed.tax_amount == Decimal("1.33")
    assert parsed.subtotal == Decimal("10.21")
    assert parsed.total == Decimal("11.54")
    assert parsed.fields["tax_amount"].source == "resumen.totalIva"
    assert parsed.fields["total"].source == "resumen.totalPagar"
    assert parsed.sello == "2026A3F09C1B7E2D4A6B8C0D1E2F3A4B5C6DXYZ1"
    assert [i["amount"] for i in parsed.line_items] == [2.50, 3.39, 5.65]
    assert parsed.line_items[0] == {
        "description": "LECHE ENTERA 1 LT",
        "quantity": 2.0,
        "unit_price": 1.25,
        "amount": 2.50,
    }
    assert parsed.category == "alimentos"


def test_credito_fiscal_con_respuesta_de_hacienda():
    parsed = dte.parse(fixture("ccf_ferreteria.json"))
    assert parsed.tipo_dte == "03"
    # Comercial en MAYUSCULAS -> legible.
    assert parsed.value("vendor_name") == "Ferretería El Martillo"
    assert parsed.value("vendor_tax_id") == "0614-010105-101-2"
    assert parsed.value("buyer_name") == "CONSTRUCTORA LOS PINOS, S.A. DE C.V."
    assert parsed.value("buyer_tax_id") == "0614-250315-102-5"
    # El IVA del CCF es el tributo 20 y va aparte de los precios.
    assert parsed.subtotal == Decimal("172.50")
    assert parsed.tax_amount == Decimal("22.43")
    assert parsed.total == Decimal("194.93")
    assert parsed.fields["tax_amount"].source == 'resumen.tributos[codigo="20"].valor'
    assert parsed.sello == "2026B7D1E0F2A3C4B5D6E7F8A9B0C1D2E3F4QWE9"
    assert parsed.line_items[1]["amount"] == 80.00
    assert parsed.category == "mantenimiento"


def test_nota_de_credito_envuelta_usa_monto_total():
    parsed = dte.parse(fixture("nc_envuelta.json"))
    assert parsed.tipo_dte == "05"
    assert parsed.tipo_label == "Nota de crédito"
    # La nota de credito no trae totalPagar.
    assert parsed.total == Decimal("10.45")
    assert parsed.fields["total"].source == "resumen.montoTotalOperacion"
    assert parsed.tax_amount == Decimal("1.20")
    assert parsed.sello == "2026C9E8D7F6A5B4C3D2E1F0A9B8C7D6E5F4RTY2"


def test_sujeto_excluido_el_proveedor_es_el_sujeto():
    document = {
        "identificacion": {
            "version": 1,
            "tipoDte": "14",
            "numeroControl": "DTE-14-M001P001-000000000000003",
            "codigoGeneracion": "11111111-2222-4333-8444-555555555555",
            "fecEmi": "2026-09-01",
            "tipoMoneda": "USD",
        },
        "emisor": {"nit": "06140101051012", "nrc": "987654", "nombre": "EMPRESA COMPRADORA"},
        "sujetoExcluido": {
            "tipoDocumento": "13",
            "numDocumento": "045678901",
            "nombre": "JUAN PÉREZ, CARPINTERO",
        },
        "cuerpoDocumento": [
            {"numItem": 1, "cantidad": 1, "descripcion": "Reparación de puerta", "compra": 40}
        ],
        "resumen": {"totalCompra": 40, "totalDescu": 0, "subTotal": 40, "totalPagar": 40},
    }
    parsed = dte.parse(document)
    assert parsed.value("vendor_name") == "Juan Pérez, Carpintero"
    assert parsed.fields["vendor_name"].source == "sujetoExcluido.nombre"
    assert parsed.value("vendor_tax_id") == "04567890-1"
    assert parsed.value("buyer_name") == "EMPRESA COMPRADORA"
    assert parsed.tax_amount == Decimal("0.00")
    assert parsed.total == Decimal("40.00")
    assert parsed.line_items[0]["amount"] == 40.0


@pytest.mark.parametrize(
    ("raw_name", "expected"),
    [
        ("SUPERMERCADOS DEL VALLE, S.A. DE C.V.", "Supermercados del Valle, S.A. de C.V."),
        ("FARMACIA SAN NICOLÁS Y LA ESPERANZA", "Farmacia San Nicolás y la Esperanza"),
        ("EL ROSAL", "El Rosal"),
        # El articulo es parte de la marca salvo despues de "de", "y"...
        ("FERRETERÍA EL MARTILLO", "Ferretería El Martillo"),
        ("CASA DE LAS BATERÍAS", "Casa de las Baterías"),
        ("COCA-COLA FEMSA 2", "Coca-Cola Femsa 2"),
        ("Super Selectos", "Super Selectos"),
    ],
)
def test_nombre_legible(raw_name, expected):
    assert dte.readable_name(raw_name) == expected


def test_jws_suelto_y_dentro_de_un_texto():
    document = fixture("fe_supermercado.json")
    token = jws(document)
    assert dte.parse(dte.load_payload(token.encode())).total == Decimal("11.54")
    # Un JSON que solo es el texto del JWS entre comillas.
    assert dte.parse(dte.load_payload(json.dumps(token).encode())).total == Decimal("11.54")
    stored = dte.storable_payload(token)
    assert stored["firmaElectronica"] == token
    assert stored["identificacion"]["tipoDte"] == "01"


@pytest.mark.parametrize(
    "content",
    [
        b'{"nombre": "no soy una factura"}',
        b'{"identificacion": {"tipoDte": "01"}}',
        b"{roto",
        b"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.firma",
    ],
)
def test_json_que_no_es_dte(content):
    with pytest.raises(dte.NotADte, match="no parece una factura electrónica"):
        dte.parse(dte.load_payload(content))


def test_mime_del_json():
    assert detect_mime_type(b'{\n  "identificaci') == JSON_MIME
    assert detect_mime_type(b"\xef\xbb\xbf{") == JSON_MIME
    assert detect_mime_type(b"eyJhbGciOiJSUzUx") == JSON_MIME
    assert detect_mime_type(b"%PDF-1.7") == "application/pdf"


def test_texto_para_busqueda():
    text = dte.text_rendition(dte.parse(fixture("ccf_ferreteria.json")))
    assert "Comprobante de crédito fiscal electrónica" in text
    assert "DTE-03-S002P003-000000000000187" in text
    assert "VARILLA CORRUGADA 3/8 X 6 M" in text
    assert "Total a pagar: USD 194.93" in text


def test_vista_para_la_interfaz():
    view = dte.summarize(fixture("ccf_ferreteria.json"))
    assert view["tipo_label"] == "Comprobante de crédito fiscal"
    assert view["codigo_generacion"] == "A1B2C3D4-E5F6-4711-8899-AABBCCDDEEFF"
    assert view["sello_recibido"].startswith("2026B7D1")
    assert view["emisor"]["documento"] == "0614-010105-101-2"
    assert view["condicion_operacion"] == "A crédito"
    labels = {row["label"]: row["amount"] for row in view["totales"]}
    assert labels["Impuesto al Valor Agregado 13%"] == 22.43
    assert labels["Total a pagar"] == 194.93
    assert view["items"][1]["descuento"] == 2.0
    assert dte.summarize(None) is None
    assert dte.summarize({"otra": "cosa"}) is None


# --- Subida de punta a punta ---


@pytest.fixture
def worker(db_session, monkeypatch):
    """Corre process_document en el mismo proceso, sin OCR ni embeddings reales."""

    def no_ocr(*args, **kwargs):
        raise AssertionError("Un DTE no pasa por OCR")

    monkeypatch.setattr(tasks, "SessionLocal", db_session)
    monkeypatch.setattr(tasks, "ocr_document", no_ocr)
    monkeypatch.setattr(
        tasks, "embed_passages", lambda texts: [[0.1] * settings.embedding_dim for _ in texts]
    )
    return lambda document_id: tasks.process_document(document_id)


def upload_json(c, content: bytes, name: str = "factura.json"):
    return c.post("/documents", files={"file": (name, content, "application/json")})


def test_subir_dte_queda_completo_sin_gastar(client, uploads, worker, monkeypatch, db_session):
    admin = login_as(monkeypatch, ADMIN)
    response = upload_json(admin, raw("fe_supermercado.json"))
    assert response.status_code == 201, response.text
    document = response.json()["document"]
    assert document["mime_type"] == JSON_MIME
    assert document["source"] == "dte"
    assert uploads == [document["id"]]

    result = worker(document["id"])
    assert result["status"] == "completed"

    with db_session() as db:
        doc = db.get(Document, uuid.UUID(document["id"]))
        assert doc.status == DocumentStatus.completed
        assert doc.page_count == 0
        assert doc.pages == []
        invoice = db.scalar(select(Invoice).where(Invoice.document_id == doc.id))
        assert invoice.total == Decimal("11.54")
        assert invoice.tax_amount == Decimal("1.33")
        assert invoice.category == "alimentos"
        assert invoice.vendor_canonical
        assert invoice.source_payload["selloRecibido"].startswith("2026A3F0")
        fields = db.scalars(select(ExtractedField).where(ExtractedField.document_id == doc.id))
        fields = {f.field_name: f for f in fields}
        assert len(fields) == 11
        assert all(f.confidence == 1.0 and not f.needs_review for f in fields.values())
        assert all(f.bbox is None and f.page_number is None for f in fields.values())
        assert fields["total"].source_snippet == "resumen.totalPagar"
        chunks = db.scalars(select(Chunk).where(Chunk.document_id == doc.id)).all()
        assert chunks and all(c.page_number is None for c in chunks)
        assert db.scalar(select(func.count()).select_from(LLMCall)) == 0

    # La API entrega la vista del DTE y nada que pedir de paginas.
    invoice = admin.get(f"/documents/{document['id']}/invoice").json()
    assert invoice["dte"]["numero_control"] == "DTE-01-M001P001-000000000004521"
    assert "source_payload" not in invoice
    assert admin.get(f"/documents/{document['id']}/pages").json() == {"items": []}
    assert admin.get(f"/documents/{document['id']}").json()["status"] == "completed"
    assert admin.get("/review/queue").json()["items"] == []

    # Mismo archivo otra vez: duplicado, no otro documento.
    again = upload_json(admin, raw("fe_supermercado.json")).json()
    assert again["duplicate"] is True

    # Se puede borrar y se lleva el archivo.
    with db_session() as db:
        path = pathlib.Path(db.get(Document, uuid.UUID(document["id"])).storage_path)
    assert path.exists()
    assert admin.delete(f"/documents/{document['id']}").status_code == 200
    assert not path.exists()


def test_reprocesar_un_dte(client, uploads, worker, monkeypatch, db_session):
    admin = login_as(monkeypatch, ADMIN)
    document = upload_json(admin, raw("ccf_ferreteria.json")).json()["document"]
    worker(document["id"])
    worker(document["id"])  # idempotente: no duplica campos ni facturas
    with db_session() as db:
        assert db.scalar(select(func.count()).select_from(Invoice)) == 1
        assert db.scalar(select(func.count()).select_from(ExtractedField)) == 11


def test_dte_respeta_el_dueno(client, uploads, worker, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    mine = upload_json(friend, raw("ccf_ferreteria.json")).json()["document"]
    worker(mine["id"])
    with db_session() as db:
        doc = db.get(Document, uuid.UUID(mine["id"]))
        assert doc.owner_id == db.scalar(select(User.id).where(User.email == REVIEWER))
        assert doc.showcase is False
    assert friend.get(f"/documents/{mine['id']}/invoice").json()["total"] == 194.93
    # Otra cuenta (el admin si ve todo; un tercero no).
    with db_session() as db:
        db.add(User(email="otra@example.com", role=Role.reviewer.value))
        db.commit()
    other = login_as(monkeypatch, "otra@example.com")
    assert other.get(f"/documents/{mine['id']}/invoice").status_code == 404


def test_json_cualquiera_se_rechaza_y_no_queda_nada(
    client, uploads, monkeypatch, db_session, tmp_path
):
    admin = login_as(monkeypatch, ADMIN)
    response = upload_json(admin, b'{"hola": "mundo"}', "config.json")
    assert response.status_code == 422
    assert (
        response.json()["detail"] == "Ese JSON no parece una factura electrónica de Hacienda."
    )
    assert list(tmp_path.rglob("*.json")) == []
    assert uploads == []
    with db_session() as db:
        assert db.scalar(select(func.count()).select_from(Document)) == 0


def test_json_demasiado_grande(client, uploads, monkeypatch, tmp_path):
    admin = login_as(monkeypatch, ADMIN)
    big = b'{"x": "' + b"a" * (1024 * 1024 + 10) + b'"}'
    response = upload_json(admin, big)
    assert response.status_code == 413
    assert "JSON pesa más de 1 MB" in response.json()["detail"]
    assert list(tmp_path.rglob("*.json")) == []


def test_dte_cuenta_en_el_cupo_de_documentos(client, uploads, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value, max_documents=1))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    assert upload_json(friend, raw("fe_supermercado.json")).status_code == 201
    blocked = upload(friend, pdf_bytes(1))
    assert blocked.status_code == 403


def test_nota_de_credito_se_rechaza_al_subir(
    client, uploads, monkeypatch, db_session, tmp_path
):
    admin = login_as(monkeypatch, ADMIN)
    response = upload_json(admin, raw("nc_envuelta.json"))
    assert response.status_code == 422
    assert response.json()["detail"].startswith(
        "Las notas de crédito todavía no se pueden subir"
    )
    assert list(tmp_path.rglob("*.json")) == []
    assert uploads == []


def _variants() -> dict[str, bytes]:
    """El mismo DTE en tres archivos distintos."""
    document = fixture("fe_supermercado.json")
    plain = {
        k: v for k, v in document.items() if k not in ("firmaElectronica", "selloRecibido")
    }
    wrapped = {"dteJson": plain, "selloRecibido": document["selloRecibido"]}
    return {
        "con_sello.json": raw("fe_supermercado.json"),
        "envuelto.json": json.dumps(wrapped).encode(),
        "firma.jws": jws(plain).encode(),
    }


@pytest.mark.parametrize("processed", [True, False])
def test_mismo_dte_en_otro_archivo_es_duplicado(
    client, uploads, worker, monkeypatch, db_session, tmp_path, processed
):
    """Procesado o todavia en cola, el mismo codigoGeneracion es el mismo documento."""
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value, max_documents=1))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    variants = _variants()
    first = upload_json(friend, variants.pop("con_sello.json")).json()
    if processed:
        worker(first["document"]["id"])
    for name, content in variants.items():
        response = upload_json(friend, content, name)
        assert response.status_code == 201, (name, response.text)
        body = response.json()
        assert body["duplicate"] is True, name
        assert body["document"]["id"] == first["document"]["id"]
    # Un solo archivo guardado, un solo documento y el cupo de 1 sin tocar.
    assert len(list(tmp_path.rglob("*.json"))) == 1
    assert len(uploads) == 1
    with db_session() as db:
        assert db.scalar(select(func.count()).select_from(Document)) == 1


def test_mismo_dte_en_otra_cuenta_no_es_duplicado(
    client, uploads, worker, monkeypatch, db_session
):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    admin = login_as(monkeypatch, ADMIN)
    mine = upload_json(admin, _variants()["con_sello.json"]).json()["document"]
    worker(mine["id"])
    friend = login_as(monkeypatch, REVIEWER)
    theirs = upload_json(friend, _variants()["envuelto.json"]).json()
    assert theirs["duplicate"] is False
    assert theirs["document"]["id"] != mine["id"]
