"""Panel de administracion: quien puede entrar y cuanto consume.

Autorizar un correo no crea nada en Google ni manda nada: solo deja pasar a
ese correo cuando entre. Tres reglas que no se negocian, porque romperlas deja
el sistema sin dueno: nadie se desactiva ni se baja el rol a si mismo, siempre
queda al menos un admin activo, y el demo no se gestiona desde aqui.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import rate_limit
from app.core.auth import require
from app.core.config import settings
from app.core.db import get_db
from app.core.permissions import ASSIGNABLE_ROLES, Permission, Role
from app.models import LLMCall, User

router = APIRouter(prefix="/admin", tags=["admin"])

Admin = Annotated[User, Depends(require(Permission.manage_users))]

# Lo justo para no autorizar un error de dedo. Si el correo existe lo decide
# Google cuando la persona entre.
EMAIL = re.compile(r"^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$")


class UserCreate(BaseModel):
    email: str
    role: str


class UserUpdate(BaseModel):
    role: str | None = None
    is_active: bool | None = None


def _usage_by_user(db: Session) -> dict[uuid.UUID, tuple[int, float]]:
    rows = db.execute(
        select(LLMCall.user_id, func.count(), func.coalesce(func.sum(LLMCall.cost_usd), 0))
        .where(LLMCall.user_id.isnot(None))
        .group_by(LLMCall.user_id)
    ).all()
    return {row[0]: (row[1], float(row[2])) for row in rows}


def _row(user: User, usage: dict[uuid.UUID, tuple[int, float]]) -> dict:
    calls, cost = usage.get(user.id, (0, 0.0))
    return {
        "id": str(user.id),
        "email": user.email,
        "display_name": user.display_name,
        "picture_url": user.picture_url,
        "role": user.role,
        "is_active": user.is_active,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "chat_calls": calls,
        "cost_usd": round(cost, 6),
    }


def _active_admins(db: Session) -> int:
    """Admins activos, bloqueando sus filas.

    Sin FOR UPDATE, dos admins desactivandose el uno al otro a la vez veian
    "quedan dos" cada uno y dejaban cero.
    """
    rows = db.execute(
        select(User.id)
        .where(User.role == Role.admin.value, User.is_active.is_(True))
        .with_for_update()
    ).all()
    return len(rows)


@router.get("/users")
def list_users(_: Admin, db: Session = Depends(get_db)) -> dict:
    users = db.scalars(
        select(User).where(User.role != Role.demo.value).order_by(User.created_at)
    ).all()
    usage = _usage_by_user(db)
    return {"items": [_row(u, usage) for u in users]}


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(body: UserCreate, _: Admin, db: Session = Depends(get_db)) -> dict:
    email = body.email.strip().lower()
    if not EMAIL.match(email) or len(email) > 320:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Ese correo no es válido.")
    if body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "El rol tiene que ser admin o revisor."
        )
    if email == settings.demo_email.strip().lower():
        raise HTTPException(status.HTTP_409_CONFLICT, "Ese correo es el de la cuenta demo.")
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Ese correo ya está autorizado.")

    user = User(email=email, role=body.role, is_active=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    return _row(user, {})


@router.patch("/users/{user_id}")
def update_user(
    user_id: uuid.UUID, body: UserUpdate, actor: Admin, db: Session = Depends(get_db)
) -> dict:
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ese usuario no existe.")
    if target.role == Role.demo.value:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "La cuenta demo no se gestiona aquí.")
    if body.role is not None and body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "El rol tiene que ser admin o revisor."
        )

    is_self = target.id == actor.id
    if is_self and body.is_active is False:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "No puedes quitarte el acceso a ti mismo."
        )
    if is_self and body.role is not None and body.role != target.role:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "No puedes quitarte el rol de admin a ti mismo."
        )

    stops_being_admin = (
        target.role == Role.admin.value
        and target.is_active
        and (
            (body.role is not None and body.role != Role.admin.value)
            or body.is_active is False
        )
    )
    if stops_being_admin and _active_admins(db) <= 1:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Tiene que quedar al menos un admin activo."
        )

    if body.role is not None:
        target.role = body.role
    if body.is_active is not None:
        # Basta para cerrar sus sesiones: current_user mira la tabla en cada
        # peticion y la siguiente ya responde 403.
        target.is_active = body.is_active
    db.commit()
    return _row(target, _usage_by_user(db))


@router.get("/overview")
def overview(_: Admin, db: Session = Depends(get_db)) -> dict:
    """Lo que un admin quiere ver de un vistazo: el demo y el gasto."""
    zone = rate_limit.local_zone()
    demo_today = rate_limit.peek(
        db,
        scope="chat_demo_global",
        key="global",
        limit=settings.demo_chat_global_per_day,
        window_seconds=rate_limit.DAY,
        zone=zone,
    )
    month_start = datetime.now(zone).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    month_cost = db.scalar(
        select(func.coalesce(func.sum(LLMCall.cost_usd), 0)).where(
            LLMCall.created_at >= month_start
        )
    )
    demo = db.scalar(select(User).where(User.role == Role.demo.value))
    demo_usage = _usage_by_user(db).get(demo.id, (0, 0.0)) if demo else (0, 0.0)
    return {
        "demo": {
            "enabled": settings.demo_enabled,
            "chat_today": demo_today.count,
            "chat_limit_per_day": demo_today.limit,
            "chat_limit_per_visitor": settings.demo_chat_per_visitor_per_day,
            "last_login_at": demo.last_login_at.isoformat()
            if demo and demo.last_login_at
            else None,
            "chat_calls_total": demo_usage[0],
            "cost_usd_total": round(demo_usage[1], 6),
        },
        "month_cost_usd": round(float(month_cost or 0), 6),
    }
