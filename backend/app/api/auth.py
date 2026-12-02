"""Entrada y salida: Google para cuentas reales, un clic para el demo."""

from __future__ import annotations

import logging
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.core import quotas, rate_limit
from app.core.auth import (
    SESSION_VISITOR,
    CurrentUser,
    authorized,
    close_session,
    ensure_demo_user,
    open_session,
)
from app.core.config import settings
from app.core.db import get_db
from app.core.i18n import tr
from app.core.permissions import Permission, Role, permissions_for
from app.models import User

log = logging.getLogger("docuflow.auth")

router = APIRouter(prefix="/auth", tags=["auth"])

OAUTH_STATE = "oauth_state"


def _google():
    """Cliente OAuth construido al vuelo, para que el modulo importe sin credenciales."""
    from authlib.integrations.starlette_client import OAuth

    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            tr(
                "La entrada con Google no está configurada.",
                "Google sign-in isn't configured.",
            ),
        )
    oauth = OAuth()
    oauth.register(
        name="google",
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret,
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )
    return oauth.google


def _login_error(code: str) -> RedirectResponse:
    return RedirectResponse(f"{settings.frontend_url}/entrar?error={code}")


@router.get("/google/start")
async def google_start(request: Request):
    client = _google()
    # state contra CSRF: sin el, alguien puede hacer que una victima complete
    # un intercambio ajeno y quede dentro con la cuenta de otro.
    state = secrets.token_urlsafe(32)
    request.session[OAUTH_STATE] = state
    return await client.authorize_redirect(request, settings.oauth_redirect_url, state=state)


@router.get("/google/callback")
async def google_callback(request: Request, db: Session = Depends(get_db)):
    """Vuelta de Google. Aqui se decide si entra."""
    expected = request.session.pop(OAUTH_STATE, None)
    if not expected or expected != request.query_params.get("state"):
        return _login_error("intercambio")
    if request.query_params.get("error"):
        # La persona cancelo en la pantalla de Google.
        return _login_error("cancelado")

    try:
        token = await _google().authorize_access_token(request)
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("Google rechazo el intercambio: %s", type(exc).__name__)
        return _login_error("google")

    info = token.get("userinfo") or {}
    email = (info.get("email") or "").strip().lower()
    # Un correo sin verificar no prueba nada.
    if not email or not info.get("email_verified"):
        return _login_error("sin_verificar")

    user = authorized(db, email)
    if user is None or user.role == Role.demo.value:
        log.warning("intento de entrada de %s sin acceso", email)
        return _login_error("sin_acceso")

    if info.get("name") and not user.display_name:
        user.display_name = str(info["name"])[:128]
    picture = info.get("picture")
    if isinstance(picture, str) and picture.startswith("https://") and len(picture) <= 500:
        user.picture_url = picture

    open_session(request, db, user)
    return RedirectResponse(settings.frontend_url)


@router.post("/demo")
def demo_login(request: Request, db: Session = Depends(get_db)) -> dict:
    """Entrada de un clic al demo publico.

    El tope es global y por minuto. Un tope por IP no sirve aqui: detras del
    proxy de Vercel todas las peticiones llegan desde las IPs de Vercel. Lo que
    protege el saldo son los topes diarios del chat, no este.
    """
    if not settings.demo_enabled:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            tr("El demo no está disponible.", "The demo isn't available."),
        )

    limit = rate_limit.hit(
        db,
        scope="demo_login",
        key="global",
        limit=settings.demo_login_global_per_minute,
        window_seconds=60,
    )
    # Commit antes de responder: un 429 deshace la transaccion y el contador
    # nunca subiria para quien ya se paso.
    db.commit()
    if not limit.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            tr(
                "Mucha gente entrando al demo a la vez. Prueba en un minuto.",
                "Lots of people are entering the demo at once. Try again in a minute.",
            ),
            headers={"Retry-After": str(limit.retry_after_seconds)},
        )

    user = ensure_demo_user(db)
    if user is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            tr("El demo no está disponible.", "The demo isn't available."),
        )
    open_session(request, db, user)
    return profile(request, db, user)


@router.post("/logout")
def logout(request: Request) -> dict:
    close_session(request)
    return {"ok": True}


@router.get("/me")
def me(request: Request, user: CurrentUser, db: Session = Depends(get_db)) -> dict:
    """Quien soy y que puedo. La interfaz lo usa para no ofrecer lo que va a fallar.

    Esconder no es impedir: cada endpoint vuelve a comprobar el permiso.
    """
    return profile(request, db, user)


def chat_quota(request: Request, db: Session, user: User) -> dict:
    """Cupo de preguntas al chat que le queda hoy a esta sesion."""
    zone = rate_limit.local_zone()
    if user.role == Role.demo.value:
        visitor = request.session.get(SESSION_VISITOR, "anon")
        mine = rate_limit.peek(
            db,
            scope="chat_demo_visitor",
            key=rate_limit.opaque_key(visitor),
            limit=settings.demo_chat_per_visitor_per_day,
            window_seconds=rate_limit.DAY,
            zone=zone,
        )
        shared = rate_limit.peek(
            db,
            scope="chat_demo_global",
            key="global",
            limit=settings.demo_chat_global_per_day,
            window_seconds=rate_limit.DAY,
            zone=zone,
        )
        remaining = min(mine.remaining, shared.remaining)
        return {"used": mine.count, "limit": mine.limit, "remaining": remaining}
    mine = rate_limit.peek(
        db,
        scope="chat_user",
        key=str(user.id),
        limit=quotas.chat_limit(user),
        window_seconds=rate_limit.DAY,
        zone=zone,
    )
    return {"used": mine.count, "limit": mine.limit, "remaining": mine.remaining}


def profile(request: Request, db: Session, user: User) -> dict:
    return {
        "email": user.email,
        "role": user.role,
        "display_name": user.display_name,
        "picture_url": user.picture_url,
        "permissions": sorted(p.value for p in permissions_for(user.role)),
        "chat_quota": chat_quota(request, db, user),
        # Solo quien puede subir: cuantas facturas lleva y cuantas le quedan.
        "upload_quota": quotas.upload_quota(db, user)
        if Permission.upload in permissions_for(user.role)
        else None,
    }
