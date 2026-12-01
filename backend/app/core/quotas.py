"""Cupos por persona: cuantas facturas, cuantas paginas y cuantas preguntas.

Un revisor es alguien probando DocuFlow con sus propias facturas, y cada una
cuesta tokens. El admin fija sus cupos en el panel; sin valor propio, rige el
de config.py. El demo no sube nada y su chat tiene topes aparte (chat.py).
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.permissions import Role
from app.models import Document, User


def chat_limit(user: User) -> int:
    if user.chat_per_day is not None:
        return user.chat_per_day
    if user.role == Role.admin.value:
        return settings.user_chat_per_day
    return settings.reviewer_chat_per_day


def document_limit(user: User) -> int | None:
    """None = sin tope."""
    if user.max_documents is not None:
        return user.max_documents
    if user.role == Role.admin.value:
        return None
    return settings.reviewer_max_documents


def page_limit(user: User) -> int | None:
    if user.role == Role.admin.value:
        return None
    return settings.reviewer_max_pages


def upload_mb_limit(user: User) -> int:
    if user.role == Role.admin.value:
        return settings.max_upload_mb
    return settings.reviewer_max_upload_mb


def documents_used(db: Session, user: User) -> int:
    return db.scalar(select(func.count()).where(Document.owner_id == user.id)) or 0


def upload_quota(db: Session, user: User) -> dict:
    limit = document_limit(user)
    used = documents_used(db, user)
    return {
        "used": used,
        "limit": limit,
        "remaining": None if limit is None else max(0, limit - used),
        "max_pages": page_limit(user),
        "max_upload_mb": upload_mb_limit(user),
    }
