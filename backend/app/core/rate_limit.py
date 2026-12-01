"""Topes de uso con el contador en Postgres.

Ventana fija y no deslizante: es un UPSERT sobre la clave primaria, sin
guardar cada marca de tiempo. En el borde de la ventana es menos justa, y
para topes diarios eso no importa.
"""

from __future__ import annotations

import hashlib
import hmac
import random
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings

# Parametros ligados, nunca interpolacion: scope y key vienen de la peticion.
_HIT = text(
    """
    INSERT INTO rate_limit_buckets (scope, key, window_start, count)
    VALUES (:scope, :key, :window_start, 1)
    ON CONFLICT (scope, key, window_start)
    DO UPDATE SET count = rate_limit_buckets.count + 1
    RETURNING count
    """
)
_PEEK = text(
    "SELECT count FROM rate_limit_buckets "
    "WHERE scope = :scope AND key = :key AND window_start = :window_start"
)
# Cada ambito barre solo lo suyo: si no, una ventana de un minuto borraria
# los contadores diarios y el tope se reiniciaria al azar.
_SWEEP = text("DELETE FROM rate_limit_buckets WHERE scope = :scope AND window_start < :cutoff")
_SWEEP_PROBABILITY = 0.01

DAY = 24 * 3600


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    count: int
    limit: int
    retry_after_seconds: int

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.count)


def local_zone() -> tzinfo:
    return ZoneInfo(settings.timezone)


def now() -> datetime:
    """En funcion propia para poder fijar el reloj en los tests."""
    return datetime.now(UTC)


def window_start(at: datetime, window_seconds: int, zone: tzinfo | None = None) -> datetime:
    """Inicio de la ventana fija que contiene a `at`.

    Con zona, la ventana se alinea al reloj local: un tope diario alineado a
    UTC se reiniciaria a las seis de la tarde en El Salvador.
    """
    if zone is None:
        epoch = int(at.timestamp())
        return datetime.fromtimestamp(epoch - (epoch % window_seconds), tz=UTC)
    offset = at.astimezone(zone).utcoffset() or timedelta(0)
    local = int((at + offset).timestamp())
    return datetime.fromtimestamp(local - (local % window_seconds), tz=UTC) - offset


def _result(count: int, limit: int, start: datetime, window_seconds: int, at: datetime):
    remaining = int((start + timedelta(seconds=window_seconds) - at).total_seconds())
    return RateLimitResult(
        allowed=count <= limit,
        count=count,
        limit=limit,
        retry_after_seconds=max(1, remaining),
    )


def hit(
    db: Session,
    *,
    scope: str,
    key: str,
    limit: int,
    window_seconds: int,
    zone: tzinfo | None = None,
    at: datetime | None = None,
) -> RateLimitResult:
    """Cuenta un uso y dice si pasa.

    Cuenta incluso cuando ya se paso: quien insiste ve la puerta cerrada toda
    la ventana en vez de colar una por ciclo. No hace commit; lo decide quien
    llama.
    """
    at = at or now()
    start = window_start(at, window_seconds, zone)
    count = db.execute(_HIT, {"scope": scope, "key": key, "window_start": start}).scalar_one()
    if random.random() < _SWEEP_PROBABILITY:
        db.execute(
            _SWEEP, {"scope": scope, "cutoff": start - timedelta(seconds=window_seconds)}
        )
    return _result(count, limit, start, window_seconds, at)


def peek(
    db: Session,
    *,
    scope: str,
    key: str,
    limit: int,
    window_seconds: int,
    zone: tzinfo | None = None,
    at: datetime | None = None,
) -> RateLimitResult:
    """Cuanto se lleva usado sin contar un uso nuevo. Para mostrar el cupo."""
    at = at or now()
    start = window_start(at, window_seconds, zone)
    count = (
        db.execute(
            _PEEK, {"scope": scope, "key": key, "window_start": start}
        ).scalar_one_or_none()
        or 0
    )
    result = _result(count, limit, start, window_seconds, at)
    return RateLimitResult(
        allowed=count < limit,
        count=count,
        limit=limit,
        retry_after_seconds=result.retry_after_seconds,
    )


def opaque_key(raw: str) -> str:
    """HMAC del identificador: sirve para comparar, no para reconstruir.

    Una IP o un correo son datos personales; el limitador solo necesita saber
    si dos usos vienen del mismo lado.
    """
    secret = settings.session_secret or settings.database_url
    return hmac.new(secret.encode(), raw.encode(), hashlib.sha256).hexdigest()
