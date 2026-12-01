"""El OCR no debe pedirle a la VM mas memoria de la que tiene.

Sin base de datos: solo Pillow y pypdfium2.
"""

from __future__ import annotations

import inspect

import pypdfium2 as pdfium
from PIL import Image

from app.core.config import settings
from app.services import ocr


def test_rasterize_es_un_generador():
    # Una lista retendria todas las paginas a la vez.
    assert inspect.isgeneratorfunction(ocr.rasterize)


def test_foto_enorme_se_reduce_al_lado_maximo(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "ocr_max_side_px", 1000)
    source = tmp_path / "foto.jpg"
    Image.new("RGB", (4000, 3000), "white").save(source, "JPEG")
    [(number, path, image)] = list(ocr.rasterize(str(source), tmp_path / "out"))
    assert number == 1
    assert max(image.size) == 1000
    assert Image.open(path).size == image.size


def test_foto_girada_por_exif_se_endereza(tmp_path):
    source = tmp_path / "girada.jpg"
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation: rotar 90 grados
    Image.new("RGB", (300, 200), "white").save(source, "JPEG", exif=exif)
    [(_, _, image)] = list(ocr.rasterize(str(source), tmp_path / "out"))
    assert image.size == (200, 300)


def test_pagina_pdf_gigante_se_renderiza_acotada(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "ocr_max_side_px", 1200)
    pdf = pdfium.PdfDocument.new()
    pdf.new_page(72 * 40, 72 * 30)  # 40 x 30 pulgadas: 12000 px a 300 dpi
    pdf.new_page(612, 792)  # carta
    source = tmp_path / "doc.pdf"
    pdf.save(str(source))
    pdf.close()
    sizes = [image.size for _, _, image in ocr.rasterize(str(source), tmp_path / "out")]
    assert max(sizes[0]) == 1200
    assert max(sizes[1]) <= 1200
