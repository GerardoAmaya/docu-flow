"""Borrar documentos y liberar disco. Solo lo usa administracion.

Se va todo lo que el documento ocupa: el archivo original, las imagenes de
pagina, los fragmentos indexados, la factura y sus campos. Lo que se queda es
el registro de costo (llm_calls.document_id pasa a NULL): el gasto ya ocurrio
y borrarlo haria mentir al panel de consumo.

El original se guarda por hash y lo pueden compartir dos cuentas que subieron
el mismo archivo; solo se borra si ningun otro documento lo usa.
"""

from __future__ import annotations

import logging
import shutil
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.i18n import tr
from app.models import Document, DocumentStatus

log = logging.getLogger("docuflow.cleanup")

IN_PROGRESS = {
    DocumentStatus.pending,
    DocumentStatus.ocr_running,
    DocumentStatus.extracting,
    DocumentStatus.embedding,
}
# Pasado esto, un documento "en proceso" esta atascado y se puede borrar.
STUCK_AFTER = timedelta(minutes=30)


@dataclass
class Freed:
    documents: int = 0
    bytes: int = 0


def _dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


def busy(document: Document) -> bool:
    """Lo esta leyendo el worker. Borrarlo a mitad deja imagenes huerfanas."""
    if document.status not in IN_PROGRESS:
        return False
    uploaded = document.uploaded_at
    if uploaded.tzinfo is None:
        uploaded = uploaded.replace(tzinfo=UTC)
    return datetime.now(UTC) - uploaded < STUCK_AFTER


def delete_document(db: Session, document: Document) -> int:
    """Borra el documento y sus archivos. Devuelve los bytes liberados.

    Primero la base y despues el disco: si el commit falla, los archivos
    siguen ahi y nada apunta a la nada.
    """
    source = Path(document.storage_path)
    pages_dir = Path(settings.page_image_dir) / str(document.id)
    freed = _dir_size(pages_dir)

    db.delete(document)
    db.flush()
    shared = db.scalar(
        select(func.count()).where(Document.storage_path == document.storage_path)
    )
    db.commit()

    shutil.rmtree(pages_dir, ignore_errors=True)
    if not shared and source.exists():
        freed += source.stat().st_size
        source.unlink(missing_ok=True)
    log.info("documento %s borrado (%d bytes)", document.id, freed)
    return freed


def delete_checked(db: Session, document: Document) -> int:
    if busy(document):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            tr(
                "Ese documento se está leyendo ahora. Espera a que termine para borrarlo.",
                "That document is being read right now. "
                "Wait for it to finish before deleting it.",
            ),
        )
    return delete_document(db, document)


def disk_usage() -> dict:
    """Disco del volumen de datos y cuanto ocupa DocuFlow en el."""
    base = Path(settings.storage_dir)
    target = base if base.exists() else Path("/")
    total, used, free = shutil.disk_usage(target)
    return {
        "total_bytes": total,
        "used_bytes": used,
        "free_bytes": free,
        "uploads_bytes": _dir_size(base),
        "pages_bytes": _dir_size(Path(settings.page_image_dir)),
    }
