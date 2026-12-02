"""Idioma de la interfaz para los mensajes que manda el servidor.

El frontend guarda el idioma en la cookie `docuflow_lang` ("es" o "en"). La
API llega por el proxy de Next en el mismo dominio, asi que la cookie viaja
sola en cada peticion: un middleware la lee una vez y la deja en una
ContextVar. Los hilos del chat y del analista copian el contexto, asi que
tambien la ven.

Cada mensaje se escribe en el sitio donde se usa, en los dos idiomas:
`tr("Ese usuario no existe.", "That user doesn't exist.")`. Sin catalogo
aparte que mantener sincronizado; el espanol sigue siendo el idioma base.

Lo que se guarda en la base (p. ej. el error de un documento que fallo en el
worker) queda en el idioma en que se escribio: el worker no tiene peticion.
"""

from __future__ import annotations

from contextvars import ContextVar
from http.cookies import SimpleCookie
from typing import Literal

Lang = Literal["es", "en"]
COOKIE = "docuflow_lang"
DEFAULT: Lang = "es"

_lang: ContextVar[Lang] = ContextVar("ui_lang", default=DEFAULT)


def parse(value: str | None) -> Lang:
    return "en" if value == "en" else "es"


def current() -> Lang:
    return _lang.get()


def use(lang: Lang):
    """Fija el idioma para el contexto actual (pruebas, tareas). Devuelve el token."""
    return _lang.set(lang)


def tr(es: str, en: str) -> str:
    """El texto en el idioma de quien hace la peticion."""
    return en if _lang.get() == "en" else es


def _cookie_lang(headers: list[tuple[bytes, bytes]]) -> Lang:
    for name, value in headers:
        if name == b"cookie":
            jar = SimpleCookie()
            try:
                jar.load(value.decode("latin-1"))
            except Exception:  # cookie mal formada: idioma base
                return DEFAULT
            if COOKIE in jar:
                return parse(jar[COOKIE].value)
    return DEFAULT


class LanguageMiddleware:
    """ASGI puro y no BaseHTTPMiddleware: asi la ContextVar envuelve toda la
    respuesta, incluidas las que se transmiten por partes (chat, analista)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        token = _lang.set(_cookie_lang(scope.get("headers", [])))
        try:
            await self.app(scope, receive, send)
        finally:
            _lang.reset(token)
