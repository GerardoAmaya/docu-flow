"""File storage with content-addressed paths and streaming hash computation."""

from __future__ import annotations

import hashlib
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from app.core.config import settings
from app.core.i18n import tr

# Firmas binarias de los formatos aceptados. No confiamos en el content-type
# que manda el cliente: un .exe renombrado a .pdf llega con content-type de PDF.
MAGIC_SIGNATURES: dict[bytes, str] = {
    b"%PDF": "application/pdf",
    b"\xff\xd8\xff": "image/jpeg",
    b"\x89PNG\r\n\x1a\n": "image/png",
    b"II*\x00": "image/tiff",
    b"MM\x00*": "image/tiff",
}

EXTENSION_BY_MIME: dict[str, str] = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/tiff": ".tiff",
    "application/json": ".json",
}

JSON_MIME = "application/json"
# Un DTE pesa unos KB. Con un tope chico, un JSON enorme no llega a parsearse.
MAX_JSON_MB = 1

CHUNK_SIZE = 1024 * 1024  # 1 MiB


class UnsupportedFileType(Exception):
    pass


class FileTooLarge(Exception):
    pass


@dataclass(frozen=True)
class StoredFile:
    content_hash: str
    storage_path: str
    size_bytes: int
    mime_type: str


def detect_mime_type(header: bytes) -> str:
    """Determina el tipo real leyendo los primeros bytes del archivo."""
    for signature, mime in MAGIC_SIGNATURES.items():
        if header.startswith(signature):
            return mime
    # El JSON de una factura electronica no tiene firma binaria: basta con que
    # empiece como un objeto, o como un JWS ("eyJ" es '{"' en base64). Si
    # adentro no hay un DTE, la subida lo rechaza al leerlo (app/services/dte.py).
    text = header.lstrip(b"\xef\xbb\xbf \t\r\n")
    if text.startswith((b"{", b"eyJ", b'"eyJ')) or (header.strip() == b"" and header):
        return JSON_MIME
    raise UnsupportedFileType(
        tr(
            "Tipo de archivo no admitido. Se aceptan PDF, JPEG, PNG, TIFF y el JSON de la "
            "factura electrónica.",
            "File type not supported. PDF, JPEG, PNG, TIFF and the electronic invoice "
            "JSON are accepted.",
        )
    )


def _shard_path(content_hash: str, extension: str) -> Path:
    """Reparte los archivos en subcarpetas por prefijo del hash.

    Sin esto, cien mil facturas terminan en un solo directorio y el
    filesystem se arrastra al listarlo.
    """
    base = Path(settings.storage_dir)
    return base / content_hash[:2] / content_hash[2:4] / f"{content_hash}{extension}"


def store_upload(stream: BinaryIO, max_mb: int | None = None) -> StoredFile:
    """Guarda el stream a disco calculando sha256 en el mismo paso.

    Escribimos primero a un temporal porque el nombre final depende del hash,
    que solo conocemos cuando terminamos de leer. Nunca cargamos el archivo
    completo en memoria: un PDF escaneado de 200 paginas pesa cientos de MB.
    """
    header = stream.read(16)
    if not header:
        raise UnsupportedFileType(tr("El archivo está vacío.", "The file is empty."))
    mime_type = detect_mime_type(header)

    max_mb = max_mb or settings.max_upload_mb
    if mime_type == JSON_MIME:
        max_mb = min(max_mb, MAX_JSON_MB)
    max_bytes = max_mb * 1024 * 1024
    hasher = hashlib.sha256()
    hasher.update(header)
    size = len(header)

    tmp_dir = Path(settings.storage_dir) / "_tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = tmp_dir / f"upload-{id(stream)}.part"

    try:
        with tmp_path.open("wb") as out:
            out.write(header)
            while chunk := stream.read(CHUNK_SIZE):
                size += len(chunk)
                if size > max_bytes:
                    if mime_type == JSON_MIME:
                        raise FileTooLarge(
                            tr(
                                f"El JSON pesa más de {max_mb} MB; una factura electrónica "
                                "pesa unos pocos KB.",
                                f"The JSON is over {max_mb} MB; an electronic invoice is "
                                "a few KB.",
                            )
                        )
                    raise FileTooLarge(
                        tr(
                            f"El archivo pesa más de {max_mb} MB, el máximo por archivo.",
                            f"The file is over {max_mb} MB, the maximum per file.",
                        )
                    )
                hasher.update(chunk)
                out.write(chunk)

        content_hash = hasher.hexdigest()
        final_path = _shard_path(content_hash, EXTENSION_BY_MIME[mime_type])
        final_path.parent.mkdir(parents=True, exist_ok=True)

        # Si ya existe, el contenido es identico por definicion del hash:
        # descartamos el temporal en vez de reescribir.
        if final_path.exists():
            tmp_path.unlink(missing_ok=True)
        else:
            shutil.move(str(tmp_path), str(final_path))

        return StoredFile(
            content_hash=content_hash,
            storage_path=str(final_path),
            size_bytes=size,
            mime_type=mime_type,
        )
    finally:
        tmp_path.unlink(missing_ok=True)


def count_pages(path: str, mime_type: str) -> int:
    """Paginas que el pipeline va a procesar: las de un PDF, 1 si es imagen, 0 si es JSON.

    Lo mismo que hace ocr.rasterize, contado antes de encolar para poder
    rechazar un PDF enorme sin gastar un solo token.
    """
    if mime_type == JSON_MIME:
        # Un DTE no tiene paginas: no se rasteriza ni pasa por OCR. Con 0 el
        # tope de paginas nunca lo frena y el panel no cuenta paginas leidas.
        return 0
    if mime_type != "application/pdf":
        _check_image_size(path)
        return 1
    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as exc:
        raise UnsupportedFileType(
            tr(
                "El PDF no se pudo abrir (¿está dañado?).",
                "The PDF could not be opened (damaged?).",
            )
        ) from exc
    try:
        return len(pdf)
    finally:
        pdf.close()


def _check_image_size(path: str) -> None:
    """Rechaza imagenes con demasiados pixeles sin decodificarlas.

    Image.open solo lee la cabecera: es gratis aunque la imagen sea enorme.
    Un PNG de 20 MB puede ser 20000 x 20000 pixeles, 1.2 GB al abrirlo.
    """
    from PIL import Image

    try:
        with Image.open(path) as image:
            width, height = image.size
    except (OSError, Image.DecompressionBombError) as exc:
        raise UnsupportedFileType(
            tr("La imagen no se pudo abrir.", "The image could not be opened.")
        ) from exc
    megapixels = width * height / 1_000_000
    if megapixels > settings.max_image_megapixels:
        raise FileTooLarge(
            tr(
                f"La imagen tiene {megapixels:.0f} megapíxeles; el máximo es "
                f"{settings.max_image_megapixels}. Redúcela o tómala con menos resolución.",
                f"The image has {megapixels:.0f} megapixels; the maximum is "
                f"{settings.max_image_megapixels}. "
                "Shrink it or take it at a lower resolution.",
            )
        )
