#!/usr/bin/env python3
"""Llena vendor_canonical y category en las facturas que ya existian.

Las facturas nuevas los traen desde el worker; las anteriores a la migracion
0007 quedan en NULL hasta correr esto. Es idempotente: solo toca lo que esta
en NULL, asi que correrlo dos veces no cambia nada (ni cobra dos veces).

Proveedores: por dueno, del nombre mas frecuente al menos (vendors.py).

Categorias: primero palabras clave (gratis). Lo que no tenga pista va al
modelo en lotes de muchas facturas por llamada (proveedor + primeras
lineas), con el modelo de extraccion. Sin API key o con MOCK_LLM=true, solo
palabras clave y el resto queda en "otros".

Uso:
    python scripts/backfill_vendors_categories.py
    python scripts/backfill_vendors_categories.py --dry-run
    python scripts/backfill_vendors_categories.py --recompute-vendors
    docker compose exec api python scripts/backfill_vendors_categories.py
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import func, select  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.core.db import SessionLocal  # noqa: E402
from app.models import Document, Invoice  # noqa: E402
from app.services import categories  # noqa: E402
from app.services.vendors import canonicalize_owner  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("backfill")

BATCH_SIZE = 40


def backfill_vendors(db, *, recompute: bool, dry_run: bool) -> int:
    # La cuenta con mas facturas primero: suele tener los nombres mejor
    # escritos, y las demas toman esa escritura si la clave es identica.
    owners = db.scalars(
        select(Document.owner_id)
        .join(Invoice, Invoice.document_id == Document.id)
        .group_by(Document.owner_id)
        .order_by(func.count().desc())
    ).all()
    changed = 0
    for owner_id in owners:
        changed += canonicalize_owner(db, owner_id, only_missing=not recompute)
    if dry_run:
        db.rollback()
    else:
        db.commit()
    return changed


def backfill_categories(db, *, use_llm: bool, dry_run: bool) -> Counter:
    pending = db.scalars(select(Invoice).where(Invoice.category.is_(None))).all()
    sources: Counter = Counter()
    unknown: list[Invoice] = []
    for invoice in pending:
        vendor = invoice.vendor_canonical or invoice.vendor_name
        key = categories.guess(vendor, invoice.line_items)
        if key:
            invoice.category = key
            sources["palabras clave"] += 1
        else:
            unknown.append(invoice)

    if unknown and use_llm and not dry_run:
        for start in range(0, len(unknown), BATCH_SIZE):
            batch = unknown[start : start + BATCH_SIZE]
            items = [
                (
                    str(n),
                    invoice.vendor_canonical or invoice.vendor_name,
                    invoice.line_items,
                )
                for n, invoice in enumerate(batch, start=1)
            ]
            try:
                result = categories.classify_batch(db, items)
            except Exception:
                logger.exception("Fallo el lote %s; esas facturas quedan en 'otros'", start)
                result = {}
            for n, invoice in enumerate(batch, start=1):
                invoice.category = result.get(str(n), categories.DEFAULT_CATEGORY)
                sources["modelo"] += 1
    else:
        for invoice in unknown:
            invoice.category = categories.DEFAULT_CATEGORY
            sources["sin pista (otros)"] += 1

    if dry_run:
        db.rollback()
    else:
        db.commit()
    return sources


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dry-run", action="store_true", help="Calcula sin guardar.")
    parser.add_argument(
        "--recompute-vendors",
        action="store_true",
        help="Recalcula los canonicos de todas las facturas, no solo los vacios.",
    )
    parser.add_argument(
        "--no-llm", action="store_true", help="Solo palabras clave, sin llamar al modelo."
    )
    args = parser.parse_args()

    use_llm = not args.no_llm and not settings.mock_llm and bool(settings.anthropic_api_key)
    db = SessionLocal()
    try:
        changed = backfill_vendors(db, recompute=args.recompute_vendors, dry_run=args.dry_run)
        logger.info("Proveedores: %s facturas con nombre canonico nuevo", changed)
        sources = backfill_categories(db, use_llm=use_llm, dry_run=args.dry_run)
        logger.info(
            "Categorias: %s (modelo %s)",
            dict(sources) or "nada pendiente",
            "si" if use_llm else "no",
        )
        if args.dry_run:
            logger.info("--dry-run: no se guardo nada.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
