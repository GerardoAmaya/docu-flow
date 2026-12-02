import logging
import secrets
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from starlette.middleware.sessions import SessionMiddleware

from app.api import (
    analyst,
    auth,
    chat,
    dashboard,
    documents,
    export,
    invoices,
    pages,
    search,
    users,
)
from app.core.auth import ensure_demo_user, require, seed_admins
from app.core.config import settings
from app.core.db import SessionLocal, engine
from app.core.i18n import LanguageMiddleware
from app.core.permissions import Permission

log = logging.getLogger("docuflow")


def _session_secret() -> str:
    """Secreto de la cookie. En produccion, sin el no se arranca.

    Uno aleatorio en produccion cerraria todas las sesiones en cada despliegue
    y, con varias replicas, cada una rechazaria las cookies de las otras.
    """
    if settings.session_secret:
        return settings.session_secret
    if settings.is_production:
        raise RuntimeError("SESSION_SECRET es obligatorio en produccion.")
    log.warning("SESSION_SECRET no definido: se usa uno temporal (solo desarrollo).")
    return secrets.token_urlsafe(32)


@asynccontextmanager
async def lifespan(app: FastAPI):
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    with SessionLocal() as db:
        seed_admins(db)
        ensure_demo_user(db)
    yield


app = FastAPI(
    title=settings.app_name,
    description="Extraccion estructurada y busqueda semantica sobre documentos escaneados.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["*"],
)
# Cookie HttpOnly firmada. same_site=lax basta: el front llega a la API por
# el proxy de Vercel, asi que para el navegador es el mismo sitio.
app.add_middleware(
    SessionMiddleware,
    secret_key=_session_secret(),
    session_cookie="docuflow_session",
    max_age=settings.session_max_age_seconds,
    same_site="lax",
    https_only=settings.is_production,
)
# Idioma de los mensajes del servidor, desde la cookie del frontend.
app.add_middleware(LanguageMiddleware)


# /health y /auth/* quedan publicos. Leer exige `view`; las acciones que
# escriben o gastan piden ademas su propio permiso en cada endpoint.
can_view = [Depends(require(Permission.view))]
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(documents.router, dependencies=can_view)
app.include_router(pages.router, dependencies=can_view)
app.include_router(invoices.router, dependencies=can_view)
app.include_router(search.router, dependencies=can_view)
app.include_router(dashboard.router, dependencies=can_view)
app.include_router(export.router, dependencies=can_view)
app.include_router(chat.router)
app.include_router(analyst.router)


@app.get("/health", tags=["infra"])
def health() -> dict:
    """Verifica que la API alcance Postgres y que pgvector este instalado."""
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
        has_vector = conn.execute(
            text("SELECT COUNT(*) FROM pg_extension WHERE extname = 'vector'")
        ).scalar_one()
    return {
        "status": "ok",
        "database": "connected",
        "pgvector": bool(has_vector),
        "google_auth": bool(settings.google_client_id and settings.google_client_secret),
        "demo_enabled": settings.demo_enabled,
        "mock_llm": settings.mock_llm,
        "embedding_provider": settings.embedding_provider,
        "embedding_dim": settings.embedding_dim,
    }
