# Las fixtures se importan de test_access y pytest las inyecta por nombre;
# ruff ve ese uso como una redefinicion.
# ruff: noqa: F811
"""Cada quien con sus facturas: alcance por dueno, vitrina del demo y cupos.

El riesgo que cubren es concreto: alguien prueba DocuFlow con facturas reales
y el demo publico, o el siguiente revisor, termina viendolas.
"""

from __future__ import annotations

import io
import pathlib
import uuid

import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from alembic import command
from app.core.config import settings
from app.core.permissions import Role
from app.core.scope import Scope, scope_for
from app.main import app
from app.models import Chunk, Document, DocumentStatus, ExtractedField, Invoice, User
from app.services import search as search_service
from app.workers import tasks
from tests.test_access import (  # noqa: F401  (fixtures)
    ADMIN,
    client,
    db_session,
    fake_rag,
    google_login,
)
from tests.test_migrations import alembic_config

REVIEWER = "amigo@example.com"
OTHER = "otra@example.com"


# --- Helpers ---


def pdf_bytes(pages: int) -> bytes:
    pdf = pdfium.PdfDocument.new()
    for _ in range(pages):
        pdf.new_page(612, 792)
    buffer = io.BytesIO()
    pdf.save(buffer)
    pdf.close()
    return buffer.getvalue()


def user_id(db_session, email: str) -> uuid.UUID:
    with db_session() as db:
        return db.scalar(select(User.id).where(User.email == email))


def add_document(db_session, owner: str, name: str, *, showcase: bool = False) -> str:
    """Documento ya procesado, con factura, un campo y un fragmento."""
    with db_session() as db:
        owner_id = db.scalar(select(User.id).where(User.email == owner))
        doc = Document(
            filename=name,
            mime_type="application/pdf",
            size_bytes=10,
            content_hash=uuid.uuid4().hex,
            storage_path=f"/nada/{name}",
            status=DocumentStatus.needs_review,
            owner_id=owner_id,
            showcase=showcase,
        )
        db.add(doc)
        db.flush()
        db.add(Invoice(document_id=doc.id, vendor_name=f"Proveedor {name}", total=100))
        db.add(
            ExtractedField(
                document_id=doc.id,
                field_name="total",
                value_text="100",
                confidence=0.4,
                needs_review=True,
            )
        )
        db.add(
            Chunk(
                document_id=doc.id,
                chunk_index=0,
                content=f"Factura {name} total cien dolares",
                embedding=[0.1] * settings.embedding_dim,
            )
        )
        db.commit()
        return str(doc.id)


@pytest.fixture
def people(db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.add(User(email=OTHER, role=Role.reviewer.value))
        db.commit()
    return {
        "showcase": add_document(db_session, ADMIN, "vitrina.pdf", showcase=True),
        "friend": add_document(db_session, REVIEWER, "amigo.pdf"),
        "other": add_document(db_session, OTHER, "otra.pdf"),
    }


def login_as(monkeypatch, email: str) -> TestClient:
    c = TestClient(app)
    google_login(c, monkeypatch, email)
    return c


def names(c: TestClient) -> set[str]:
    return {d["filename"] for d in c.get("/documents").json()["items"]}


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    """Subidas a una carpeta temporal y sin worker."""
    monkeypatch.setattr(settings, "storage_dir", str(tmp_path))
    queued: list[str] = []
    monkeypatch.setattr(tasks.process_document, "delay", lambda doc_id: queued.append(doc_id))
    return queued


def upload(c: TestClient, content: bytes, name: str = "f.pdf"):
    return c.post("/documents", files={"file": (name, content, "application/pdf")})


# --- Quien ve que ---


def test_revisor_ve_solo_lo_suyo(client, people, monkeypatch):
    friend = login_as(monkeypatch, REVIEWER)
    assert names(friend) == {"amigo.pdf"}
    queue = friend.get("/review/queue").json()["items"]
    assert [q["filename"] for q in queue] == ["amigo.pdf"]
    summary = friend.get("/invoices/summary").json()
    assert summary["invoice_count"] == 1
    vendors = friend.get("/invoices/vendors").json()["items"]
    assert [v["canonical_name"] for v in vendors] == ["Proveedor amigo.pdf"]


def test_documento_ajeno_responde_404_en_todo(client, people, monkeypatch, db_session):
    friend = login_as(monkeypatch, REVIEWER)
    other = people["other"]
    for path in (
        f"/documents/{other}",
        f"/documents/{other}/pages",
        f"/documents/{other}/pages/1",
        f"/documents/{other}/pages/1/image",
        f"/documents/{other}/invoice",
        f"/documents/{other}/fields",
    ):
        assert friend.get(path).status_code == 404, path
    assert friend.post(f"/documents/{other}/reprocess").status_code == 404

    with db_session() as db:
        field_id = db.scalar(
            select(ExtractedField.id).where(ExtractedField.document_id == uuid.UUID(other))
        )
    patch = friend.patch(f"/fields/{field_id}", json={"corrected_value": "1"})
    assert patch.status_code == 404
    with db_session() as db:
        assert db.get(ExtractedField, field_id).corrected_value is None


def test_demo_ve_solo_la_vitrina(client, people):
    client.post("/auth/demo")
    assert names(client) == {"vitrina.pdf"}
    assert client.get(f"/documents/{people['friend']}").status_code == 404
    # Al demo publico no se le muestran correos.
    assert all(d["owner_email"] is None for d in client.get("/documents").json()["items"])


def test_admin_ve_todo_y_de_quien_es(client, people, monkeypatch):
    google_login(client, monkeypatch, ADMIN)
    items = {d["filename"]: d for d in client.get("/documents").json()["items"]}
    assert set(items) == {"vitrina.pdf", "amigo.pdf", "otra.pdf"}
    assert items["amigo.pdf"]["owner_email"] == REVIEWER
    assert items["vitrina.pdf"]["owner_email"] is None  # lo suyo no se etiqueta


def test_busqueda_respeta_el_alcance(db_session, people, monkeypatch):
    monkeypatch.setattr(
        search_service, "embed_query", lambda q: [0.1] * settings.embedding_dim
    )
    with db_session() as db:
        friend = db.scalar(select(User).where(User.email == REVIEWER))
        hits = search_service.hybrid_search(db, "factura total", scope=scope_for(friend))
        assert {h.filename for h in hits} == {"amigo.pdf"}
        demo_hits = search_service.hybrid_search(
            db, "factura total", scope=Scope(showcase_only=True)
        )
        assert {h.filename for h in demo_hits} == {"vitrina.pdf"}
        everything = search_service.hybrid_search(
            db, "factura total", scope=Scope(everything=True)
        )
        assert len(everything) == 3


def test_el_chat_recibe_el_alcance_de_quien_pregunta(client, people, monkeypatch, db_session):
    from app.api import chat as chat_api
    from app.services.rag import RAGAnswer

    seen: list[Scope] = []

    def answer(db, question, **kwargs):
        seen.append(kwargs["scope"])
        return RAGAnswer(question, "ok", [], True, 0, 0)

    monkeypatch.setattr(chat_api, "answer_question", answer)
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.post("/chat", json={"question": "hola"}).status_code == 200
    assert seen[-1] == Scope(owner_id=user_id(db_session, REVIEWER))


# --- Subidas y cupos ---


def test_subida_queda_a_nombre_de_quien_sube(client, uploads, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    created = upload(friend, pdf_bytes(1))
    assert created.status_code == 201
    admin = login_as(monkeypatch, ADMIN)
    assert upload(admin, pdf_bytes(2)).status_code == 201
    with db_session() as db:
        by_owner = {d.owner_id: d.showcase for d in db.scalars(select(Document))}
    assert by_owner[user_id(db_session, REVIEWER)] is False  # nunca al demo
    assert by_owner[user_id(db_session, ADMIN)] is True  # vitrina
    assert len(uploads) == 2


def test_el_mismo_archivo_en_dos_cuentas_son_dos_documentos(
    client, uploads, monkeypatch, db_session
):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    content = pdf_bytes(1)
    admin = login_as(monkeypatch, ADMIN)
    first = upload(admin, content).json()
    friend = login_as(monkeypatch, REVIEWER)
    second = upload(friend, content)
    assert second.status_code == 201
    assert second.json()["duplicate"] is False
    assert second.json()["document"]["id"] != first["document"]["id"]
    # Dentro de la misma cuenta si es duplicado.
    again = upload(friend, content).json()
    assert again["duplicate"] is True


def test_tope_de_documentos(client, uploads, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value, max_documents=1))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.get("/auth/me").json()["upload_quota"]["remaining"] == 1
    assert upload(friend, pdf_bytes(1)).status_code == 201
    blocked = upload(friend, pdf_bytes(2))
    assert blocked.status_code == 403
    assert "límite de 1" in blocked.json()["detail"]
    me = friend.get("/auth/me").json()["upload_quota"]
    assert me == {
        "used": 1,
        "limit": 1,
        "remaining": 0,
        "max_pages": settings.reviewer_max_pages,
        "max_upload_mb": settings.reviewer_max_upload_mb,
    }


def test_tope_de_paginas_y_archivo_rechazado_se_borra(
    client, uploads, monkeypatch, db_session, tmp_path
):
    monkeypatch.setattr(settings, "reviewer_max_pages", 2)
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    response = upload(friend, pdf_bytes(3))
    assert response.status_code == 413
    assert "3 páginas" in response.json()["detail"]
    assert list(tmp_path.rglob("*.pdf")) == []
    assert upload(friend, pdf_bytes(2)).status_code == 201


def test_admin_sin_tope_de_paginas(client, uploads, monkeypatch):
    monkeypatch.setattr(settings, "reviewer_max_pages", 1)
    admin = login_as(monkeypatch, ADMIN)
    assert upload(admin, pdf_bytes(3)).status_code == 201
    assert admin.get("/auth/me").json()["upload_quota"]["limit"] is None


def test_cupo_de_chat_propio(client, fake_rag, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value, chat_per_day=1))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.get("/auth/me").json()["chat_quota"]["limit"] == 1
    assert friend.post("/chat", json={"question": "uno"}).status_code == 200
    assert friend.post("/chat", json={"question": "dos"}).status_code == 429


def test_revisor_sin_cupo_propio_usa_el_por_defecto(client, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    me = friend.get("/auth/me").json()
    assert me["chat_quota"]["limit"] == settings.reviewer_chat_per_day
    assert me["upload_quota"]["limit"] == settings.reviewer_max_documents


def test_demo_no_tiene_cupo_de_subida(client):
    assert client.post("/auth/demo").json()["upload_quota"] is None


# --- Panel admin ---


def test_admin_cambia_y_restablece_cupos(client, people, monkeypatch):
    google_login(client, monkeypatch, ADMIN)
    rows = {u["email"]: u for u in client.get("/admin/users").json()["items"]}
    friend = rows[REVIEWER]
    assert friend["documents"] == 1
    assert friend["max_documents"] == settings.reviewer_max_documents
    assert friend["max_documents_custom"] is False

    changed = client.patch(
        f"/admin/users/{friend['id']}", json={"max_documents": 5, "chat_per_day": 7}
    ).json()
    assert (changed["max_documents"], changed["chat_per_day"]) == (5, 7)
    assert changed["max_documents_custom"] is True

    # Cambiar otra cosa no toca los cupos...
    same = client.patch(f"/admin/users/{friend['id']}", json={"is_active": True}).json()
    assert same["max_documents"] == 5
    # ...y null los devuelve al valor por defecto.
    reset = client.patch(f"/admin/users/{friend['id']}", json={"max_documents": None}).json()
    assert reset["max_documents"] == settings.reviewer_max_documents
    assert reset["chat_per_day"] == 7

    bad = client.patch(f"/admin/users/{friend['id']}", json={"chat_per_day": -1})
    assert bad.status_code == 422


# --- Migracion ---


def test_migracion_asigna_lo_existente_al_admin_y_a_la_vitrina(clean_database):
    command.upgrade(alembic_config(), "0005")
    with clean_database.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, email, role, is_active) VALUES "
                "(gen_random_uuid(), 'jefe@example.com', 'admin', true)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO documents (id, filename, mime_type, size_bytes, content_hash,"
                " storage_path, status) VALUES (gen_random_uuid(), 'vieja.pdf',"
                " 'application/pdf', 1, 'abc', '/x', 'completed')"
            )
        )
    command.upgrade(alembic_config(), "head")
    with clean_database.connect() as conn:
        row = conn.execute(
            text(
                "SELECT u.email, d.showcase FROM documents d JOIN users u ON u.id = d.owner_id"
            )
        ).one()
    assert row == ("jefe@example.com", True)


# --- Peso y memoria ---


def test_revisor_tiene_tope_de_peso_propio(client, uploads, monkeypatch, db_session):
    monkeypatch.setattr(settings, "reviewer_max_upload_mb", 1)
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.get("/auth/me").json()["upload_quota"]["max_upload_mb"] == 1
    heavy = b"%PDF-1.4\n" + b"0" * (2 * 1024 * 1024)
    response = upload(friend, heavy)
    assert response.status_code == 413
    assert "1 MB" in response.json()["detail"]
    # El admin conserva el tope general.
    admin = login_as(monkeypatch, ADMIN)
    quota = admin.get("/auth/me").json()["upload_quota"]
    assert quota["max_upload_mb"] == settings.max_upload_mb


def test_imagen_con_demasiados_megapixeles_se_rechaza_al_subir(
    client, uploads, monkeypatch, tmp_path
):
    from PIL import Image

    monkeypatch.setattr(settings, "max_image_megapixels", 1)
    buffer = io.BytesIO()
    Image.new("RGB", (1500, 1000), "white").save(buffer, "PNG")  # 1.5 MP
    admin = login_as(monkeypatch, ADMIN)
    files = {"file": ("foto.png", buffer.getvalue(), "image/png")}
    response = admin.post("/documents", files=files)
    assert response.status_code == 413
    assert "megapíxeles" in response.json()["detail"]
    assert list(tmp_path.rglob("*.png")) == []


# --- Actividad ---


def test_actividad_mezcla_eventos_y_solo_la_ve_admin(client, people, monkeypatch):
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.get("/admin/activity").status_code == 403
    field = friend.get(f"/documents/{people['friend']}/fields").json()["items"][0]
    friend.patch(f"/fields/{field['id']}", json={"corrected_value": "150"})

    admin = login_as(monkeypatch, ADMIN)
    items = admin.get("/admin/activity").json()["items"]
    kinds = {e["kind"] for e in items}
    assert {"login", "upload", "corrected", "authorized"} <= kinds
    correction = next(e for e in items if e["kind"] == "corrected")
    assert correction["actor"]["email"] == REVIEWER
    assert (correction["before"], correction["after"]) == ("100", "150")
    assert correction["field"] == "Total"
    times = [e["at"] for e in items]
    assert times == sorted(times, reverse=True)


# --- Borrar y liberar espacio ---


def test_admin_borra_un_documento_y_sus_archivos(
    client, uploads, monkeypatch, db_session, tmp_path
):
    monkeypatch.setattr(settings, "page_image_dir", str(tmp_path / "pages"))
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    friend = login_as(monkeypatch, REVIEWER)
    doc = upload(friend, pdf_bytes(1)).json()["document"]

    with db_session() as db:  # lo que dejaria el worker
        d = db.get(Document, uuid.UUID(doc["id"]))
        d.status = DocumentStatus.completed
        db.commit()
        source = d.storage_path
    pages = tmp_path / "pages" / doc["id"]
    pages.mkdir(parents=True)
    (pages / "p0001.jpg").write_bytes(b"x" * 500)

    admin = login_as(monkeypatch, ADMIN)
    response = admin.delete(f"/documents/{doc['id']}")
    assert response.status_code == 200
    assert response.json()["freed_bytes"] > 500
    assert not pages.exists()
    assert not pathlib.Path(source).exists()
    assert admin.get(f"/documents/{doc['id']}").status_code == 404


def test_borrar_conserva_el_original_compartido(client, uploads, monkeypatch, db_session):
    with db_session() as db:
        db.add(User(email=REVIEWER, role=Role.reviewer.value))
        db.commit()
    content = pdf_bytes(1)
    admin = login_as(monkeypatch, ADMIN)
    mine = upload(admin, content).json()["document"]
    friend = login_as(monkeypatch, REVIEWER)
    theirs = upload(friend, content).json()["document"]
    with db_session() as db:
        for d in db.scalars(select(Document)):
            d.status = DocumentStatus.completed
        db.commit()
        source = db.get(Document, uuid.UUID(mine["id"])).storage_path
    admin = login_as(monkeypatch, ADMIN)
    assert admin.delete(f"/documents/{theirs['id']}").status_code == 200
    assert pathlib.Path(source).exists()  # el admin todavia lo usa


def test_no_se_borra_lo_que_se_esta_leyendo(client, uploads, monkeypatch):
    admin = login_as(monkeypatch, ADMIN)
    doc = upload(admin, pdf_bytes(1)).json()["document"]  # queda pending
    assert admin.delete(f"/documents/{doc['id']}").status_code == 409


def test_vaciar_el_espacio_de_alguien(client, people, monkeypatch, db_session):
    admin = login_as(monkeypatch, ADMIN)
    friend_id = str(user_id(db_session, REVIEWER))
    result = admin.post(f"/admin/users/{friend_id}/purge").json()
    assert result["deleted"] == 1
    assert names(admin) == {"vitrina.pdf", "otra.pdf"}
    storage = admin.get("/admin/overview").json()["storage"]
    assert storage["documents"] == 2
    assert storage["free_bytes"] > 0
    friend = login_as(monkeypatch, REVIEWER)
    assert friend.post(f"/admin/users/{friend_id}/purge").status_code == 403


# --- Dashboard ---


def test_dashboard_respeta_el_alcance_y_el_costo_es_solo_de_admin(client, people, monkeypatch):
    friend = login_as(monkeypatch, REVIEWER)
    mine = friend.get("/dashboard/overview").json()
    assert mine["scope"] == "own"
    assert mine["documents"]["total"] == 1
    assert mine["invoices"]["count"] == 1
    assert [v["vendor_name"] for v in mine["vendors"]] == ["Proveedor amigo.pdf"]
    assert mine["cost"] is None

    demo = TestClient(app)
    demo.post("/auth/demo")
    showcase = demo.get("/dashboard/overview").json()
    assert showcase["scope"] == "showcase"
    assert showcase["documents"]["total"] == 1
    assert showcase["cost"] is None

    admin = login_as(monkeypatch, ADMIN)
    everything = admin.get("/dashboard/overview").json()
    assert everything["scope"] == "all"
    assert everything["documents"]["total"] == 3
    assert everything["cost"] is not None


def test_revisor_borra_lo_suyo_y_nada_ajeno(client, people, monkeypatch, db_session):
    friend = login_as(monkeypatch, REVIEWER)
    assert "delete_own_documents" in friend.get("/auth/me").json()["permissions"]
    # Lo de otra cuenta y la vitrina: 404, como si no existieran.
    assert friend.delete(f"/documents/{people['other']}").status_code == 404
    assert friend.delete(f"/documents/{people['showcase']}").status_code == 404
    # Lo suyo si.
    assert friend.delete(f"/documents/{people['friend']}").status_code == 200
    assert names(friend) == set()
    admin = login_as(monkeypatch, ADMIN)
    assert names(admin) == {"vitrina.pdf", "otra.pdf"}


def test_demo_no_borra(client, people):
    client.post("/auth/demo")
    assert client.delete(f"/documents/{people['showcase']}").status_code == 403
