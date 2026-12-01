"""Un proveedor, un nombre: variantes de escritura unidas bajo un canonico.

El OCR y quien escribe la factura no se ponen de acuerdo: "Ferretería El
Constructor" en una y "Ferreteria El Constructor, S.A. de C.V." en otra. Por
texto exacto son dos proveedores y el reporte miente.

Cada factura guarda el nombre leido (`vendor_name`, intacto) y el canonico
(`vendor_canonical`). Agrupar siempre por COALESCE(vendor_canonical,
vendor_name), asi lo que todavia no tiene canonico sigue contando.

Como se decide:

1. Clave normalizada: minusculas, sin acentos, sin puntuacion ni espacios
   sobrantes y sin sufijo legal ("S.A. de C.V.", "S.A.", "S. de R.L."...).
2. Se compara esa clave con la de los canonicos que ya existen **del mismo
   dueno** usando similarity() de pg_trgm. Gana el mas parecido si llega al
   umbral (0.6). Si ninguno llega, la factura abre un grupo nuevo.
3. El nombre a mostrar es una de las variantes del grupo sin el sufijo legal:
   la que trae acentos (el OCR los pierde, casi nunca los inventa), luego la
   mas frecuente, luego la que tiene mas palabras con mayuscula inicial y por
   ultimo la mas larga (el OCR trunca, no agrega). Si una factura nueva trae
   una variante mejor, el grupo entero se renombra.

Umbral 0.6, medido con pares reales: une "ferreteria el constructor" con
"ferretena el constructor" (0.76) y "clinica dental sonrisas" con "sonrisa"
(0.88), y deja separados "super selectos" y "super repuestos" (0.36) o
"farmacia san nicolas" y "farmacia san vicente" (0.45).

Limitacion: es voraz, como /invoices/vendors. El orden de llegada puede
decidir a que grupo cae un nombre que se parece a dos.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from collections import Counter

from sqlalchemy import bindparam, func, select, update
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Session
from sqlalchemy.types import String

from app.models import Document, Invoice

SIMILARITY_THRESHOLD = 0.6

# Sufijo legal al final del nombre original, con o sin puntos y espacios.
# "do" por "de" es un error de OCR visto en facturas reales.
_LEGAL_TAIL = re.compile(
    r"""[\s,.;:\-]*\b(?:
        S\.?\s*A\.?\s*(?:S\.?\s*)?              # S.A. / S.A.S.
        | S\.?\s*(?:en\s+)?C\.?                 # S. en C.
        | S\.?\s*de\s*R\.?\s*L\.?               # S. de R.L.
        | Ltda\.? | Inc\.? | Corp\.? | LLC\.? | Ltd\.?
      )(?:\s*,?\s*d[eo]\s*C\.?\s*V\.?)?         # de C.V.
      [\s,.;:\-]*$""",
    re.IGNORECASE | re.VERBOSE,
)
# Lo mismo sobre la clave ya normalizada (sin puntuacion), por si el
# original traia una forma rara que la expresion de arriba no reconocio.
_LEGAL_TAIL_KEY = re.compile(
    r"\s(?:s\s?a(?:\s?s)?|s\s?(?:en\s)?c|s\s?de\s?r\s?l|ltda|inc|corp|llc|ltd)"
    r"(?:\s+d[eo]\s+c\s?v)?$"
)


def display_name(name: str | None) -> str | None:
    """El nombre original sin sufijo legal ni espacios de mas."""
    if not name:
        return None
    cleaned = " ".join(name.split())
    while True:
        shorter = _LEGAL_TAIL.sub("", cleaned).strip(" ,.;:-")
        # Nunca dejar el nombre vacio: "S.A." solo se queda como esta.
        if shorter == cleaned or not shorter:
            break
        cleaned = shorter
    return cleaned or None


def vendor_key(name: str | None) -> str:
    """Clave para comparar: sin acentos, minusculas, sin puntuacion ni sufijo."""
    shown = display_name(name) or ""
    stripped = unicodedata.normalize("NFKD", shown)
    stripped = "".join(c for c in stripped if not unicodedata.combining(c)).casefold()
    key = " ".join(re.sub(r"[^a-z0-9]+", " ", stripped).split())
    while True:
        shorter = _LEGAL_TAIL_KEY.sub("", key).strip()
        if shorter == key or not shorter:
            return key
        key = shorter


def _quality(name: str, count: int) -> tuple:
    accents = sum(1 for c in name if unicodedata.normalize("NFKD", c) != c)
    capitals = sum(1 for word in name.split() if word[:1].isupper())
    return (accents > 0, count, capitals, len(name), name)


def best_display(counts: Counter[str]) -> str | None:
    """La mejor variante de un grupo. `counts`: nombre original -> facturas."""
    shown: Counter[str] = Counter()
    for original, n in counts.items():
        if (d := display_name(original)) is not None:
            shown[d] += n
    if not shown:
        return None
    return max(shown, key=lambda d: _quality(d, shown[d]))


def _owner_invoices(owner_id: uuid.UUID | None):
    owner = Document.owner_id.is_(None) if owner_id is None else Document.owner_id == owner_id
    return (
        select(Invoice.document_id)
        .join(Document, Document.id == Invoice.document_id)
        .where(owner)
    )


def closest_canonical(db: Session, key: str, candidates: list[str]) -> str | None:
    """El canonico mas parecido a `key` entre `candidates`, si llega al umbral."""
    if not key or not candidates:
        return None
    keys = [vendor_key(c) for c in candidates]
    statement = sql_text("""
        SELECT c.name, similarity(:key, c.k) AS score
        FROM unnest(:names, :keys) AS c(name, k)
        WHERE c.k <> ''
        ORDER BY score DESC, c.name
        LIMIT 1
    """).bindparams(
        bindparam("names", type_=ARRAY(String)), bindparam("keys", type_=ARRAY(String))
    )
    row = db.execute(statement, {"key": key, "names": candidates, "keys": keys}).first()
    if row is None or row.score < SIMILARITY_THRESHOLD:
        return None
    return row.name


def _same_spelling_elsewhere(db: Session, key: str, shown: str) -> str:
    """Grupo nuevo: si otra cuenta ya tiene un canonico con la MISMA clave
    (solo cambian acentos, mayusculas o el sufijo legal) y esta mejor
    escrito, se usa ese. Asi la vista de admin, que suma todas las cuentas,
    no parte "Ferretería El Constructor" en dos por una tilde.

    Solo igualdad exacta de clave: no se agrupa nada entre cuentas por
    parecido, ni se toca nunca una fila de otra persona.
    """
    if not key:
        return shown
    # Prefiltro barato por largo; la comparacion real es la clave.
    names = db.scalars(
        select(Invoice.vendor_canonical)
        .where(
            Invoice.vendor_canonical.isnot(None),
            func.length(Invoice.vendor_canonical) <= len(shown) + 4,
            func.length(Invoice.vendor_canonical) >= len(shown) - 4,
        )
        .distinct()
    ).all()
    same = [n for n in names if vendor_key(n) == key]
    if not same:
        return shown
    return max([*same, shown], key=lambda n: _quality(n, 0))


def assign_canonical(
    db: Session,
    owner_id: uuid.UUID | None,
    vendor_name: str | None,
    *,
    candidates: list[str] | None = None,
    weight: int = 1,
) -> str | None:
    """Canonico para un nombre leido, dentro de las facturas de un dueno.

    Si el nombre cae en un grupo existente y trae una variante mejor, renombra
    el grupo entero (en la sesion; quien llama hace commit). `candidates`
    evita releer los canonicos del dueno cuando se asignan muchos seguidos;
    `weight` es cuantas facturas traen este nombre (pesa al elegir variante).
    """
    shown = display_name(vendor_name)
    if shown is None:
        return None
    key = vendor_key(vendor_name)

    owned = _owner_invoices(owner_id)
    if candidates is None:
        candidates = list(
            db.scalars(
                select(Invoice.vendor_canonical)
                .where(Invoice.document_id.in_(owned), Invoice.vendor_canonical.isnot(None))
                .distinct()
            )
        )
    match = closest_canonical(db, key, candidates)
    if match is None:
        return _same_spelling_elsewhere(db, key, shown)

    # Variantes del grupo con su frecuencia, mas la que llega ahora.
    rows = db.execute(
        select(Invoice.vendor_name, Invoice.vendor_canonical).where(
            Invoice.document_id.in_(owned), Invoice.vendor_canonical == match
        )
    ).all()
    counts: Counter[str] = Counter(r.vendor_name or r.vendor_canonical for r in rows)
    counts[match] += 0
    counts[vendor_name] += weight
    best = best_display(counts) or match
    if best != match:
        db.execute(
            update(Invoice)
            .where(Invoice.document_id.in_(owned), Invoice.vendor_canonical == match)
            .values(vendor_canonical=best)
            .execution_options(synchronize_session=False)
        )
        if candidates is not None and match in candidates:
            candidates[candidates.index(match)] = best
    return best


def canonicalize_owner(db: Session, owner_id: uuid.UUID | None, *, only_missing: bool) -> int:
    """Asigna canonicos a las facturas de un dueno. Devuelve cuantas cambio.

    Procesa los nombres del mas frecuente al menos: el mas comun funda el
    grupo y las variantes raras se le pegan, no al reves.
    """
    owned = _owner_invoices(owner_id)
    conditions = [Invoice.document_id.in_(owned), Invoice.vendor_name.isnot(None)]
    if only_missing:
        conditions.append(Invoice.vendor_canonical.is_(None))
    else:
        db.execute(
            update(Invoice)
            .where(Invoice.document_id.in_(owned))
            .values(vendor_canonical=None)
            .execution_options(synchronize_session=False)
        )
    names = dict(
        db.execute(
            select(Invoice.vendor_name, func.count())
            .where(*conditions)
            .group_by(Invoice.vendor_name)
        ).all()
    )
    candidates = list(
        db.scalars(
            select(Invoice.vendor_canonical)
            .where(Invoice.document_id.in_(owned), Invoice.vendor_canonical.isnot(None))
            .distinct()
        )
    )
    changed = 0
    for name, n in sorted(names.items(), key=lambda kv: (-kv[1], kv[0])):
        canonical = assign_canonical(db, owner_id, name, candidates=candidates, weight=n)
        if canonical is None:
            continue
        result = db.execute(
            update(Invoice)
            .where(
                Invoice.document_id.in_(owned),
                Invoice.vendor_name == name,
                Invoice.vendor_canonical.is_(None),
            )
            .values(vendor_canonical=canonical)
            .execution_options(synchronize_session=False)
        )
        changed += result.rowcount or 0
        if canonical not in candidates:
            candidates.append(canonical)
    return changed
