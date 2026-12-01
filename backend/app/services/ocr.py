"""OCR pipeline: rasterize pages, preprocess, and run Tesseract with word-level
bounding boxes and confidence scores."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
import pypdfium2 as pdfium
import pytesseract
from PIL import Image, ImageOps

from app.core.config import settings

# Pillow corta las imagenes absurdas (bombas de descompresion) a partir del
# doble de este valor. La subida ya rechaza lo que pase de este tope.
Image.MAX_IMAGE_PIXELS = settings.max_image_megapixels * 1_000_000

logger = logging.getLogger(__name__)

# Tesseract devuelve -1 en palabras que no pudo puntuar (separadores de bloque).
NO_CONFIDENCE = -1


@dataclass
class OcrWord:
    text: str
    confidence: float  # 0-100, como lo reporta Tesseract
    # Coordenadas normalizadas 0-1 respecto al tamano de la pagina. Guardarlas
    # asi permite que el frontend las escale a cualquier zoom sin recalcular.
    x: float
    y: float
    w: float
    h: float

    def as_dict(self) -> dict:
        return {
            "text": self.text,
            "conf": round(self.confidence, 2),
            "x": round(self.x, 5),
            "y": round(self.y, 5),
            "w": round(self.w, 5),
            "h": round(self.h, 5),
        }


@dataclass
class OcrPage:
    page_number: int
    text: str
    confidence: float
    width_px: int
    height_px: int
    image_path: str
    words: list[OcrWord] = field(default_factory=list)


def rasterize(source_path: str, output_dir: Path) -> Iterator[tuple[int, Path, Image.Image]]:
    """Convierte el documento en una imagen PIL por pagina, de a una.

    Generador a proposito: una lista con las diez paginas de un PDF a 300 dpi
    son ~250 MB vivos a la vez, y la VM tiene 1 GB. Asi solo existe en memoria
    la pagina que se esta leyendo.

    Para PDFs usamos pypdfium2 en vez de pdf2image: renderiza en proceso,
    sin lanzar un binario externo por pagina, y es varias veces mas rapido.
    """
    output_dir.mkdir(parents=True, exist_ok=True)
    path = Path(source_path)
    max_side = settings.ocr_max_side_px

    if path.suffix.lower() == ".pdf":
        pdf = pdfium.PdfDocument(str(path))
        try:
            for index in range(len(pdf)):
                page = pdf[index]
                # pypdfium2 mide en puntos (72 por pulgada); scale convierte a
                # DPI. Una pagina declarada gigante se renderiza a max_side.
                width_pt, height_pt = page.get_size()
                scale = min(settings.ocr_dpi / 72, max_side / max(width_pt, height_pt, 1))
                image = page.render(scale=scale).to_pil().convert("RGB")
                page.close()
                image_path = output_dir / f"p{index + 1:04d}.jpg"
                image.save(image_path, "JPEG", quality=85, optimize=True)
                yield index + 1, image_path, image
                del image
        finally:
            pdf.close()
    else:
        with Image.open(path) as source:
            # JPEG puede decodificar ya reducido (1/2, 1/4, 1/8): una foto de
            # 48 MP nunca llega a ocupar su tamano completo en memoria.
            source.draft("RGB", (max_side, max_side))
            # Las fotos de celular vienen de lado con una marca EXIF; sin
            # girarlas, Tesseract lee renglones verticales y no entiende nada.
            image = ImageOps.exif_transpose(source).convert("RGB")
        if max(image.size) > max_side:
            image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        image_path = output_dir / "p0001.jpg"
        image.save(image_path, "JPEG", quality=85, optimize=True)
        yield 1, image_path, image


def preprocess(image: Image.Image) -> Image.Image:
    """Limpia la imagen antes del OCR.

    Una foto de recibo tomada con celular tiene sombras, iluminacion despareja
    y ruido. El umbral adaptativo binariza por regiones en vez de usar un solo
    corte global, que es lo que salva las zonas oscuras. En PDFs nativos esto
    casi no cambia nada; en fotos sube la precision de forma notoria.
    """
    array = np.array(image)
    gray = cv2.cvtColor(array, cv2.COLOR_RGB2GRAY)

    # Elimina ruido puntual conservando los bordes de las letras.
    denoised = cv2.bilateralFilter(gray, d=5, sigmaColor=50, sigmaSpace=50)

    binary = cv2.adaptiveThreshold(
        denoised,
        maxValue=255,
        adaptiveMethod=cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        thresholdType=cv2.THRESH_BINARY,
        blockSize=31,
        C=15,
    )
    return Image.fromarray(binary)


def run_tesseract(image: Image.Image) -> tuple[str, float, list[OcrWord]]:
    """Corre Tesseract y devuelve texto, confianza media y palabras con bbox."""
    width, height = image.size
    data = pytesseract.image_to_data(
        image,
        lang=settings.ocr_languages,
        output_type=pytesseract.Output.DICT,
    )

    words: list[OcrWord] = []
    lines: dict[tuple[int, int, int], list[str]] = {}

    for i, raw_text in enumerate(data["text"]):
        text = raw_text.strip()
        if not text:
            continue
        confidence = float(data["conf"][i])
        if confidence == NO_CONFIDENCE:
            continue

        words.append(
            OcrWord(
                text=text,
                confidence=confidence,
                x=data["left"][i] / width,
                y=data["top"][i] / height,
                w=data["width"][i] / width,
                h=data["height"][i] / height,
            )
        )
        key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
        lines.setdefault(key, []).append(text)

    full_text = "\n".join(" ".join(tokens) for _, tokens in sorted(lines.items()))

    # Promedio ponderado por longitud: una palabra de diez caracteres pesa mas
    # que un guion suelto. El promedio simple infla la confianza cuando la
    # pagina tiene mucho ruido corto reconocido "bien".
    total_chars = sum(len(word.text) for word in words)
    if total_chars:
        confidence = sum(w.confidence * len(w.text) for w in words) / total_chars
    else:
        confidence = 0.0

    return full_text, confidence, words


def ocr_document(source_path: str, document_id: str) -> list[OcrPage]:
    """Procesa un documento completo y devuelve una entrada por pagina."""
    output_dir = Path(settings.page_image_dir) / str(document_id)
    pages: list[OcrPage] = []

    for page_number, image_path, image in rasterize(source_path, output_dir):
        cleaned = preprocess(image)
        text, confidence, words = run_tesseract(cleaned)

        if confidence < settings.ocr_min_confidence:
            logger.warning(
                "Low OCR confidence on document %s page %s: %.1f",
                document_id,
                page_number,
                confidence,
            )

        pages.append(
            OcrPage(
                page_number=page_number,
                text=text,
                confidence=confidence,
                width_px=image.width,
                height_px=image.height,
                image_path=str(image_path),
                words=words,
            )
        )
        # Suelta la pagina antes de rasterizar la siguiente.
        del image, cleaned

    return pages
