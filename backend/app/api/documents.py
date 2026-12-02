"""Document upload and listing endpoints."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy import text as sql_text
from sqlalchemy.orm import Session

from app.core import quotas
from app.core.auth import CurrentUser, require
from app.core.db import get_db
from app.core.i18n import tr
from app.core.permissions import Permission, Role
from app.core.scope import scope_for, visible_document
from app.models import Document, DocumentStatus, Invoice, User
from app.schemas import DocumentList, DocumentSummary, UploadResponse
from app.services import dte
from app.services.storage import (
    JSON_MIME,
    FileTooLarge,
    StoredFile,
    UnsupportedFileType,
    count_pages,
    store_upload,
)

router = APIRouter(prefix="/documents", tags=["documents"])


def _discard(db: Session, stored: StoredFile) -> None:
    """Borra un archivo rechazado, si ningun documento lo usa.

    Los archivos se guardan por hash: el mismo PDF de otra persona vive en la
    misma ruta y no se toca.
    """
    in_use = db.scalar(
        select(func.count()).where(Document.storage_path == stored.storage_path)
    )
    if not in_use:
        Path(stored.storage_path).unlink(missing_ok=True)


# Donde sea que este el documento (raiz o envoltorio), su codigo.
_CODE_PATH = "$.**.identificacion.codigoGeneracion ? (@ == $c)"


def _same_dte(db: Session, user: User, code: str) -> Document | None:
    """Un documento de esta persona con el mismo codigoGeneracion, si existe.

    Primero entre las facturas ya leidas (el codigo puede estar en la raiz del
    JSON o dentro de un envoltorio, por eso la busqueda recursiva); despues
    entre sus JSON que el worker todavia no proceso, leyendo el archivo.
    Sin indice a proposito: se filtra por dueno y un DTE pesa unos KB.
    """
    found = db.scalar(
        select(Document)
        .join(Invoice, Invoice.document_id == Document.id)
        .where(
            Document.owner_id == user.id,
            Invoice.source_payload.isnot(None),
            # El esquema exige el codigo en mayusculas; lo comparamos asi.
            func.jsonb_path_exists(
                Invoice.source_payload,
                sql_text("CAST(:dte_path AS jsonpath)").bindparams(dte_path=_CODE_PATH),
                func.jsonb_build_object("c", code),
            ),
        )
        .limit(1)
    )
    if found is not None:
        return found
    waiting = db.scalars(
        select(Document)
        .outerjoin(Invoice, Invoice.document_id == Document.id)
        .where(
            Document.owner_id == user.id,
            Document.mime_type == JSON_MIME,
            Invoice.id.is_(None),
        )
    )
    for document in waiting:
        try:
            if dte.parse_file(document.storage_path).codigo_generacion == code:
                return document
        except (dte.NotADte, OSError):
            continue
    return None


@router.post("", response_model=UploadResponse, status_code=status.HTTP_201_CREATED)
def upload_document(
    file: UploadFile = File(...),
    user: User = Depends(require(Permission.upload)),
    db: Session = Depends(get_db),
) -> UploadResponse:
    """Recibe un archivo, lo deduplica por hash y encola su procesamiento.

    Subir el mismo archivo dos veces devuelve el documento original con
    `duplicate: true` en vez de un error. Asi el cliente puede reintentar
    una subida fallida sin miedo a crear registros repetidos.

    Los cupos se miden despues de guardar el archivo (hace falta abrirlo para
    contar paginas) y, si no pasa, se borra.
    """
    # Bloquea la fila de quien sube: veinte subidas en paralelo veian todas
    # "me quedan 2" y entraban las veinte.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())

    try:
        stored = store_upload(file.file, max_mb=quotas.upload_mb_limit(user))
    except UnsupportedFileType as exc:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, str(exc)) from exc
    except FileTooLarge as exc:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, str(exc)) from exc

    parsed = None
    if stored.mime_type == JSON_MIME:
        # Se lee aqui, no en el worker: un JSON cualquiera se rechaza de una vez
        # con un mensaje claro en vez de quedar como documento fallido.
        try:
            parsed = dte.parse_file(stored.storage_path)
        except dte.NotADte as exc:
            _discard(db, stored)
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc
        if parsed.tipo_dte in dte.REJECTED_TYPES:
            _discard(db, stored)
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, dte.rejected_reason(parsed.tipo_dte)
            )

    existing = db.scalar(
        select(Document).where(
            Document.owner_id == user.id, Document.content_hash == stored.content_hash
        )
    )
    if existing is None and parsed is not None and parsed.codigo_generacion:
        # El mismo DTE en otro archivo (JSON pelado, envuelto o el JWS): mismo
        # trato que un archivo repetido.
        existing = _same_dte(db, user, parsed.codigo_generacion)
        if existing is not None:
            _discard(db, stored)
    if existing is not None:
        return UploadResponse(
            document=DocumentSummary.model_validate(existing), duplicate=True
        )

    limit = quotas.document_limit(user)
    if limit is not None and quotas.documents_used(db, user) >= limit:
        _discard(db, stored)
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            tr(
                f"Llegaste al límite de {limit} documentos de tu cuenta.",
                f"You reached your account's limit of {limit} documents.",
            ),
        )

    try:
        pages = count_pages(stored.storage_path, stored.mime_type)
    except UnsupportedFileType as exc:
        _discard(db, stored)
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, str(exc)) from exc
    except FileTooLarge as exc:
        _discard(db, stored)
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, str(exc)) from exc
    max_pages = quotas.page_limit(user)
    if max_pages is not None and pages > max_pages:
        _discard(db, stored)
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            tr(
                f"El archivo tiene {pages} páginas; el máximo por archivo es {max_pages}.",
                f"The file has {pages} pages; the maximum per file is {max_pages}.",
            ),
        )

    document = Document(
        filename=file.filename or f"upload{stored.content_hash[:8]}",
        mime_type=stored.mime_type,
        size_bytes=stored.size_bytes,
        content_hash=stored.content_hash,
        storage_path=stored.storage_path,
        status=DocumentStatus.pending,
        owner_id=user.id,
        # Lo que sube un admin es la vitrina del demo; lo de un revisor, nunca.
        showcase=user.role == Role.admin.value,
    )
    db.add(document)
    db.commit()
    db.refresh(document)

    # El encolado va DESPUES del commit a proposito. Si encolamos antes, el
    # worker puede levantar la tarea y no encontrar la fila todavia.
    from app.workers.tasks import process_document

    process_document.delay(str(document.id))

    return UploadResponse(document=DocumentSummary.model_validate(document), duplicate=False)


@router.get("", response_model=DocumentList)
def list_documents(
    user: CurrentUser,
    status_filter: DocumentStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> DocumentList:
    """Lista documentos, del mas reciente al mas antiguo."""
    conditions = [scope_for(user).condition()]
    if status_filter is not None:
        conditions.append(Document.status == status_filter)

    total = db.scalar(select(func.count()).select_from(Document).where(*conditions)) or 0

    rows = db.execute(
        select(Document, User.email, Invoice.category, _vendor_column())
        .outerjoin(User, User.id == Document.owner_id)
        .outerjoin(Invoice, Invoice.document_id == Document.id)
        .where(*conditions)
        .order_by(Document.uploaded_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()

    is_admin = user.role == Role.admin.value
    items = []
    for document, owner_email, category, vendor in rows:
        item = DocumentSummary.model_validate(document)
        item.category, item.vendor = category, vendor
        if is_admin and document.owner_id != user.id:
            item.owner_email = owner_email
        items.append(item)

    return DocumentList(items=items, total=total, limit=limit, offset=offset)


@router.get("/{document_id}", response_model=DocumentSummary)
def get_document(
    document_id: uuid.UUID, user: CurrentUser, db: Session = Depends(get_db)
) -> DocumentSummary:
    document = visible_document(db, user, document_id)
    item = DocumentSummary.model_validate(document)
    row = db.execute(
        select(Invoice.category, _vendor_column()).where(Invoice.document_id == document.id)
    ).first()
    if row is not None:
        item.category, item.vendor = row
    return item


def _vendor_column():
    """El proveedor que se muestra: el canonico o, si aun no hay, el leido."""
    return func.coalesce(Invoice.vendor_canonical, Invoice.vendor_name).label("vendor")


@router.delete("/{document_id}")
def delete_one(
    document_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require(Permission.delete_own_documents)),
) -> dict:
    """Borra un documento y libera su espacio.

    Un admin borra el de cualquiera; un revisor, solo lo que el subio. Lo de
    otra persona responde 404, igual que si no existiera.
    """
    from app.core.permissions import can
    from app.services.cleanup import delete_checked

    document = visible_document(db, user, document_id)
    if not can(user.role, Permission.delete_documents) and document.owner_id != user.id:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            tr("No se encontró el documento.", "Document not found."),
        )
    return {"deleted": 1, "freed_bytes": delete_checked(db, document)}


@router.post("/{document_id}/reprocess", response_model=DocumentSummary)
def reprocess_document(
    document_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require(Permission.reprocess)),
) -> DocumentSummary:
    """Reencola un documento. Util cuando mejoras el prompt de extraccion
    y queres volver a correr el pipeline sin resubir el archivo."""
    document = visible_document(db, user, document_id)

    document.status = DocumentStatus.pending
    document.error_message = None
    db.commit()
    db.refresh(document)

    from app.workers.tasks import process_document

    process_document.delay(str(document.id))
    return DocumentSummary.model_validate(document)
