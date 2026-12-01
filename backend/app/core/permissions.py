"""Roles y permisos.

El codigo pregunta por permisos, nunca por roles: `if role != "demo"`
esparcido por los endpoints es una regla que vive en veinte sitios y se
olvida en el veintiuno.
"""

from __future__ import annotations

import enum


class Role(str, enum.Enum):
    admin = "admin"
    reviewer = "reviewer"
    demo = "demo"


class Permission(str, enum.Enum):
    view = "view"
    upload = "upload"
    correct = "correct"
    reprocess = "reprocess"
    chat = "chat"
    manage_users = "manage_users"
    # Borrar documentos de cualquiera para liberar disco. Solo admin.
    delete_documents = "delete_documents"
    # Borrar lo que uno mismo subio: una factura subida por error.
    delete_own_documents = "delete_own_documents"


_REVIEWER = {
    Permission.view,
    Permission.upload,
    Permission.correct,
    Permission.reprocess,
    Permission.chat,
    Permission.delete_own_documents,
}

# El demo ve todo y pregunta al chat (con tope). Corregir lo simula el
# frontend sin llamar a la API: la cuenta es compartida y lo que uno guarde
# lo veria el siguiente visitante.
_PERMISSIONS: dict[str, frozenset[Permission]] = {
    Role.admin.value: frozenset(
        _REVIEWER | {Permission.manage_users, Permission.delete_documents}
    ),
    Role.reviewer.value: frozenset(_REVIEWER),
    Role.demo.value: frozenset({Permission.view, Permission.chat}),
}

# Roles que un admin puede asignar desde el panel. El demo lo crea el sistema.
ASSIGNABLE_ROLES = {Role.admin.value, Role.reviewer.value}


def permissions_for(role: str) -> frozenset[Permission]:
    """Un rol desconocido no puede nada: fallar cerrado."""
    return _PERMISSIONS.get(role, frozenset())


def can(role: str, permission: Permission) -> bool:
    return permission in permissions_for(role)
