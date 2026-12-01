"""Autenticacion minima por contrasena compartida.

La demo la usan pocas personas con una sola contrasena. No hace falta una
tabla de usuarios: el login compara contra AUTH_PASSWORD y devuelve un token
firmado con HMAC que expira. Sin dependencias nuevas, solo la stdlib.

Si AUTH_PASSWORD no esta definida, la autenticacion queda desactivada (util en
desarrollo y tests). /health lo reporta para que un despliegue sin contrasena
se note de inmediato.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

from fastapi import HTTPException, Request, status

from app.core.config import settings


def auth_enabled() -> bool:
    return bool(settings.auth_password)


def _secret() -> bytes:
    # Derivado de la contrasena si no hay un secreto propio: cambiar la
    # contrasena invalida todos los tokens emitidos, que es lo que se espera.
    base = settings.auth_secret or f"docuflow-token:{settings.auth_password}"
    return hashlib.sha256(base.encode()).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def check_password(candidate: str) -> bool:
    expected = (settings.auth_password or "").encode()
    return hmac.compare_digest(candidate.encode(), expected)


def issue_token() -> tuple[str, int]:
    expires_at = int(time.time()) + settings.auth_token_ttl_hours * 3600
    payload = _b64(json.dumps({"exp": expires_at}).encode())
    signature = _b64(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{signature}", expires_at


def verify_token(token: str) -> bool:
    try:
        payload, signature = token.split(".", 1)
        expected = _b64(hmac.new(_secret(), payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            return False
        return int(json.loads(_unb64(payload))["exp"]) > time.time()
    except (ValueError, KeyError, TypeError):
        return False


def require_auth(request: Request) -> None:
    """Dependencia para todas las rutas protegidas.

    Acepta `Authorization: Bearer <token>` o `?token=` en la URL. Lo segundo
    existe solo porque un <img src> no puede mandar headers.
    """
    if not auth_enabled():
        return
    header = request.headers.get("authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else ""
    token = token or request.query_params.get("token", "")
    if not token or not verify_token(token):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Not authenticated.",
            headers={"WWW-Authenticate": "Bearer"},
        )
