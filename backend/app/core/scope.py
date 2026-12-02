"""Que documentos ve cada quien.

Cada factura tiene dueno. Tres reglas, y nada mas:

- admin: todo, para poder dar soporte y medir el gasto.
- revisor: solo lo que subio. Asi alguien prueba DocuFlow "desde cero" sin
  ver las facturas de nadie ni que nadie vea las suyas.
- demo: solo la vitrina (`showcase`), que es lo que sube un admin. Nunca lo
  de un revisor: el demo es publico y esas son facturas reales de alguien.

Toda consulta que toque documentos, fragmentos o campos pasa por aqui. Un
documento fuera del alcance responde 404, no 403: no se confirma que exista.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, true
from sqlalchemy.orm import Session

from app.core.i18n import tr
from app.core.permissions import Role
from app.models import Document, User


@dataclass(frozen=True)
class Scope:
    everything: bool = False
    owner_id: uuid.UUID | None = None
    showcase_only: bool = False

    def condition(self) -> ColumnElement[bool]:
        """Filtro ORM sobre Document."""
        if self.everything:
            return true()
        if self.showcase_only:
            return Document.showcase.is_(True)
        return Document.owner_id == self.owner_id

    def sql(self, alias: str = "d") -> tuple[str, dict]:
        """El mismo filtro para SQL crudo, con sus parametros."""
        if self.everything:
            return "TRUE", {}
        if self.showcase_only:
            return f"{alias}.showcase", {}
        return f"{alias}.owner_id = :scope_owner", {"scope_owner": str(self.owner_id)}


def scope_for(user: User) -> Scope:
    if user.role == Role.admin.value:
        return Scope(everything=True)
    if user.role == Role.demo.value:
        return Scope(showcase_only=True)
    # Rol desconocido o revisor: lo suyo. Un rol nuevo sin regla no ve de mas.
    return Scope(owner_id=user.id)


def visible_document(db: Session, user: User, document_id: uuid.UUID) -> Document:
    """El documento si esta persona lo puede ver; si no, 404."""
    document = db.get(Document, document_id)
    if document is None or not _in_scope(document, scope_for(user)):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            tr("No se encontró el documento.", "Document not found."),
        )
    return document


def _in_scope(document: Document, scope: Scope) -> bool:
    if scope.everything:
        return True
    if scope.showcase_only:
        return bool(document.showcase)
    return document.owner_id == scope.owner_id
