"""El idioma de la peticion llega hasta los hilos del chat y del analista."""

from __future__ import annotations

import contextvars
import threading

from app.core import i18n
from app.services.analyst import tool_label


def test_tr_y_etiquetas_siguen_el_idioma():
    assert i18n.tr("Hola", "Hello") == "Hola"
    token = i18n.use("en")
    try:
        assert i18n.tr("Hola", "Hello") == "Hello"
        assert tool_label("totales_por_mes") == "Grouping by month"
        assert tool_label("otra_cosa") == "otra_cosa"
    finally:
        i18n._lang.reset(token)
    assert tool_label("totales_por_mes") == "Agrupando por mes"


def test_el_idioma_cruza_al_hilo_que_copia_el_contexto():
    seen: list[str] = []
    token = i18n.use("en")
    try:
        thread = threading.Thread(
            target=contextvars.copy_context().run,
            args=(lambda: seen.append(i18n.tr("es", "en")),),
        )
        thread.start()
        thread.join()
    finally:
        i18n._lang.reset(token)
    assert seen == ["en"]


def test_cookie_mal_formada_cae_al_espanol():
    assert i18n._cookie_lang([(b"cookie", b"docuflow_lang=en; x=1")]) == "en"
    assert i18n._cookie_lang([(b"cookie", b'docuflow_lang="')]) == "es"
    assert i18n._cookie_lang([]) == "es"
