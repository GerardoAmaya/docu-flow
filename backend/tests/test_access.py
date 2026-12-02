"""Acceso: Google con lista blanca, demo de un clic, permisos, topes y panel admin.

Corren contra la app real y una base migrada. Lo unico falso es Google y el
RAG: el primero porque no se puede automatizar, el segundo porque gasta
tokens.
"""

from __future__ import annotations

import pytest
from fastapi.responses import RedirectResponse
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app.api import auth as auth_api
from app.api import chat as chat_api
from app.core import auth as core_auth
from app.core.config import settings
from app.core.db import get_db
from app.core.permissions import Permission, Role, can, permissions_for
from app.main import app
from app.models import User
from app.services.rag import RAGAnswer
from tests.test_migrations import alembic_config

ADMIN = "admin@example.com"


# --- Permisos (sin base) ---


def test_demo_puede_ver_y_preguntar_pero_no_escribir():
    assert can("demo", Permission.view)
    assert can("demo", Permission.chat)
    for p in (
        Permission.upload,
        Permission.correct,
        Permission.reprocess,
        Permission.manage_users,
    ):
        assert not can("demo", p)


def test_rol_desconocido_no_puede_nada():
    assert permissions_for("superuser") == frozenset()


def test_solo_admin_gestiona_usuarios():
    assert can("admin", Permission.manage_users)
    assert not can("reviewer", Permission.manage_users)


# --- Fixtures con base ---


@pytest.fixture
def db_session(clean_database):
    command.upgrade(alembic_config(), "head")
    Session = sessionmaker(bind=clean_database, autoflush=False, expire_on_commit=False)

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    with Session() as db:
        db.add(User(email=ADMIN, role=Role.admin.value))
        db.commit()
    yield Session
    app.dependency_overrides.clear()


@pytest.fixture
def client(db_session, monkeypatch):
    monkeypatch.setattr(settings, "demo_enabled", True)
    monkeypatch.setattr(settings, "frontend_url", "http://front")
    return TestClient(app)


class FakeGoogle:
    """Sustituye al cliente OAuth: devuelve el userinfo que el test decida."""

    def __init__(self, userinfo: dict):
        self.userinfo = userinfo

    async def authorize_redirect(self, request, redirect_uri, state):
        return RedirectResponse(f"https://accounts.google.test/?state={state}")

    async def authorize_access_token(self, request):
        return {"userinfo": self.userinfo}


def google_login(client, monkeypatch, email: str, verified: bool = True):
    fake = FakeGoogle({"email": email, "email_verified": verified, "name": "Persona"})
    monkeypatch.setattr(auth_api, "_google", lambda: fake)
    start = client.get("/auth/google/start", follow_redirects=False)
    state = start.headers["location"].split("state=")[1]
    return client.get(f"/auth/google/callback?state={state}", follow_redirects=False)


# --- Google ---


def test_google_correo_autorizado_entra(client, monkeypatch):
    response = google_login(client, monkeypatch, ADMIN)
    assert response.status_code in (302, 307)
    assert response.headers["location"] == "http://front"
    me = client.get("/auth/me").json()
    assert me["role"] == "admin"
    assert "manage_users" in me["permissions"]


def test_google_correo_no_autorizado_rebota(client, monkeypatch):
    response = google_login(client, monkeypatch, "intruso@example.com")
    assert response.headers["location"].endswith("/entrar?error=sin_acceso")
    assert client.get("/auth/me").status_code == 401


def test_google_correo_sin_verificar_rebota(client, monkeypatch):
    response = google_login(client, monkeypatch, ADMIN, verified=False)
    assert response.headers["location"].endswith("error=sin_verificar")


def test_google_state_falso_rebota(client, monkeypatch):
    monkeypatch.setattr(auth_api, "_google", lambda: FakeGoogle({"email": ADMIN}))
    client.get("/auth/google/start", follow_redirects=False)
    response = client.get("/auth/google/callback?state=otro", follow_redirects=False)
    assert response.headers["location"].endswith("error=intercambio")


def test_nadie_entra_como_demo_por_google(client, monkeypatch):
    client.post("/auth/demo")  # crea la fila demo
    client.cookies.clear()
    response = google_login(client, monkeypatch, settings.demo_email)
    assert response.headers["location"].endswith("error=sin_acceso")


def test_sin_sesion_no_se_lee_nada(client):
    assert client.get("/documents").status_code == 401


# --- Demo ---


def test_demo_entra_de_un_clic_y_solo_lee(client):
    me = client.post("/auth/demo").json()
    assert me["role"] == "demo"
    assert me["chat_quota"]["limit"] == settings.demo_chat_per_visitor_per_day
    assert client.get("/documents").status_code == 200
    files = {"file": ("x.pdf", b"%PDF-1.4 hola", "application/pdf")}
    assert client.post("/documents", files=files).status_code == 403
    fake_id = "00000000-0000-0000-0000-000000000000"
    patch = client.patch(f"/fields/{fake_id}", json={"corrected_value": "x"})
    assert patch.status_code == 403
    assert client.get("/admin/users").status_code == 403


def test_demo_apagado_no_deja_entrar(client, monkeypatch):
    monkeypatch.setattr(settings, "demo_enabled", False)
    assert client.post("/auth/demo").status_code == 404


def test_demo_no_escala_de_rol(db_session):
    with db_session() as db:
        db.add(User(email=settings.demo_email, role=Role.admin.value))
        db.commit()
        user = core_auth.ensure_demo_user(db)
        assert user.role == Role.demo.value


# --- Topes del chat ---


@pytest.fixture
def fake_rag(monkeypatch):
    def answer(db, question, **kwargs):
        return RAGAnswer(
            question=question,
            answer="ok",
            citations=[],
            sufficient_context=True,
            retrieved=0,
            discarded_citations=0,
        )

    monkeypatch.setattr(chat_api, "answer_question", answer)


def test_demo_tope_por_visitante(client, fake_rag, monkeypatch):
    monkeypatch.setattr(settings, "demo_chat_per_visitor_per_day", 2)
    client.post("/auth/demo")
    first = client.post("/chat", json={"question": "hola uno"})
    assert first.status_code == 200
    assert first.json()["quota_remaining"] == 1
    assert client.post("/chat", json={"question": "hola dos"}).status_code == 200
    blocked = client.post("/chat", json={"question": "hola tres"})
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers


def test_demo_tope_global_entre_visitantes(db_session, fake_rag, monkeypatch):
    monkeypatch.setattr(settings, "demo_enabled", True)
    monkeypatch.setattr(settings, "demo_chat_global_per_day", 2)
    a, b = TestClient(app), TestClient(app)
    a.post("/auth/demo")
    b.post("/auth/demo")
    assert a.post("/chat", json={"question": "uno"}).status_code == 200
    assert b.post("/chat", json={"question": "dos"}).status_code == 200
    # Otro visitante, con su cupo propio intacto, choca con el global.
    assert a.post("/chat", json={"question": "tres"}).status_code == 429


# --- Panel admin ---


@pytest.fixture
def admin_client(client, monkeypatch):
    google_login(client, monkeypatch, ADMIN)
    return client


def admin_id(db_session) -> str:
    with db_session() as db:
        return str(db.scalar(select(User.id).where(User.email == ADMIN)))


def test_admin_autoriza_un_correo(admin_client):
    created = admin_client.post(
        "/admin/users", json={"email": " Nuevo@Example.com ", "role": "reviewer"}
    )
    assert created.status_code == 201
    assert created.json()["email"] == "nuevo@example.com"
    emails = [u["email"] for u in admin_client.get("/admin/users").json()["items"]]
    assert "nuevo@example.com" in emails
    duplicate = admin_client.post(
        "/admin/users", json={"email": "nuevo@example.com", "role": "reviewer"}
    )
    assert duplicate.status_code == 409


def test_admin_no_asigna_rol_demo_ni_correo_invalido(admin_client):
    assert (
        admin_client.post("/admin/users", json={"email": "a@b.co", "role": "demo"}).status_code
        == 422
    )
    assert (
        admin_client.post(
            "/admin/users", json={"email": "no-es-correo", "role": "reviewer"}
        ).status_code
        == 422
    )


def test_admin_no_se_quita_el_acceso_a_si_mismo(admin_client, db_session):
    response = admin_client.patch(
        f"/admin/users/{admin_id(db_session)}", json={"is_active": False}
    )
    assert response.status_code == 409


def test_siempre_queda_un_admin(admin_client, db_session):
    second = admin_client.post(
        "/admin/users", json={"email": "otra@example.com", "role": "admin"}
    ).json()
    # Con dos admins se puede bajar a la otra...
    assert (
        admin_client.patch(
            f"/admin/users/{second['id']}", json={"role": "reviewer"}
        ).status_code
        == 200
    )
    # ...y quien queda no puede bajarse a si mismo.
    response = admin_client.patch(
        f"/admin/users/{admin_id(db_session)}", json={"role": "reviewer"}
    )
    assert response.status_code == 409


def test_quitar_acceso_corta_la_sesion_en_la_siguiente_peticion(
    client, monkeypatch, db_session
):
    with db_session() as db:
        db.add(User(email="revisora@example.com", role=Role.reviewer.value))
        db.commit()
    reviewer = TestClient(app)
    google_login(reviewer, monkeypatch, "revisora@example.com")
    assert reviewer.get("/documents").status_code == 200

    google_login(client, monkeypatch, ADMIN)
    with db_session() as db:
        target = db.scalar(select(User.id).where(User.email == "revisora@example.com"))
    assert client.patch(f"/admin/users/{target}", json={"is_active": False}).status_code == 200
    assert reviewer.get("/documents").status_code == 403


def test_seed_admins_no_pisa_roles(db_session, monkeypatch):
    monkeypatch.setattr(settings, "admin_emails", ADMIN)
    with db_session() as db:
        user = db.scalar(select(User).where(User.email == ADMIN))
        user.role = Role.reviewer.value
        db.commit()
        core_auth.seed_admins(db)
        assert db.scalar(select(User.role).where(User.email == ADMIN)) == Role.reviewer.value


def test_overview_reporta_el_cupo_del_demo(admin_client):
    data = admin_client.get("/admin/overview").json()
    assert data["demo"]["chat_limit_per_day"] == settings.demo_chat_global_per_day
    assert "month_cost_usd" in data


# --- Chat por etapas ---


def test_chat_stream_emite_etapas_y_resultado(client, monkeypatch):
    import json as _json

    from app.core import progress as _progress

    def answer(db, question, **kwargs):
        _progress.report("searching")
        _progress.report("answering", excerpts=3)
        return RAGAnswer(
            question=question,
            answer="ok",
            citations=[],
            sufficient_context=True,
            retrieved=3,
            discarded_citations=0,
        )

    monkeypatch.setattr(chat_api, "answer_question", answer)
    client.post("/auth/demo")
    response = client.post("/chat/stream", json={"question": "hola"})
    assert response.status_code == 200
    events = [_json.loads(line) for line in response.text.splitlines() if line]
    stages = [e["stage"] for e in events if e["type"] == "stage"]
    assert stages == ["started", "searching", "answering"]
    assert events[-1]["type"] == "result"
    assert events[-1]["data"]["answer"] == "ok"
    assert events[-1]["data"]["quota_remaining"] == settings.demo_chat_per_visitor_per_day - 1


def test_chat_stream_respeta_el_tope_antes_de_transmitir(client, fake_rag, monkeypatch):
    monkeypatch.setattr(settings, "demo_chat_per_visitor_per_day", 1)
    client.post("/auth/demo")
    assert client.post("/chat/stream", json={"question": "uno"}).status_code == 200
    assert client.post("/chat/stream", json={"question": "dos"}).status_code == 429


def test_cupo_de_voyage_solo_espera_cuando_se_llena(monkeypatch):
    from app.core import progress as _progress
    from app.services import embeddings

    clock = {"t": 1000.0}
    sleeps: list[float] = []
    seen: list[str] = []
    monkeypatch.setattr(settings, "voyage_requests_per_minute", 2)
    monkeypatch.setattr(embeddings.time, "monotonic", lambda: clock["t"])
    monkeypatch.setattr(
        embeddings.time,
        "sleep",
        lambda s: (sleeps.append(s), clock.__setitem__("t", clock["t"] + s)),
    )
    embeddings._recent_calls.clear()
    token = _progress.listen(lambda stage, data: seen.append(stage))
    try:
        embeddings._wait_for_turn()
        clock["t"] += 1
        embeddings._wait_for_turn()
        assert sleeps == []  # dos llamadas seguidas caben en el minuto
        clock["t"] += 1
        embeddings._wait_for_turn()  # la tercera espera a que salga la primera
        assert len(sleeps) == 1 and 57 < sleeps[0] < 59
        assert seen == ["waiting"]
    finally:
        _progress._listener.reset(token)
        embeddings._recent_calls.clear()


def test_mensajes_en_el_idioma_de_la_cookie(client):
    """La cookie del frontend elige el idioma de los errores; sin ella, espanol."""
    assert client.get("/auth/me").json()["detail"] == "Hay que iniciar sesión."
    client.cookies.set("docuflow_lang", "en")
    assert client.get("/auth/me").json()["detail"] == "You need to sign in."
    client.cookies.set("docuflow_lang", "fr")  # desconocido: idioma base
    assert client.get("/auth/me").json()["detail"] == "Hay que iniciar sesión."
