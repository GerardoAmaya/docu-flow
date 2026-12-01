"""Avisos de progreso desde el fondo del pipeline hasta quien escucha.

El chat transmite por etapas que esta pasando (buscar, esperar turno con la
API de embeddings, redactar, verificar citas). Esas etapas ocurren varias
capas abajo de la ruta; pasar un callback por cada funcion ensuciaria todas
las firmas. Una ContextVar lleva el oyente sin tocarlas, y fuera del chat no
hay oyente y `report` no hace nada.
"""

from __future__ import annotations

from collections.abc import Callable
from contextvars import ContextVar
from typing import Any

Listener = Callable[[str, dict[str, Any]], None]

_listener: ContextVar[Listener | None] = ContextVar("progress_listener", default=None)


def listen(listener: Listener | None):
    """Instala un oyente para el contexto actual. Devuelve el token para quitarlo."""
    return _listener.set(listener)


def report(stage: str, **data: Any) -> None:
    listener = _listener.get()
    if listener is not None:
        listener(stage, data)
