"""Tests del login por contrasena compartida. No necesitan base de datos."""

from __future__ import annotations

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.api import auth as auth_api
from app.core import auth
from app.core.config import settings


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "auth_password", "clave-de-prueba")
    monkeypatch.setattr(settings, "auth_secret", None)
    auth_api._failures.clear()

    app = FastAPI()
    app.include_router(auth_api.router)

    @app.get("/protegido", dependencies=[Depends(auth.require_auth)])
    def protegido() -> dict:
        return {"ok": True}

    return TestClient(app)


def test_sin_token_rechaza(client):
    assert client.get("/protegido").status_code == 401


def test_password_incorrecta(client):
    assert client.post("/auth/login", json={"password": "mala"}).status_code == 401


def test_login_y_acceso_con_bearer_y_query(client):
    token = client.post("/auth/login", json={"password": "clave-de-prueba"}).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/protegido", headers=headers).status_code == 200
    assert client.get(f"/protegido?token={token}").status_code == 200


def test_token_manipulado_rechaza(client):
    token = client.post("/auth/login", json={"password": "clave-de-prueba"}).json()["token"]
    payload, signature = token.split(".")
    forged = f"{payload}x.{signature}"
    headers = {"Authorization": f"Bearer {forged}"}
    assert client.get("/protegido", headers=headers).status_code == 401


def test_token_vencido_rechaza(client, monkeypatch):
    monkeypatch.setattr(settings, "auth_token_ttl_hours", -1)
    token, _ = auth.issue_token()
    assert not auth.verify_token(token)


def test_cambiar_password_invalida_tokens(client, monkeypatch):
    token, _ = auth.issue_token()
    monkeypatch.setattr(settings, "auth_password", "otra-clave")
    assert not auth.verify_token(token)


def test_bloqueo_por_fuerza_bruta(client):
    for _ in range(auth_api.MAX_FAILURES):
        client.post("/auth/login", json={"password": "mala"})
    response = client.post("/auth/login", json={"password": "clave-de-prueba"})
    assert response.status_code == 429
