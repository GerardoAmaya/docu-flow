"""Facturas electronicas de El Salvador (DTE de Hacienda) leidas del JSON.

Hacienda manda cada DTE por correo como PDF + JSON. El JSON ya trae todos los
datos exactos y firmados: no hace falta OCR ni modelo, y leerlo cuesta $0.

Esquemas oficiales (JSON Schema del Ministerio de Hacienda):
  https://factura.gob.sv/informacion-tecnica-y-funcional/  ("Esquemas JSON")
Copia que usamos para mapear los campos (identica a la oficial en nombres):
  https://github.com/hherzl/InvoizR/tree/master/Resources/MH/svfe-json-schemas
  fe-fc-v1.json (01 Factura), fe-ccf-v3.json (03 Comprobante de credito
  fiscal), fe-nc-v3.json (05 Nota de credito), fe-fse-v1.json (14 Factura de
  sujeto excluido).
Envio a Hacienda y respuesta con selloRecibido:
  https://github.com/DIAL-Studio/odoo-l10n-el-salvador/blob/master/docs/api-mh.md

Mapeo (ver `parse`):
  vendor_name     emisor.nombre (en 14: sujetoExcluido.nombre, el que vende)
  vendor_tax_id   emisor.nit, o emisor.nrc si no hay NIT
  buyer_name      receptor.nombre (en 14: emisor.nombre, el que compra)
  buyer_tax_id    receptor.nit (03/05) o receptor.numDocumento (01/14)
  invoice_number  identificacion.numeroControl (codigoGeneracion va aparte)
  issue_date      identificacion.fecEmi
  currency        identificacion.tipoMoneda (el esquema solo admite USD)
  tax_amount      01: resumen.totalIva (el IVA va incluido en los precios)
                  03/05: resumen.tributos[codigo == "20"].valor (IVA 13%)
                  14: 0, el sujeto excluido no cobra IVA
  total           resumen.totalPagar: lo que dice "Total a pagar" en el PDF,
                  ya con retenciones. La nota de credito (05) no lo tiene y
                  ahi usamos resumen.montoTotalOperacion.
  subtotal        01: resumen.subTotal - resumen.totalIva (el subTotal de la
                  factura incluye IVA; asi subtotal + IVA = total, igual que
                  en las facturas leidas por OCR). 03/05/14: resumen.subTotal.

Como llega el archivo: el JSON del DTE tal cual, casi siempre con
`firmaElectronica` (el JWS) y `selloRecibido` agregados en la raiz; a veces
la respuesta de Hacienda en `responseMH`, o el documento envuelto en una
llave (`dteJson`, `documento`...). Tambien aceptamos el JWS solo: el
documento es el segmento del medio en base64url.
"""

from __future__ import annotations

import base64
import binascii
import json
import re
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

from app.core.i18n import tr
from app.services import categories

# Un DTE pesa pocos KB; con firma y sello no llega ni a 100.
MAX_JSON_BYTES = 1024 * 1024

DTE_TYPES: dict[str, str] = {
    "01": "Factura",
    "03": "Comprobante de crédito fiscal",
    "04": "Nota de remisión",
    "05": "Nota de crédito",
    "06": "Nota de débito",
    "07": "Comprobante de retención",
    "08": "Comprobante de liquidación",
    "09": "Documento contable de liquidación",
    "11": "Factura de exportación",
    "14": "Factura de sujeto excluido",
    "15": "Comprobante de donación",
}

CONDICIONES = {1: "Contado", 2: "A crédito", 3: "Otro"}
AMBIENTES = {"00": "Pruebas", "01": "Producción"}

# Donde puede venir el documento cuando no esta en la raiz.
_WRAPPER_KEYS = ("dteJson", "dte", "documento", "jsonDte", "json", "data", "body", "dteJSON")
# Donde puede venir el sello de recepcion de Hacienda.
_SELLO_KEYS = ("selloRecibido", "selloRecepcion", "sello")
_JWS = re.compile(r"^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]*$")

# Tipos que se leen pero todavia no se aceptan al subir, con el motivo.
REJECTED_TYPES: dict[str, tuple[str, str]] = {
    "05": (
        "Las notas de crédito todavía no se pueden subir: restarían del gasto y "
        "DocuFlow aún no las descuenta.",
        "Credit notes can't be uploaded yet: they would subtract from spending and "
        "DocuFlow doesn't deduct them yet.",
    ),
}


def rejected_reason(tipo_dte: str) -> str:
    return tr(*REJECTED_TYPES[tipo_dte])


class NotADte(ValueError):
    """El archivo no es un DTE reconocible."""

    def __init__(self, message: str | None = None):
        super().__init__(
            message
            or tr(
                "Ese JSON no parece una factura electrónica de Hacienda.",
                "That JSON doesn't look like an electronic invoice from Hacienda.",
            )
        )


@dataclass
class DteField:
    value: str | None
    # Ruta dentro del JSON de donde sale el valor, p. ej. "resumen.totalPagar".
    source: str | None


@dataclass
class DteInvoice:
    """Un DTE ya leido, con los mismos campos que produce la extraccion."""

    document: dict
    tipo_dte: str
    sello: str | None
    fields: dict[str, DteField]
    subtotal: Decimal | None
    tax_amount: Decimal | None
    total: Decimal | None
    issue_date: date | None
    line_items: list[dict] = field(default_factory=list)
    category: str = categories.DEFAULT_CATEGORY

    @property
    def tipo_label(self) -> str:
        return DTE_TYPES.get(self.tipo_dte, f"DTE tipo {self.tipo_dte}")

    @property
    def codigo_generacion(self) -> str | None:
        """Identificador unico del DTE en Hacienda; sirve para deduplicar."""
        code = _text(self.document["identificacion"].get("codigoGeneracion"))
        return code.upper() if code else None

    def value(self, name: str) -> str | None:
        return self.fields[name].value


# --------------------------------------------------------------------------
# Lectura del archivo
# --------------------------------------------------------------------------


def _decode_jws(token: str) -> dict | None:
    """El payload de un JWS compacto (header.payload.firma), o None."""
    match = _JWS.match(token.strip())
    if not match:
        return None
    segment = match.group(1)
    try:
        raw = base64.urlsafe_b64decode(segment + "=" * (-len(segment) % 4))
        data = json.loads(raw)
    except (binascii.Error, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _looks_like_dte(data) -> bool:
    if not isinstance(data, dict):
        return False
    ident = data.get("identificacion")
    return (
        isinstance(ident, dict)
        and isinstance(ident.get("tipoDte"), str)
        and isinstance(data.get("emisor"), dict)
        and isinstance(data.get("resumen"), dict)
    )


def _as_document(value) -> dict | None:
    """Un valor que puede ser el DTE, un JWS o un JSON en texto."""
    if _looks_like_dte(value):
        return value
    if isinstance(value, str):
        decoded = _decode_jws(value)
        if decoded is None:
            try:
                decoded = json.loads(value)
            except ValueError:
                return None
        return decoded if _looks_like_dte(decoded) else None
    return None


def find_document(payload) -> dict:
    """El DTE dentro de lo que se subio: raiz, envoltorio o JWS."""
    found = _as_document(payload)
    if found is not None:
        return found
    if isinstance(payload, dict):
        for key in _WRAPPER_KEYS:
            found = _as_document(payload.get(key))
            if found is not None:
                return found
            inner = payload.get(key)
            if isinstance(inner, dict):
                for nested in _WRAPPER_KEYS:
                    found = _as_document(inner.get(nested))
                    if found is not None:
                        return found
        # Sin documento legible pero con la firma: el JWS trae el documento.
        found = _as_document(payload.get("firmaElectronica"))
        if found is not None:
            return found
    raise NotADte()


def find_sello(payload) -> str | None:
    """El sello de recepcion de Hacienda, si el archivo lo trae."""
    if not isinstance(payload, dict):
        return None
    places = [payload]
    for key in ("responseMH", "respuestaMH", "body", *_WRAPPER_KEYS):
        if isinstance(payload.get(key), dict):
            places.append(payload[key])
    for place in places:
        for key in _SELLO_KEYS:
            value = place.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None


def load_payload(raw: bytes):
    """Bytes del archivo -> JSON (dict) o texto JWS. NotADte si no se puede."""
    if len(raw) > MAX_JSON_BYTES:
        raise NotADte(
            tr(
                "El JSON pesa más de 1 MB; una factura electrónica pesa unos KB.",
                "The JSON is over 1 MB; an electronic invoice is a few KB.",
            )
        )
    text = raw.decode("utf-8-sig", errors="replace").strip()
    if _JWS.match(text):
        return text
    try:
        return json.loads(text)
    except ValueError as exc:
        raise NotADte() from exc


def storable_payload(payload) -> dict:
    """Lo que guardamos en invoices.source_payload: siempre un objeto.

    Si se subio el JWS suelto, guardamos el documento y la firma juntos, la
    misma forma que tiene el JSON que manda Hacienda.
    """
    document = find_document(payload)
    if isinstance(payload, dict):
        # El documento tiene que quedar como objeto dentro del JSONB para que la
        # deduplicacion por codigoGeneracion lo encuentre. Si venia como texto
        # (JWS o JSON escapado), se agrega ya decodificado.
        reachable = [payload, *payload.values()]
        reachable += [v for x in payload.values() if isinstance(x, dict) for v in x.values()]
        if any(document is item for item in reachable):
            return payload
        return {**payload, "dte": document}
    return {**document, "firmaElectronica": payload}


def parse_file(path: str | Path) -> DteInvoice:
    payload = load_payload(Path(path).read_bytes())
    return parse(payload)


# --------------------------------------------------------------------------
# Mapeo a los campos de una factura
# --------------------------------------------------------------------------


def _money(value) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return Decimal(str(value)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError):
        return None


def _text(value) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


# Palabras que van en minuscula dentro de un nombre (no al inicio).
_SMALL_WORDS = {
    "a", "al", "con", "de", "del", "e", "en", "o", "para", "por", "u", "y",
}  # fmt: skip
# Los articulos solo van en minuscula despues de una de esas palabras: "Casa
# de las Baterias", pero "Ferreteria El Martillo", donde "El" es de la marca.
_ARTICLES = {"el", "la", "las", "lo", "los"}


def readable_name(name: str | None) -> str | None:
    """MAYUSCULAS -> Tipo Titulo, con las palabras cortas en minuscula.

    Solo si viene todo en mayusculas: "Super Selectos" ya esta como lo escribe
    la gente. Las siglas con punto (S.A., C.V.) quedan como estan.
    """
    if not name:
        return name
    letters = [c for c in name if c.isalpha()]
    if not letters or any(c.islower() for c in letters):
        return name
    words = []
    for i, word in enumerate(name.split(" ")):
        lower = word.lower()
        if "." in word or any(c.isdigit() for c in word):
            words.append(word)
        elif i > 0 and lower.strip(",;:") in _SMALL_WORDS:
            words.append(lower)
        elif i > 0 and lower.strip(",;:") in _ARTICLES and words[-1] in _SMALL_WORDS:
            words.append(lower)
        else:
            # capitalize() en cada parte de "COCA-COLA" -> "Coca-Cola".
            words.append(
                "-".join(part[:1].upper() + part[1:].lower() for part in word.split("-"))
            )
    return " ".join(words)


def vendor_name(party: dict, path: str) -> DteField:
    """El nombre comercial si lo hay ("Super Selectos"), si no la razon social.

    La gente reconoce al proveedor por su marca, no por "Calleja, S.A. de
    C.V."; la razon social sigue en el JSON y en la tarjeta del DTE.
    """
    for key in ("nombreComercial", "nombre"):
        value = _text(party.get(key))
        if value:
            return DteField(readable_name(value), f"{path}.{key}")
    return DteField(None, None)


def format_tax_id(value: str | None) -> str | None:
    """NIT de 14 digitos -> 0614-180592-102-3; DUI de 9 -> 01234567-8.

    Asi coincide con como se ve impreso y con lo que lee el OCR.
    """
    if not value:
        return None
    digits = re.sub(r"\D", "", value)
    if len(digits) == 14:
        return f"{digits[:4]}-{digits[4:10]}-{digits[10:13]}-{digits[13]}"
    if len(digits) == 9:
        return f"{digits[:8]}-{digits[8]}"
    return value.strip()


def _iva_tributo(resumen: dict) -> Decimal | None:
    for tributo in resumen.get("tributos") or []:
        if isinstance(tributo, dict) and str(tributo.get("codigo")) == "20":
            return _money(tributo.get("valor"))
    return None


def _line_items(document: dict, tipo: str) -> list[dict]:
    items = []
    for item in document.get("cuerpoDocumento") or []:
        if not isinstance(item, dict):
            continue
        if tipo == "14":
            amount = _money(item.get("compra"))
        else:
            parts = [
                _money(item.get(k))
                for k in ("ventaGravada", "ventaExenta", "ventaNoSuj", "noGravado")
            ]
            known = [p for p in parts if p is not None]
            amount = sum(known, Decimal("0")) if known else None
        quantity = item.get("cantidad")
        unit_price = item.get("precioUni")
        items.append(
            {
                "description": _text(item.get("descripcion")) or "",
                "quantity": float(quantity) if isinstance(quantity, int | float) else None,
                "unit_price": float(unit_price)
                if isinstance(unit_price, int | float)
                else None,
                "amount": float(amount) if amount is not None else None,
            }
        )
    return items


def _guess_category(document: dict, vendor: dict, line_items: list[dict]) -> str:
    """Palabras clave: nombres del proveedor, su giro y luego las lineas.

    Sin modelo a proposito: importar un DTE no gasta ni un token. Lo que no
    calce queda en "otros" y se cambia desde la interfaz.
    """
    names = " ".join(filter(None, [vendor.get("nombreComercial"), vendor.get("nombre")]))
    return (
        categories.guess(names)
        or categories.guess(vendor.get("descActividad"))
        or categories.guess(None, line_items)
        or categories.DEFAULT_CATEGORY
    )


def parse(payload) -> DteInvoice:
    """JSON subido (o JWS) -> campos de factura. NotADte si no es un DTE."""
    try:
        return _parse(payload)
    except NotADte:
        raise
    except (KeyError, TypeError, AttributeError, ValueError) as exc:
        # Parece DTE por fuera pero adentro trae tipos que no son los del esquema.
        raise NotADte() from exc


def _parse(payload) -> DteInvoice:
    document = find_document(payload)
    ident = document["identificacion"]
    tipo = ident["tipoDte"].strip()
    emisor = document.get("emisor") or {}
    resumen = document.get("resumen") or {}

    # En la factura de sujeto excluido quien emite es el que compra.
    if tipo == "14":
        seller = document.get("sujetoExcluido") or document.get("sujetoexcluido") or {}
        buyer = emisor
        seller_path, buyer_path = "sujetoExcluido", "emisor"
    else:
        seller = emisor
        buyer = document.get("receptor") or {}
        seller_path, buyer_path = "emisor", "receptor"
    if not isinstance(seller, dict) or not isinstance(buyer, dict):
        raise NotADte()

    def tax_id(party: dict, path: str) -> DteField:
        for key in ("nit", "numDocumento", "nrc"):
            if _text(party.get(key)):
                return DteField(format_tax_id(_text(party.get(key))), f"{path}.{key}")
        return DteField(None, None)

    total = _money(resumen.get("totalPagar"))
    total_source = "resumen.totalPagar"
    if total is None:
        total = _money(resumen.get("montoTotalOperacion"))
        total_source = "resumen.montoTotalOperacion"

    sub_total = _money(resumen.get("subTotal"))
    if tipo == "14":
        tax, tax_source = Decimal("0.00"), "sin IVA (sujeto excluido)"
        subtotal, subtotal_source = sub_total, "resumen.subTotal"
    elif "totalIva" in resumen:
        tax, tax_source = _money(resumen.get("totalIva")), "resumen.totalIva"
        subtotal = sub_total - tax if sub_total is not None and tax is not None else sub_total
        subtotal_source = "resumen.subTotal - resumen.totalIva"
    else:
        tax = _iva_tributo(resumen)
        tax_source = 'resumen.tributos[codigo="20"].valor'
        if tax is None:
            tax = Decimal("0.00")
            tax_source = "resumen.tributos (sin IVA)"
        subtotal, subtotal_source = sub_total, "resumen.subTotal"

    if total is None:
        raise NotADte()

    fec_emi = _text(ident.get("fecEmi"))
    try:
        issue_date = date.fromisoformat(fec_emi) if fec_emi else None
    except ValueError:
        issue_date = None

    def money_field(value: Decimal | None, source: str) -> DteField:
        return DteField(f"{value}" if value is not None else None, source)

    fields = {
        "vendor_name": vendor_name(seller, seller_path),
        "vendor_tax_id": tax_id(seller, seller_path),
        "buyer_name": DteField(_text(buyer.get("nombre")), f"{buyer_path}.nombre"),
        "buyer_tax_id": tax_id(buyer, buyer_path),
        "invoice_number": DteField(
            _text(ident.get("numeroControl")), "identificacion.numeroControl"
        ),
        "issue_date": DteField(
            issue_date.isoformat() if issue_date else None, "identificacion.fecEmi"
        ),
        "due_date": DteField(None, None),
        "currency": DteField(_text(ident.get("tipoMoneda")), "identificacion.tipoMoneda"),
        "subtotal": money_field(subtotal, subtotal_source),
        "tax_amount": money_field(tax, tax_source),
        "total": money_field(total, total_source),
    }
    for item in fields.values():
        if item.value is None:
            item.source = None

    line_items = _line_items(document, tipo)
    return DteInvoice(
        document=document,
        tipo_dte=tipo,
        sello=find_sello(payload),
        fields=fields,
        subtotal=subtotal,
        tax_amount=tax,
        total=total,
        issue_date=issue_date,
        line_items=line_items,
        category=_guess_category(document, seller, line_items),
    )


# --------------------------------------------------------------------------
# Para la interfaz y para el indice de busqueda
# --------------------------------------------------------------------------


def _party(party: dict, *, with_activity: bool = True) -> dict:
    document = _text(party.get("nit")) or _text(party.get("numDocumento"))
    return {
        "nombre": _text(party.get("nombre")),
        "nombre_comercial": _text(party.get("nombreComercial")),
        "documento": format_tax_id(document),
        "nrc": _text(party.get("nrc")),
        "actividad": _text(party.get("descActividad")) if with_activity else None,
        "correo": _text(party.get("correo")),
    }


def _totals(resumen: dict, tipo: str) -> list[dict]:
    """Las lineas del resumen que tienen valor, en el orden del PDF."""
    rows: list[tuple[str, object, str]] = []
    if tipo == "14":
        rows += [
            ("Total compra", resumen.get("totalCompra"), "resumen.totalCompra"),
            ("Descuentos", resumen.get("totalDescu"), "resumen.totalDescu"),
            ("Subtotal", resumen.get("subTotal"), "resumen.subTotal"),
        ]
    else:
        rows += [
            ("Ventas no sujetas", resumen.get("totalNoSuj"), "resumen.totalNoSuj"),
            ("Ventas exentas", resumen.get("totalExenta"), "resumen.totalExenta"),
            ("Ventas gravadas", resumen.get("totalGravada"), "resumen.totalGravada"),
            ("Descuentos", resumen.get("totalDescu"), "resumen.totalDescu"),
            ("Subtotal", resumen.get("subTotal"), "resumen.subTotal"),
        ]
        for tributo in resumen.get("tributos") or []:
            if isinstance(tributo, dict):
                rows.append(
                    (
                        _text(tributo.get("descripcion"))
                        or f"Tributo {tributo.get('codigo')}",
                        tributo.get("valor"),
                        f"resumen.tributos[{tributo.get('codigo')}]",
                    )
                )
        if "totalIva" in resumen:
            rows.append(("IVA incluido", resumen.get("totalIva"), "resumen.totalIva"))
        rows += [
            ("IVA percibido", resumen.get("ivaPerci1"), "resumen.ivaPerci1"),
            (
                "Monto total de la operación",
                resumen.get("montoTotalOperacion"),
                "resumen.montoTotalOperacion",
            ),
            ("No gravado", resumen.get("totalNoGravado"), "resumen.totalNoGravado"),
        ]
    rows += [
        ("IVA retenido", resumen.get("ivaRete1"), "resumen.ivaRete1"),
        ("Retención de renta", resumen.get("reteRenta"), "resumen.reteRenta"),
        ("Total a pagar", resumen.get("totalPagar"), "resumen.totalPagar"),
    ]
    out = []
    for label, value, path in rows:
        amount = _money(value)
        if amount is None:
            continue
        # Los ceros solo estorban, salvo en el total.
        if amount == 0 and path != "resumen.totalPagar":
            continue
        out.append({"label": label, "amount": float(amount), "path": path})
    return out


def summarize(payload: dict | None) -> dict | None:
    """Vista lista para la interfaz de un source_payload guardado."""
    if not payload:
        return None
    try:
        parsed = parse(payload)
    except (NotADte, KeyError, TypeError, AttributeError):
        return None
    document = parsed.document
    ident = document["identificacion"]
    resumen = document.get("resumen") or {}
    tipo = parsed.tipo_dte
    emisor = document.get("emisor") or {}
    receptor = (
        (document.get("sujetoExcluido") or document.get("sujetoexcluido") or {})
        if tipo == "14"
        else (document.get("receptor") or {})
    )
    items = []
    for raw, item in zip(
        document.get("cuerpoDocumento") or [], parsed.line_items, strict=False
    ):
        items.append(
            {
                "numero": raw.get("numItem") if isinstance(raw, dict) else None,
                "descripcion": item["description"],
                "cantidad": item["quantity"],
                "precio_unitario": item["unit_price"],
                "descuento": float(_money(raw.get("montoDescu")) or 0)
                if isinstance(raw, dict)
                else 0.0,
                "monto": item["amount"],
            }
        )
    condicion = resumen.get("condicionOperacion")
    return {
        "tipo_dte": tipo,
        "tipo_label": parsed.tipo_label,
        "version": ident.get("version"),
        "ambiente": AMBIENTES.get(str(ident.get("ambiente")), _text(ident.get("ambiente"))),
        "numero_control": _text(ident.get("numeroControl")),
        "codigo_generacion": _text(ident.get("codigoGeneracion")),
        "sello_recibido": parsed.sello,
        "fecha_emision": parsed.value("issue_date"),
        "hora_emision": _text(ident.get("horEmi")),
        "moneda": parsed.value("currency"),
        "emisor": _party(emisor),
        # En sujeto excluido la contraparte es quien vende; mismo formato.
        "receptor": _party(receptor) if isinstance(receptor, dict) and receptor else None,
        "receptor_rol": "Sujeto excluido" if tipo == "14" else "Receptor",
        "items": items,
        "totales": _totals(resumen, tipo),
        "condicion_operacion": CONDICIONES.get(condicion)
        if isinstance(condicion, int)
        else None,
        "total_letras": _text(resumen.get("totalLetras")),
    }


def _fmt_money(value: float | None, currency: str | None) -> str:
    if value is None:
        return "—"
    return f"{currency or 'USD'} {value:,.2f}"


def text_rendition(parsed: DteInvoice) -> str:
    """El DTE en texto corrido, para la busqueda y el chat.

    Linea por linea, como lo leeria el OCR de un PDF limpio: asi el chunking
    y la busqueda lexica funcionan igual que con las facturas escaneadas.
    """
    view = summarize(parsed.document) or {}
    view["sello_recibido"] = parsed.sello
    currency = parsed.value("currency")
    emisor, receptor = view.get("emisor") or {}, view.get("receptor") or {}
    if parsed.tipo_dte == "14":
        emisor, receptor = receptor, emisor
    lines = [
        f"{parsed.tipo_label} electrónica (DTE {parsed.tipo_dte})",
        f"Número de control: {view.get('numero_control') or '—'}",
        f"Código de generación: {view.get('codigo_generacion') or '—'}",
    ]
    if parsed.sello:
        lines.append(f"Sello de recepción: {parsed.sello}")
    lines.append(
        f"Fecha de emisión: {view.get('fecha_emision') or '—'} "
        f"{view.get('hora_emision') or ''}".rstrip()
    )
    lines.append("")
    lines.append(f"Proveedor: {emisor.get('nombre') or '—'}")
    if emisor.get("nombre_comercial"):
        lines.append(f"Nombre comercial: {emisor['nombre_comercial']}")
    if emisor.get("documento"):
        lines.append(f"NIT: {emisor['documento']}")
    if emisor.get("nrc"):
        lines.append(f"NRC: {emisor['nrc']}")
    if emisor.get("actividad"):
        lines.append(f"Actividad: {emisor['actividad']}")
    if receptor:
        lines.append(f"Cliente: {receptor.get('nombre') or '—'}")
        if receptor.get("documento"):
            lines.append(f"Documento del cliente: {receptor['documento']}")
        if receptor.get("nrc"):
            lines.append(f"NRC del cliente: {receptor['nrc']}")
    lines.append("")
    lines.append("Detalle:")
    for item in parsed.line_items:
        quantity = item["quantity"]
        qty = f"{quantity:g} x " if quantity is not None else ""
        price = item["unit_price"]
        unit = f"{price:,.2f} " if price is not None else ""
        lines.append(
            f"- {item['description']}: {qty}{unit}= {_fmt_money(item['amount'], currency)}"
        )
    lines.append("")
    for row in view.get("totales") or []:
        lines.append(f"{row['label']}: {_fmt_money(row['amount'], currency)}")
    if view.get("condicion_operacion"):
        lines.append(f"Condición de la operación: {view['condicion_operacion']}")
    if view.get("total_letras"):
        lines.append(f"Total en letras: {view['total_letras']}")
    return "\n".join(lines)
