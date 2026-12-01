"""Shared fixtures. Requiere un Postgres con pgvector alcanzable."""

from __future__ import annotations

import os

import pytest
from sqlalchemy import create_engine, text

DEFAULT_TEST_URL = "postgresql+psycopg://docuflow:docuflow@localhost:5433/docuflow_test"


def database_url() -> str:
    """URL de la base descartable donde corren los tests.

    Estos tests hacen DROP SCHEMA y downgrade a base. Si apuntan por error a
    la base de desarrollo, se la llevan puesta. Por eso exigimos que el nombre
    contenga "test": es barato y evita un accidente caro.
    """
    url = os.environ.get("TEST_DATABASE_URL", DEFAULT_TEST_URL)
    database = url.rsplit("/", 1)[-1].split("?")[0]
    if "test" not in database.lower():
        raise RuntimeError(
            f"TEST_DATABASE_URL apunta a la base {database!r}, que no parece de "
            "prueba. Estos tests borran el esquema completo. Usa una base "
            "descartable cuyo nombre contenga 'test'."
        )
    return url


@pytest.fixture(scope="session")
def engine():
    # Sin sentencias preparadas: cada prueba borra y recrea el esquema, y una
    # sentencia preparada en una conexion del pool guarda el OID del ENUM
    # viejo ("cache lookup failed for type"). psycopg prepara una consulta
    # despues de repetirla cinco veces en la misma conexion.
    engine = create_engine(
        database_url(), pool_pre_ping=True, connect_args={"prepare_threshold": None}
    )
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    yield engine
    engine.dispose()


@pytest.fixture
def clean_database(engine):
    """Deja la base sin tablas ni tipos antes de cada prueba de migracion."""
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        connection.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
    return engine
