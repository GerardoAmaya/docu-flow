"""En que idioma esta escrita una pregunta, sin llamar a ningun servicio.

Los modelos tienden a contestar en el idioma de lo que leen, y las facturas
estan en espanol: una pregunta en ingles volvia en espanol aunque el prompt
pidiera el idioma de la pregunta. Decirles el idioma explicitamente funciona;
pedirselo en abstracto, no. Alcanza con distinguir espanol de ingles: para
cualquier otro caso se devuelve None y rige la regla general del prompt.
"""

from __future__ import annotations

import re

_SPANISH = set(
    """
    qué que cuál cual cuánto cuanto cuánta cuánta cuántas cuantas cuántos cuantos
    cómo como dónde donde quién quien hay el la los las de del en es fue mi mis
    factura facturas compré compre pagué pague y con por para una un se le iva
    mes proveedor este año
    """.split()
)
_ENGLISH = set(
    """
    what which how much many who where when is are was were did do does the of
    from to in my invoice invoices buy bought pay paid and with for an any there
    highest lowest vat month vendor
    """.split()
)
_WORD = re.compile(r"[a-záéíóúñü]+")


def question_language(text: str) -> str | None:
    """'Spanish', 'English' o None si no queda claro."""
    lowered = text.lower()
    if "¿" in lowered or "ñ" in lowered:
        return "Spanish"
    words = _WORD.findall(lowered)
    # Solo palabras funcionales: los nombres propios llevan acentos
    # ("Papelería Morazán") aunque la pregunta este en ingles.
    spanish = sum(w in _SPANISH for w in words)
    english = sum(w in _ENGLISH for w in words)
    if english >= 2 and english > spanish:
        return "English"
    if spanish >= 2 and spanish > english:
        return "Spanish"
    return None


def language_instruction(text: str) -> str:
    """La linea que se agrega al final del mensaje al modelo."""
    language = question_language(text)
    if language is None:
        return "Answer in the language the question is written in."
    return (
        f"The question is written in {language}. Write the answer in {language}, "
        f"even though the invoices are in Spanish."
    )
