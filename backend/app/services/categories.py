"""Categorias de gasto: una lista fija, con su nombre para la gente.

La categoria la pone la misma llamada de extraccion (proveedor + lineas de
detalle); sin modelo, o para lo que ya estaba guardado, la adivina una
heuristica por palabras clave. NULL en la tabla = todavia sin clasificar.

La lista es fija a proposito: con categorias libres el modelo inventa
"Abarrotes", "Supermercado" y "Comestibles" para lo mismo y el grafico se
parte en tres.
"""

from __future__ import annotations

import json
import logging
import re
import unicodedata

from sqlalchemy.orm import Session

from app.core.config import settings

logger = logging.getLogger(__name__)

# El orden es el de la interfaz y el del Excel.
CATEGORIES: dict[str, str] = {
    "alimentos": "Alimentos y supermercado",
    "combustible": "Combustible y transporte",
    "servicios": "Servicios básicos",
    "salud": "Salud y farmacia",
    "oficina": "Oficina y papelería",
    "mantenimiento": "Ferretería y mantenimiento",
    "tecnologia": "Tecnología",
    "restaurantes": "Restaurantes y café",
    "profesionales": "Servicios profesionales",
    "hogar": "Hogar y tiendas",
    "otros": "Otros",
}
DEFAULT_CATEGORY = "otros"
# Lo que se muestra para las facturas que aun no tienen categoria.
UNCLASSIFIED = "sin_categoria"
UNCLASSIFIED_LABEL = "Sin clasificar"

# Para el prompt: que entra en cada una, en pocas palabras.
_HINTS = {
    "alimentos": "supermarkets, groceries, bakeries, food stores",
    "combustible": "gas stations, fuel, taxis, transport, parking, tolls",
    "servicios": "utilities: electricity, water, internet, phone, cable",
    "salud": "pharmacies, clinics, doctors, dentists, labs, opticians",
    "oficina": "stationery, office supplies, printing, bookstores",
    "mantenimiento": "hardware stores, construction, repairs, mechanics, A/C",
    "tecnologia": "computers, software, IT services, electronics",
    "restaurantes": "restaurants, cafes, fast food, coffee shops",
    "profesionales": "lawyers, accountants, consultants, notaries, fees",
    "hogar": "department stores, furniture, home goods, clothing",
    "otros": "anything else or unclear",
}
CATEGORY_PROMPT = "\n".join(f"  {k}: {_HINTS[k]}" for k in CATEGORIES)


def label(key: str | None) -> str | None:
    if key is None:
        return None
    if key == UNCLASSIFIED:
        return UNCLASSIFIED_LABEL
    return CATEGORIES.get(key)


def coerce(value) -> str:
    """Lo que diga el modelo, llevado a una clave valida. Lo demas: otros."""
    if isinstance(value, str):
        key = _plain(value).strip().replace(" ", "_")
        if key in CATEGORIES:
            return key
    return DEFAULT_CATEGORY


def _plain(text: str) -> str:
    stripped = unicodedata.normalize("NFKD", text)
    return "".join(c for c in stripped if not unicodedata.combining(c)).casefold()


# Raices de palabra (se buscan al inicio de palabra) por categoria. El orden
# importa: "Servicios Informaticos" es tecnologia antes que nada, y un cafe
# no es un supermercado.
# fmt: off
_KEYWORDS: list[tuple[str, list[str]]] = [
    (
        "servicios",
        [
            r"caess\b", r"anda\b", r"aes\b", r"delsur\b", r"clesa\b", r"eeo\b",
            r"deusem\b", r"claro\b", r"tigo\b", r"movistar\b", r"digicel\b",
            r"energia electrica", r"servicio de agua", r"agua potable", r"internet\b",
            r"telefonia", r"cable ?tv",
        ],
    ),
    (
        "tecnologia",
        [
            r"informatic", r"computo", r"computador", r"software", r"tecnologi",
            r"electronic", r"laptop", r"hosting", r"licencia", r"sistemas\b",
        ],
    ),
    (
        "salud",
        [
            r"farmacia", r"clinica", r"hospital", r"medic", r"laboratorio clinico",
            r"optica", r"dental", r"odontolog", r"doctor", r"pediatr", r"medicamento",
        ],
    ),
    (
        "restaurantes",
        [
            r"restaurante", r"cafe\b", r"cafeteria", r"coffee", r"pizza", r"pupuseria",
            r"pollo campero", r"burger", r"comedor", r"starbucks", r"mcdonald",
            r"wendy", r"subway",
        ],
    ),
    (
        "alimentos",
        [
            r"super\b", r"supermercad", r"selectos", r"pricesmart", r"walmart",
            r"despensa", r"panaderia", r"carniceria", r"abarrotes", r"mercado",
            r"tienda de conveniencia", r"lacteos",
        ],
    ),
    (
        "combustible",
        [
            r"gasolinera", r"puma\b", r"texaco", r"shell\b", r"combustible", r"gasolina",
            r"diesel", r"transporte", r"taxi", r"uber\b", r"peaje", r"parqueo",
            r"estacionamiento",
        ],
    ),
    (
        "oficina",
        [
            r"papeleria", r"libreria", r"imprenta", r"office depot", r"utiles",
            r"toner", r"fotocopia", r"resma",
        ],
    ),
    (
        "mantenimiento",
        [
            r"ferreteria", r"freund", r"vidri", r"construc", r"cemento", r"pintura",
            r"plomer", r"refrigeracion", r"aire acondicionado", r"taller", r"mecanic",
            r"repuesto", r"mantenimiento",
        ],
    ),
    (
        "profesionales",
        [
            r"abogad", r"notari", r"contador", r"contabilidad", r"consultor", r"asesori",
            r"auditor", r"honorarios", r"servicios profesionales", r"bufete",
        ],
    ),
    (
        "hogar",
        [
            r"siman\b", r"almacen", r"muebles", r"muebleria", r"hogar\b", r"decoracion",
            r"curacao", r"omnisport", r"carrion", r"prado\b", r"ropa\b", r"zapateria",
        ],
    ),
]
# fmt: on
_PATTERNS = [(key, re.compile(r"\b(?:" + "|".join(words) + ")")) for key, words in _KEYWORDS]


def guess(vendor: str | None, line_items: list | None = None) -> str | None:
    """Categoria por palabras clave, o None si no hay pista clara.

    Primero el proveedor, que es la senal mas fuerte; si no dice nada, las
    descripciones de las lineas.
    """
    texts = [vendor or ""]
    descriptions = " ".join(
        str(item.get("description") or "")
        for item in (line_items or [])[:10]
        if isinstance(item, dict)
    )
    texts.append(descriptions)
    for text in texts:
        plain = _plain(text)
        if not plain.strip():
            continue
        for key, pattern in _PATTERNS:
            if pattern.search(plain):
                return key
    return None


# --------------------------------------------------------------------------
# Clasificacion por lotes con el modelo (solo para el backfill)
# --------------------------------------------------------------------------

BATCH_SYSTEM = f"""You classify invoices into spending categories.

For each invoice you get an id, the vendor name and a few line items. Pick
exactly one category key from this list:
{CATEGORY_PROMPT}

Return ONLY a JSON object mapping each id to its key, e.g.
{{"1": "alimentos", "2": "otros"}}. No prose, no markdown fences."""


def classify_batch(
    db: Session, items: list[tuple[str, str | None, list | None]]
) -> dict[str, str]:
    """Clasifica varias facturas en una sola llamada barata.

    `items`: (id, proveedor, lineas). Devuelve id -> clave valida. Lo que el
    modelo no devuelva o devuelva mal queda en "otros".
    """
    from app.services.llm import LLMClient, parse_json

    lines = []
    for item_id, vendor, line_items in items:
        descriptions = [
            str(i.get("description"))[:60]
            for i in (line_items or [])[:3]
            if isinstance(i, dict) and i.get("description")
        ]
        lines.append(
            json.dumps(
                {"id": item_id, "vendor": (vendor or "")[:120], "items": descriptions},
                ensure_ascii=False,
            )
        )
    message = LLMClient(db).create_message(
        purpose="category_backfill",
        model=settings.extraction_model,
        max_tokens=max(256, 16 * len(items)),
        system=BATCH_SYSTEM,
        messages=[{"role": "user", "content": "\n".join(lines)}],
    )
    raw = "".join(getattr(b, "text", "") for b in message.content if b.type == "text")
    try:
        data = parse_json(raw)
    except json.JSONDecodeError:
        logger.warning("Respuesta de categorias ilegible: %r", raw[:300])
        data = {}
    return {item_id: coerce(data.get(item_id)) for item_id, _v, _l in items}
