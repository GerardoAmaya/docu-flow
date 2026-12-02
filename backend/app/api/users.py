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

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import quotas, rate_limit
from app.core.auth import require
from app.core.config import settings
from app.core.db import get_db
from app.core.i18n import tr
from app.core.permissions import ASSIGNABLE_ROLES, Permission, Role
from app.models import Document, DocumentStatus, ExtractedField, LLMCall, User
from app.services import cleanup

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
    # null vuelve al valor por defecto del rol; omitirlo no lo toca.
    max_documents: int | None = Field(default=None, ge=0, le=10_000)
    chat_per_day: int | None = Field(default=None, ge=0, le=10_000)


def _documents_by_owner(db: Session) -> dict[uuid.UUID, int]:
    rows = db.execute(
        select(Document.owner_id, func.count())
        .where(Document.owner_id.isnot(None))
        .group_by(Document.owner_id)
    ).all()
    return {row[0]: row[1] for row in rows}


def _usage_by_user(db: Session) -> dict[uuid.UUID, tuple[int, float]]:
    rows = db.execute(
        select(LLMCall.user_id, func.count(), func.coalesce(func.sum(LLMCall.cost_usd), 0))
        .where(LLMCall.user_id.isnot(None))
        .group_by(LLMCall.user_id)
    ).all()
    return {row[0]: (row[1], float(row[2])) for row in rows}


def _row(
    user: User,
    usage: dict[uuid.UUID, tuple[int, float]],
    documents: dict[uuid.UUID, int] | None = None,
) -> dict:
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
        "documents": (documents or {}).get(user.id, 0),
        # Lo que rige hoy (propio o por defecto) y si es propio, para que el
        # panel muestre "30 (por defecto)" distinto de un 30 elegido a mano.
        "max_documents": quotas.document_limit(user),
        "max_documents_custom": user.max_documents is not None,
        "chat_per_day": quotas.chat_limit(user),
        "chat_per_day_custom": user.chat_per_day is not None,
        "max_pages": quotas.page_limit(user),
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
    documents = _documents_by_owner(db)
    return {"items": [_row(u, usage, documents) for u in users]}


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(body: UserCreate, _: Admin, db: Session = Depends(get_db)) -> dict:
    email = body.email.strip().lower()
    if not EMAIL.match(email) or len(email) > 320:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            tr("Ese correo no es válido.", "That email isn't valid."),
        )
    if body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            tr(
                "El rol tiene que ser admin o revisor.",
                "The role has to be admin or reviewer.",
            ),
        )
    if email == settings.demo_email.strip().lower():
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            tr(
                "Ese correo es el de la cuenta demo.",
                "That email belongs to the demo account.",
            ),
        )
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            tr("Ese correo ya está autorizado.", "That email already has access."),
        )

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
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, tr("Ese usuario no existe.", "That user doesn't exist.")
        )
    if target.role == Role.demo.value:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            tr("La cuenta demo no se gestiona aquí.", "The demo account isn't managed here."),
        )
    if body.role is not None and body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            tr(
                "El rol tiene que ser admin o revisor.",
                "The role has to be admin or reviewer.",
            ),
        )

    is_self = target.id == actor.id
    if is_self and body.is_active is False:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            tr(
                "No puedes quitarte el acceso a ti mismo.", "You can't remove your own access."
            ),
        )
    if is_self and body.role is not None and body.role != target.role:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            tr(
                "No puedes quitarte el rol de admin a ti mismo.",
                "You can't remove your own admin role.",
            ),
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
            status.HTTP_409_CONFLICT,
            tr(
                "Tiene que quedar al menos un admin activo.",
                "There has to be at least one active admin.",
            ),
        )

    if body.role is not None:
        target.role = body.role
    if body.is_active is not None:
        # Basta para cerrar sus sesiones: current_user mira la tabla en cada
        # peticion y la siguiente ya responde 403.
        target.is_active = body.is_active
    if "max_documents" in body.model_fields_set:
        target.max_documents = body.max_documents
    if "chat_per_day" in body.model_fields_set:
        target.chat_per_day = body.chat_per_day
    db.commit()
    return _row(target, _usage_by_user(db), _documents_by_owner(db))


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
        "storage": {
            **cleanup.disk_usage(),
            "documents": db.scalar(select(func.count()).select_from(Document)) or 0,
        },
        "defaults": {
            "reviewer_max_documents": settings.reviewer_max_documents,
            "reviewer_chat_per_day": settings.reviewer_chat_per_day,
            "reviewer_max_pages": settings.reviewer_max_pages,
        },
    }


# --- Actividad ---

FIELD_LABELS = {
    "vendor_name": "Proveedor",
    "vendor_tax_id": "NIT del proveedor",
    "buyer_name": "Cliente",
    "buyer_tax_id": "NIT del cliente",
    "invoice_number": "Número de factura",
    "issue_date": "Fecha de emisión",
    "due_date": "Vencimiento",
    "currency": "Moneda",
    "subtotal": "Subtotal",
    "tax_amount": "IVA",
    "total": "Total",
}


def _event(kind: str, key: str, when: datetime, **data) -> dict:
    return {
        # Estable entre lecturas: el panel lo usa para animar solo lo nuevo.
        "id": f"{kind}:{key}",
        "kind": kind,
        "at": when.isoformat(),
        **data,
    }


@router.get("/activity")
def activity(
    _: Admin,
    limit: int = Query(default=40, ge=5, le=100),
    db: Session = Depends(get_db),
) -> dict:
    """Lo que paso, de todos, lo mas reciente primero.

    Se arma con los datos que ya hay y no con una tabla de eventos: un segundo
    registro de los mismos hechos es el que se queda viejo en cuanto un sitio
    cambia algo sin escribir su evento. Asi la bitacora no puede decir nada
    que los datos no digan.

    Una consulta por tipo, cada una con su tope, y la mezcla se ordena aqui.
    Solo admin: dice quien hizo que.
    """
    people = {u.id: u for u in db.scalars(select(User))}
    by_email = {u.email: u for u in people.values()}

    def who(user: User | None, fallback: str | None = None) -> dict:
        if user is None:
            return {"name": fallback, "email": fallback, "role": None, "picture_url": None}
        return {
            "name": user.display_name or user.email.split("@")[0],
            "email": user.email,
            "role": user.role,
            "picture_url": user.picture_url,
        }

    events: list[dict] = []

    for user in people.values():
        if user.last_login_at:
            events.append(
                _event(
                    "login",
                    f"{user.id}:{user.last_login_at.timestamp()}",
                    user.last_login_at,
                    actor=who(user),
                )
            )
        if user.role != Role.demo.value and user.created_at:
            events.append(_event("authorized", str(user.id), user.created_at, actor=who(user)))

    uploads = db.execute(
        select(Document.id, Document.filename, Document.uploaded_at, Document.owner_id)
        .order_by(Document.uploaded_at.desc())
        .limit(limit)
    ).all()
    for row in uploads:
        events.append(
            _event(
                "upload",
                str(row.id),
                row.uploaded_at,
                actor=who(people.get(row.owner_id)),
                document_id=str(row.id),
                filename=row.filename,
            )
        )

    finished = db.execute(
        select(
            Document.id,
            Document.filename,
            Document.processed_at,
            Document.status,
            Document.owner_id,
            Document.error_message,
        )
        .where(Document.processed_at.isnot(None))
        .order_by(Document.processed_at.desc())
        .limit(limit)
    ).all()
    for row in finished:
        failed = row.status == DocumentStatus.failed
        events.append(
            _event(
                "failed" if failed else "processed",
                str(row.id),
                row.processed_at,
                actor=who(people.get(row.owner_id)),
                document_id=str(row.id),
                filename=row.filename,
                status=row.status.value,
                detail=(row.error_message or "")[:160] if failed else None,
            )
        )

    corrections = db.execute(
        select(
            ExtractedField.id,
            ExtractedField.field_name,
            ExtractedField.reviewed_at,
            ExtractedField.reviewed_by,
            ExtractedField.value_text,
            ExtractedField.corrected_value,
            Document.id.label("document_id"),
            Document.filename,
        )
        .join(Document, Document.id == ExtractedField.document_id)
        .where(ExtractedField.reviewed_at.isnot(None))
        .order_by(ExtractedField.reviewed_at.desc())
        .limit(limit)
    ).all()
    for row in corrections:
        changed = (row.corrected_value or "") != (row.value_text or "")
        events.append(
            _event(
                "corrected" if changed else "confirmed",
                str(row.id),
                row.reviewed_at,
                actor=who(by_email.get(row.reviewed_by), row.reviewed_by),
                document_id=str(row.document_id),
                filename=row.filename,
                field=FIELD_LABELS.get(row.field_name, row.field_name),
                # La clave, para que el frontend lo nombre en su idioma.
                field_name=row.field_name,
                before=row.value_text if changed else None,
                after=row.corrected_value,
            )
        )

    questions = db.execute(
        select(
            LLMCall.id, LLMCall.created_at, LLMCall.user_id, LLMCall.cost_usd, LLMCall.error
        )
        .where(LLMCall.purpose == "rag_answer", LLMCall.user_id.isnot(None))
        .order_by(LLMCall.created_at.desc())
        .limit(limit)
    ).all()
    for row in questions:
        events.append(
            _event(
                "question",
                str(row.id),
                row.created_at,
                actor=who(people.get(row.user_id)),
                cost_usd=round(float(row.cost_usd or 0), 6),
                failed=row.error is not None,
            )
        )

    events.sort(key=lambda e: e["at"], reverse=True)
    return {"items": events[:limit]}


@router.post("/users/{user_id}/purge")
def purge_documents(user_id: uuid.UUID, _: Admin, db: Session = Depends(get_db)) -> dict:
    """Vacia el espacio de una persona: borra todas sus facturas.

    La cuenta sigue con acceso; solo se van sus documentos. Los que se estan
    leyendo en este momento se saltan y se informan, en vez de fallar todo.
    """
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, tr("Ese usuario no existe.", "That user doesn't exist.")
        )
    documents = db.scalars(select(Document).where(Document.owner_id == target.id)).all()
    freed = cleanup.Freed()
    skipped = 0
    for document in documents:
        if cleanup.busy(document):
            skipped += 1
            continue
        freed.bytes += cleanup.delete_document(db, document)
        freed.documents += 1
    return {"deleted": freed.documents, "freed_bytes": freed.bytes, "skipped": skipped}
