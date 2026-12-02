"""Sesion y permisos.

Dos formas de entrar: Google para las cuentas reales y un clic para el demo
publico. En las dos, la sesion es una cookie HttpOnly firmada: ningun script
de la pagina la puede leer, que es por donde se roban las sesiones.

**Google dice quien es; la tabla `users` dice si entra.** Un correo que no
este ahi se rechaza aunque Google lo haya verificado.
"""

from __future__ import annotations

import logging
import secrets
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.i18n import tr
from app.core.permissions import Permission, Role, can
from app.models import User

log = logging.getLogger("docuflow.auth")

SESSION_EMAIL = "user_email"
# Identifica a cada visitante del demo. La cuenta demo es una sola fila
# compartida; sin esto, el tope "por visitante" seria un tope para todos.
SESSION_VISITOR = "demo_visitor"


def current_user(request: Request, db: Annotated[Session, Depends(get_db)]) -> User:
    """El usuario de la sesion, comprobado contra la base en cada peticion.

    De la cookie solo se cree el correo. Quitarle el acceso a alguien surte
    efecto en su siguiente peticion, no cuando le venza la sesion.
    """
    email = request.session.get(SESSION_EMAIL)
    if not email:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, tr("Hay que iniciar sesión.", "You need to sign in.")
        )

    user = db.scalar(select(User).where(User.email == email.lower(), User.is_active.is_(True)))
    if user is None:
        request.session.clear()
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            tr("Esta cuenta ya no tiene acceso.", "This account no longer has access."),
        )
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require(permission: Permission):
    """Dependencia que exige un permiso concreto."""

    def check(user: CurrentUser) -> User:
        if not can(user.role, permission):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                tr(
                    "Tu cuenta no tiene permiso para esta acción.",
                    "Your account isn't allowed to do this.",
                ),
            )
        return user

    return check


def authorized(db: Session, email: str) -> User | None:
    """La fila si el correo puede entrar; None si no. No crea nada."""
    return db.scalar(
        select(User).where(User.email == email.strip().lower(), User.is_active.is_(True))
    )


def open_session(request: Request, db: Session, user: User) -> None:
    # Se limpia antes: si alguien entra con otra cuenta en el mismo navegador
    # no hereda el visitante ni el estado OAuth de la sesion anterior.
    request.session.clear()
    request.session[SESSION_EMAIL] = user.email
    if user.role == Role.demo.value:
        request.session[SESSION_VISITOR] = secrets.token_urlsafe(16)
    user.last_login_at = func.now()
    db.commit()
    log.info("entro %s como %s", user.email, user.role)


def close_session(request: Request) -> None:
    request.session.clear()


def ensure_demo_user(db: Session) -> User | None:
    """Crea el usuario demo si no existe. Si alguien le cambio el rol, lo baja.

    Su rol es lo que lo hace seguro: la cuenta publica nunca puede escalar por
    un cambio en la base.
    """
    if not settings.demo_enabled:
        return None
    email = settings.demo_email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(email=email, role=Role.demo.value, display_name="Visitante demo")
        db.add(user)
        db.commit()
    elif user.role != Role.demo.value or not user.is_active:
        user.role = Role.demo.value
        user.is_active = True
        db.commit()
    return user


def seed_admins(db: Session) -> None:
    """Siembra los admins de ADMIN_EMAILS.

    Solo crea. Nunca pisa el rol de una fila existente ni reactiva a alguien
    desactivado desde el panel: la configuracion no debe deshacer lo que un
    admin decidio.
    """
    for email in settings.admin_email_list:
        if db.scalar(select(User).where(User.email == email)) is None:
            db.add(User(email=email, role=Role.admin.value))
            log.info("admin sembrado: %s", email)
    db.commit()
