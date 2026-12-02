"""Las facturas en un Excel que se pueda entregar tal cual.

Lo pide quien lleva sus cuentas o se las pasa a un contador. Seis hojas:

- Resumen: indicadores, gasto por mes, principales proveedores, estado de
  revisión y gasto por categoría, con gráficos nativos de Excel (se pueden
  editar y copiar).
- Facturas: una fila por documento, en una tabla de Excel con filtros.
- Por mes, Por proveedor y Por categoría: los totales que alimentan los
  gráficos.
- Detalle: las líneas de cada factura, si las trae.

El proveedor es el nombre unificado (app/services/vendors.py): las formas
distintas de escribir el mismo proveedor suman juntas. Lo que se leyó en
cada factura queda en la columna "Nombre leído".

Los resúmenes son fórmulas sobre la hoja Facturas: si alguien corrige un
total en el Excel, el resumen y los gráficos se actualizan solos. Cada
fórmula lleva además su valor ya calculado, para que la vista previa del
correo o del teléfono (que no recalcula) muestre números y no ceros.

Solo se suma la moneda principal. Mezclar dólares con colones daría un
total que no significa nada; las facturas en otra moneda se listan igual y
el resumen avisa cuántas quedaron fuera.

El libro sale en el idioma de la interfaz (app/core/i18n.py): hojas,
encabezados, estados y categorias en ingles si la cookie lo pide. Los
datos de cada factura (proveedor, numero...) quedan como se leyeron.

XlsxWriter y no openpyxl: escribe en un solo paso, sin cargar el libro en
memoria, y sus gráficos y formatos condicionales son más completos.
"""

from __future__ import annotations

import io
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal

import xlsxwriter
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from xlsxwriter.utility import xl_col_to_name, xl_rowcol_to_cell

from app.core.config import settings
from app.core.i18n import current, tr
from app.core.scope import Scope
from app.models import Document, ExtractedField, Invoice, User
from app.services import categories

# Paleta de la app (frontend/app/globals.css): papel, tinta, cobalto y el
# marcatextos amarillo, que solo señala lo que tiene que mirar una persona.
TINTA = "#141A2E"
COBALTO = "#2B4BD8"
COBALTO_LAVADO = "#E6EAFB"
RESALTADOR = "#F5C84B"
RESALTADOR_LAVADO = "#FCF0CC"
ATENCION_TINTA = "#8A6200"
VERIFICADO = "#1F8A5C"
VERIFICADO_LAVADO = "#DDF0E7"
ROJO = "#B93A32"
ROJO_LAVADO = "#F6DEDC"
PAPEL = "#F7F6F2"
GRIS = "#6B7080"
LINEA = "#E3E1DA"
FUENTE = "Calibri"

# Estado del documento -> estado del Excel. La etiqueta sale de Labels.
STATUS = {
    "pending": "queued",
    "ocr_running": "reading",
    "extracting": "reading",
    "embedding": "reading",
    "needs_review": "review",
    "completed": "verified",
    "failed": "failed",
}
# El orden es el de la dona.
STATUS_COLOR = {
    "verified": VERIFICADO,
    "review": RESALTADOR,
    "reading": COBALTO,
    "queued": "#9AA3C7",
    "failed": ROJO,
}

MESES = (
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre"
).split()
MONTHS = (
    "January February March April May June July August September October November December"
).split()

# Columnas de la hoja Facturas: clave interna -> encabezado en cada idioma.
# Las formulas buscan por la clave; lo que se escribe es el encabezado.
_COLUMNS = {
    "date": ("Fecha", "Date"),
    "number": ("N.º de factura", "Invoice number"),
    "vendor": ("Proveedor", "Vendor"),
    "category": ("Categoría", "Category"),
    "vendor_tax_id": ("NIT proveedor", "Vendor tax ID (NIT)"),
    "buyer": ("Cliente", "Customer"),
    "buyer_tax_id": ("NIT cliente", "Customer tax ID (NIT)"),
    "currency": ("Moneda", "Currency"),
    "subtotal": ("Subtotal", "Subtotal"),
    "tax": ("IVA", "VAT"),
    "total": ("Total", "Total"),
    "status": ("Estado", "Status"),
    "pending": ("Campos por revisar", "Fields to review"),
    "due": ("Vence", "Due date"),
    "read_name": ("Nombre leído", "Name as read"),
    "file": ("Archivo", "File"),
    "uploaded": ("Subida", "Uploaded"),
    "owner": ("Dueño", "Owner"),
    "description": ("Descripción", "Description"),
    "quantity": ("Cantidad", "Quantity"),
    "unit_price": ("Precio unitario", "Unit price"),
    "amount": ("Importe", "Amount"),
}

# Igual que frontend/lib/i18n/en.ts (seccion categories).
CATEGORIES_EN = {
    "alimentos": "Groceries",
    "combustible": "Fuel and transport",
    "servicios": "Utilities",
    "salud": "Health and pharmacy",
    "oficina": "Office and stationery",
    "mantenimiento": "Hardware and maintenance",
    "tecnologia": "Technology",
    "restaurantes": "Restaurants and cafés",
    "profesionales": "Professional services",
    "hogar": "Home and retail",
    "otros": "Other",
    categories.UNCLASSIFIED: "Uncategorized",
}


def _months_format(code: str) -> str:
    """Formato de fecha con nombre de mes. Sin marca de idioma Excel usa el
    del programa que abre el archivo; en el libro en ingles se fija ingles
    ([$-409] = en-US) para que no diga "ene 26" en un reporte en ingles."""
    return f"[$-409]{code}" if current() == "en" else code


@dataclass(frozen=True)
class Labels:
    """Los textos de los que dependen formulas y graficos, en un solo idioma.

    Una formula que compara contra "Por revisar" o apunta a la hoja Facturas
    devuelve 0 en silencio si la celda o la hoja se escribieron en otro
    idioma: todo eso sale de aqui, elegido una vez por libro."""

    lang: str
    summary: str
    invoices: str
    by_month: str
    by_vendor: str
    by_category: str
    lines: str
    status: dict[str, str]
    unclassified: str

    def col(self, key: str) -> str:
        es, en = _COLUMNS[key]
        return en if self.lang == "en" else es

    def category(self, key: str) -> str:
        if self.lang == "en":
            return CATEGORIES_EN.get(key) or key
        return categories.label(key) or key


ES = Labels(
    lang="es",
    summary="Resumen",
    invoices="Facturas",
    by_month="Por mes",
    by_vendor="Por proveedor",
    by_category="Por categoría",
    lines="Detalle",
    status={
        "queued": "En cola",
        "reading": "Leyendo",
        "review": "Por revisar",
        "verified": "Verificada",
        "failed": "No se pudo leer",
    },
    unclassified=categories.UNCLASSIFIED_LABEL,
)
EN = Labels(
    lang="en",
    summary="Summary",
    invoices="Invoices",
    by_month="By month",
    by_vendor="By vendor",
    by_category="By category",
    lines="Line items",
    status={
        "queued": "Queued",
        "reading": "Reading",
        "review": "To review",
        "verified": "Verified",
        "failed": "Couldn't read",
    },
    unclassified=CATEGORIES_EN[categories.UNCLASSIFIED],
)


def _labels() -> Labels:
    return EN if current() == "en" else ES


TOP_VENDORS_CHART = 8
TOP_CATEGORIES_CHART = 8
# Criterios de SUMIFS: Excel trata * ? ~ como comodines y no acepta mas de
# 255 caracteres. Para esos nombres el valor va fijo, sin formula.
_WILDCARDS = set("*?~")


@dataclass
class Row:
    document_id: uuid.UUID
    filename: str
    status: str  # el del documento: "completed", "needs_review"...
    uploaded_at: datetime
    owner: str | None
    pending_fields: int
    issue_date: date | None = None
    due_date: date | None = None
    invoice_number: str | None = None
    # El nombre tal cual se leyo y el unificado (el que se muestra y agrupa).
    vendor_name: str | None = None
    vendor_canonical: str | None = None
    category: str | None = None
    vendor_tax_id: str | None = None
    buyer_name: str | None = None
    buyer_tax_id: str | None = None
    currency: str | None = None
    subtotal: float | None = None
    tax_amount: float | None = None
    total: float | None = None
    line_items: list[dict] = field(default_factory=list)

    @property
    def state(self) -> str:
        """Clave de STATUS_COLOR: "verified", "review"..."""
        return STATUS.get(self.status, self.status)

    @property
    def vendor(self) -> str | None:
        return self.vendor_canonical or self.vendor_name

    def category_label(self, labels: Labels) -> str | None:
        """Nombre de la categoria; "Sin clasificar" si hay factura sin categoria."""
        if self.category:
            return labels.category(self.category)
        if self.vendor_name or self.total is not None:
            return labels.unclassified
        return None


def _num(value) -> float | None:
    if value is None or value == "":
        return None
    if isinstance(value, int | float | Decimal):
        return float(value)
    try:
        return float(str(value).replace(",", "").replace("$", "").strip())
    except ValueError:
        return None


def _text(value) -> str | None:
    if value is None:
        return None
    value = " ".join(str(value).split())
    return value or None


def load_rows(db: Session, scope: Scope, *, with_owner: bool) -> list[Row]:
    pending = (
        select(ExtractedField.document_id, func.count().label("n"))
        .where(ExtractedField.needs_review.is_(True))
        .group_by(ExtractedField.document_id)
        .subquery()
    )
    query = (
        select(Document, Invoice, User.display_name, User.email, pending.c.n)
        .outerjoin(Invoice, Invoice.document_id == Document.id)
        .outerjoin(User, User.id == Document.owner_id)
        .outerjoin(pending, pending.c.document_id == Document.id)
        .where(scope.condition())
    )
    rows: list[Row] = []
    for document, invoice, owner_name, owner_email, n in db.execute(query):
        row = Row(
            document_id=document.id,
            filename=document.filename,
            status=document.status.value,
            uploaded_at=document.uploaded_at,
            owner=(owner_name or owner_email) if with_owner else None,
            pending_fields=int(n or 0),
        )
        if invoice is not None:
            row.issue_date = invoice.issue_date
            row.due_date = invoice.due_date
            row.invoice_number = _text(invoice.invoice_number)
            row.vendor_name = _text(invoice.vendor_name)
            row.vendor_canonical = _text(invoice.vendor_canonical)
            row.category = invoice.category
            row.vendor_tax_id = _text(invoice.vendor_tax_id)
            row.buyer_name = _text(invoice.buyer_name)
            row.buyer_tax_id = _text(invoice.buyer_tax_id)
            row.currency = (_text(invoice.currency) or "").upper() or None
            row.subtotal = _num(invoice.subtotal)
            row.tax_amount = _num(invoice.tax_amount)
            row.total = _num(invoice.total)
            row.line_items = [i for i in (invoice.line_items or []) if isinstance(i, dict)]
        rows.append(row)
    # Lo mas reciente arriba; lo que no trae fecha, al final por fecha de subida.
    rows.sort(
        key=lambda r: (r.issue_date is not None, r.issue_date or date.min, r.uploaded_at),
        reverse=True,
    )
    return rows


def _main_currency(rows: list[Row]) -> str:
    counts = Counter(r.currency for r in rows if r.currency and r.total is not None)
    return counts.most_common(1)[0][0] if counts else "USD"


def _fecha_larga(d: date, lang: str) -> str:
    if lang == "en":
        return f"{MONTHS[d.month - 1]} {d.day}, {d.year}"
    return f"{d.day} de {MESES[d.month - 1]} de {d.year}"


def _n(count: int, noun: str) -> str:
    """Cantidad y sustantivo en ingles: "1 invoice", "3 invoices"."""
    return f"{count} {noun}" if count == 1 else f"{count} {noun}s"


def _short(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1].rstrip(" ,.") + "…"


def _mes(d: date, lang: str) -> str:
    if lang == "en":
        return f"{MONTHS[d.month - 1][:3]} {d.year}"
    return f"{MESES[d.month - 1].capitalize()} {d.year}"


class Formats:
    """Todos los formatos en un lugar: el libro se ve igual en cada hoja."""

    def __init__(self, wb: xlsxwriter.Workbook, currency: str):
        def f(**props):
            return wb.add_format({"font_name": FUENTE, "font_color": TINTA, **props})

        money = f'"{currency}" #,##0.00'
        self.money_fmt = money
        self.title = f(bold=True, font_size=22)
        self.subtitle = f(font_size=11, font_color=GRIS)
        self.section = f(bold=True, font_size=13, bottom=2, bottom_color=TINTA)
        self.note = f(font_size=9, font_color=GRIS, text_wrap=True, valign="top")
        self.mark = f(bg_color=RESALTADOR)

        card = {"bg_color": PAPEL, "left": 5, "left_color": COBALTO}
        self.card_label = f(**card, font_size=9, font_color=GRIS, bold=True, valign="bottom")
        self.card_value = f(**card, font_size=20, bold=True, num_format=money, align="left")
        self.card_int = f(**card, font_size=20, bold=True, num_format="#,##0", align="left")
        self.card_text = f(**card, font_size=12, bold=True, align="left", valign="vcenter")
        self.card_note = f(**card, font_size=9, font_color=GRIS, valign="top")
        card_hl = {"bg_color": RESALTADOR_LAVADO, "left": 5, "left_color": RESALTADOR}
        self.card_label_hl = f(
            **card_hl, font_size=9, font_color=ATENCION_TINTA, bold=True, valign="bottom"
        )
        self.card_int_hl = f(
            **card_hl, font_size=20, bold=True, num_format="#,##0", align="left"
        )
        self.card_note_hl = f(**card_hl, font_size=9, font_color=ATENCION_TINTA, valign="top")

        self.date = f(num_format="dd/mm/yyyy", align="left")
        self.month = f(num_format=_months_format("mmmm yyyy"), align="left")
        self.money = f(num_format="#,##0.00")
        self.money_cur = f(num_format=money)
        self.int = f(num_format="#,##0", align="center")
        self.pct = f(num_format="0.0%")
        self.delta = f(num_format='[Color10]▲ 0.0%;[Red]▼ 0.0%;"–"')
        self.text = f()
        self.wrap = f(text_wrap=True, valign="top")
        self.center = f(align="center")
        self.muted = f(font_color=GRIS)
        self.link = wb.add_format({"font_name": FUENTE, "font_color": COBALTO, "underline": 1})

        self.st_ok = wb.add_format(
            {"bg_color": VERIFICADO_LAVADO, "font_color": VERIFICADO, "bold": True}
        )
        self.st_review = wb.add_format(
            {"bg_color": RESALTADOR_LAVADO, "font_color": ATENCION_TINTA, "bold": True}
        )
        self.st_fail = wb.add_format(
            {"bg_color": ROJO_LAVADO, "font_color": ROJO, "bold": True}
        )
        self.st_busy = wb.add_format({"bg_color": COBALTO_LAVADO, "font_color": COBALTO})
        self.pending_cell = wb.add_format(
            {"bg_color": RESALTADOR_LAVADO, "font_color": ATENCION_TINTA, "bold": True}
        )
        self.header = wb.add_format(
            {
                "font_name": FUENTE,
                "bold": True,
                "font_color": "#FFFFFF",
                "bg_color": TINTA,
                "valign": "vcenter",
                "text_wrap": True,
                "border": 1,
                "border_color": TINTA,
            }
        )
        self.band = wb.add_format({"bg_color": PAPEL})


def _table_style_columns(
    columns: list[tuple[str, int, object]], header_fmt, labels: Labels, total_fn=None
) -> list[dict]:
    out = []
    for key, _width, fmt in columns:
        col = {"header": labels.col(key), "format": fmt, "header_format": header_fmt}
        if total_fn:
            col.update(total_fn(key))
        out.append(col)
    return out


def build_workbook(
    rows: list[Row],
    *,
    owner_label: str,
    with_owner: bool,
    today: date | None = None,
) -> bytes:
    today = today or datetime.now(UTC).date()
    labels = _labels()
    currency = _main_currency(rows)
    buffer = io.BytesIO()
    wb = xlsxwriter.Workbook(buffer, {"in_memory": True, "strings_to_urls": False})
    wb.set_properties(
        {
            "title": tr("Reporte de facturas", "Invoice report"),
            "subject": tr("Facturas leídas por DocuFlow", "Invoices read by DocuFlow"),
            "author": "DocuFlow",
            "company": "DocuFlow",
            "comments": tr("Generado el ", "Generated on ") + _fecha_larga(today, labels.lang),
        }
    )
    fmt = Formats(wb, currency)

    # El orden de creacion es el orden de las pestañas.
    ws_summary = wb.add_worksheet(labels.summary)
    ws_invoices = wb.add_worksheet(labels.invoices)
    ws_months = wb.add_worksheet(labels.by_month)
    ws_vendors = wb.add_worksheet(labels.by_vendor)
    ws_categories = wb.add_worksheet(labels.by_category)
    has_lines = any(r.line_items for r in rows)
    ws_lines = wb.add_worksheet(labels.lines) if has_lines else None

    ws_summary.set_tab_color(COBALTO)
    ws_invoices.set_tab_color(TINTA)
    for ws in (ws_months, ws_vendors, ws_categories, ws_lines):
        if ws is not None:
            ws.set_tab_color(RESALTADOR)

    refs = _write_invoices(ws_invoices, rows, fmt, currency, with_owner, labels)
    months = _write_months(ws_months, rows, fmt, currency, refs)
    vendors = _write_vendors(ws_vendors, rows, fmt, currency, refs)
    cats = _write_categories(ws_categories, rows, fmt, currency, refs)
    if ws_lines is not None:
        _write_lines(ws_lines, rows, fmt, labels)
    _write_summary(
        wb,
        ws_summary,
        rows,
        fmt,
        currency,
        refs,
        months,
        vendors,
        cats,
        owner_label=owner_label,
        today=today,
    )
    ws_summary.activate()
    wb.close()
    return buffer.getvalue()


@dataclass
class InvoiceRefs:
    """Rangos absolutos de la hoja Facturas, para las formulas del resumen."""

    first: int  # fila de Excel (1-based) del primer dato
    last: int
    col: dict[str, str]  # clave de _COLUMNS -> letra de la columna
    labels: Labels

    def rng(self, key: str) -> str:
        c = self.col[key]
        return f"{self.labels.invoices}!${c}${self.first}:${c}${self.last}"


def _write_invoices(
    ws, rows: list[Row], fmt: Formats, currency: str, with_owner: bool, labels: Labels
) -> InvoiceRefs:
    # (clave, ancho, formato); el encabezado sale de labels.col(clave).
    columns: list[tuple[str, int, object]] = [
        ("date", 12, fmt.date),
        ("number", 20, fmt.text),
        ("vendor", 32, fmt.text),
        ("category", 24, fmt.text),
        ("vendor_tax_id", 18, fmt.text),
        ("buyer", 26, fmt.text),
        ("buyer_tax_id", 18, fmt.text),
        ("currency", 9, fmt.center),
        ("subtotal", 13, fmt.money),
        ("tax", 12, fmt.money),
        ("total", 14, fmt.money),
        ("status", 15, fmt.text),
        ("pending", 11, fmt.int),
        ("due", 12, fmt.date),
        ("read_name", 32, fmt.muted),
        ("file", 34, fmt.text),
        ("uploaded", 12, fmt.date),
    ]
    if with_owner:
        columns.append(("owner", 22, fmt.text))
    keys = [c[0] for c in columns]
    col = {k: xl_col_to_name(i) for i, k in enumerate(keys)}

    header_row = 0
    first = header_row + 1  # 0-based
    single_currency = len({r.currency or currency for r in rows if r.total is not None}) <= 1

    for i, (_, width, _f) in enumerate(columns):
        ws.set_column(i, i, width)
    ws.set_row(header_row, 30)

    for r_i, r in enumerate(rows, start=first):
        values = {
            "date": r.issue_date,
            "number": r.invoice_number,
            "vendor": r.vendor,
            "category": r.category_label(labels),
            "vendor_tax_id": r.vendor_tax_id,
            "buyer": r.buyer_name,
            "buyer_tax_id": r.buyer_tax_id,
            "currency": r.currency,
            "subtotal": r.subtotal,
            "tax": r.tax_amount,
            "total": r.total,
            "status": labels.status.get(r.state, r.state),
            "pending": r.pending_fields or None,
            "due": r.due_date,
            "read_name": r.vendor_name,
            "uploaded": r.uploaded_at.date() if r.uploaded_at else None,
            "owner": r.owner,
        }
        for c_i, (key, _w, cell_fmt) in enumerate(columns):
            if key == "file":
                url = f"{settings.frontend_url.rstrip('/')}/documents/{r.document_id}"
                ws.write_url(
                    r_i,
                    c_i,
                    url,
                    fmt.link,
                    string=r.filename[:250],
                    tip=tr("Abrir en DocuFlow", "Open in DocuFlow"),
                )
                continue
            value = values[key]
            if value is None:
                ws.write_blank(r_i, c_i, None, cell_fmt)
            elif isinstance(value, date):
                ws.write_datetime(
                    r_i, c_i, datetime(value.year, value.month, value.day), cell_fmt
                )
            else:
                ws.write(r_i, c_i, value, cell_fmt)

    last = first + max(len(rows), 1) - 1
    sums = {
        key: sum(getattr(r, attr) or 0 for r in rows)
        for key, attr in (("subtotal", "subtotal"), ("tax", "tax_amount"), ("total", "total"))
    }

    def total_for(key: str) -> dict:
        if key == "date":
            return {"total_string": "Total"}
        if key == "number":
            return {"total_function": "count", "total_value": len(rows)}
        if key in sums and single_currency:
            return {"total_function": "sum", "total_value": sums[key]}
        if key == "pending":
            return {
                "total_function": "sum",
                "total_value": sum(r.pending_fields for r in rows),
            }
        return {}

    ws.add_table(
        header_row,
        0,
        last + 1,
        len(columns) - 1,
        {
            "name": labels.invoices,
            "style": "Table Style Medium 2",
            "total_row": True,
            "columns": _table_style_columns(columns, fmt.header, labels, total_for),
            "autofilter": True,
        },
    )

    status_col = keys.index("status")
    data = (first, status_col, last, status_col)
    for state, f in (
        ("verified", fmt.st_ok),
        ("review", fmt.st_review),
        ("failed", fmt.st_fail),
        ("reading", fmt.st_busy),
    ):
        text = labels.status[state]
        ws.conditional_format(
            *data, {"type": "cell", "criteria": "==", "value": f'"{text}"', "format": f}
        )
    pend = keys.index("pending")
    ws.conditional_format(
        first,
        pend,
        last,
        pend,
        {"type": "cell", "criteria": ">", "value": 0, "format": fmt.pending_cell},
    )
    total_col = keys.index("total")
    ws.conditional_format(
        first,
        total_col,
        last,
        total_col,
        {
            "type": "data_bar",
            "bar_color": COBALTO,
            "bar_solid": False,
            "data_bar_2010": True,
            "bar_no_border": True,
        },
    )
    _bands(ws, first, last, len(columns) - 1, fmt)
    ws.freeze_panes(1, 3)
    ws.set_landscape()
    ws.fit_to_pages(1, 0)
    ws.repeat_rows(0)
    ws.set_footer(tr("&L&8DocuFlow&R&8Página &P de &N", "&L&8DocuFlow&R&8Page &P of &N"))
    if not single_currency:
        ws.write_comment(
            xl_rowcol_to_cell(header_row, total_col),
            tr(
                "Hay facturas en varias monedas: la fila de total no las suma juntas.",
                "There are invoices in several currencies: the total row doesn't add "
                "them together.",
            ),
        )
    return InvoiceRefs(first=first + 1, last=last + 1, col=col, labels=labels)


def _criteria_ok(name: str) -> bool:
    return len(name) <= 200 and not (_WILDCARDS & set(name))


@dataclass
class MonthSummary:
    first: int  # fila 0-based del primer mes
    last: int
    values: list[tuple[date, int, float]]  # mes, facturas, total


def _write_months(
    ws, rows: list[Row], fmt: Formats, currency: str, refs: InvoiceRefs
) -> MonthSummary:
    """Totales por mes en la moneda principal, sin saltarse meses vacios:
    un mes en cero es un dato, y el grafico tiene que mostrar el hueco."""
    ws.hide_gridlines(2)
    labels = refs.labels
    ws.write(0, 0, tr("Gasto por mes", "Spending by month"), fmt.title)
    ws.write(
        1,
        0,
        tr(
            f"Facturas con fecha, en {currency}. Se recalcula si editas la hoja Facturas.",
            f"Dated invoices, in {currency}. Recalculates if you edit the "
            f"{labels.invoices} sheet.",
        ),
        fmt.subtitle,
    )

    buckets: dict[date, list[Row]] = defaultdict(list)
    for r in rows:
        if r.issue_date and r.total is not None and (r.currency or currency) == currency:
            buckets[r.issue_date.replace(day=1)].append(r)

    months: list[date] = []
    if buckets:
        cur, end = min(buckets), max(buckets)
        while cur <= end:
            months.append(cur)
            cur = date(cur.year + cur.month // 12, cur.month % 12 + 1, 1)

    headers = [
        tr("Mes", "Month"),
        tr("Facturas", "Invoices"),
        labels.col("subtotal"),
        labels.col("tax"),
        labels.col("total"),
        tr("vs. mes anterior", "vs. previous month"),
    ]
    widths = [18, 11, 15, 14, 16, 17]
    for i, w in enumerate(widths):
        ws.set_column(i, i, w)
    header_row = 3
    first = header_row + 1
    cur_crit = f'"{currency}"'
    values: list[tuple[date, int, float]] = []

    def sumifs(target: str, row_excel: int) -> str:
        a = f"$A{row_excel}"
        return (
            f"SUMIFS({refs.rng(target)},{refs.rng('currency')},{cur_crit},"
            f'{refs.rng("date")},">="&{a},{refs.rng("date")},"<"&EDATE({a},1))'
        )

    for i, m in enumerate(months):
        r0 = first + i
        rx = r0 + 1
        group = buckets.get(m, [])
        count = len(group)
        sub = sum(r.subtotal or 0 for r in group)
        tax = sum(r.tax_amount or 0 for r in group)
        tot = sum(r.total or 0 for r in group)
        values.append((m, count, tot))
        ws.write_datetime(r0, 0, datetime(m.year, m.month, 1), fmt.month)
        ws.write_formula(
            r0,
            1,
            f'=COUNTIFS({refs.rng("currency")},{cur_crit},{refs.rng("date")},">="&$A{rx},'
            f'{refs.rng("date")},"<"&EDATE($A{rx},1),{refs.rng("total")},"<>")',
            fmt.int,
            count,
        )
        ws.write_formula(r0, 2, "=" + sumifs("subtotal", rx), fmt.money, sub)
        ws.write_formula(r0, 3, "=" + sumifs("tax", rx), fmt.money, tax)
        ws.write_formula(r0, 4, "=" + sumifs("total", rx), fmt.money, tot)
        if i == 0:
            ws.write_blank(r0, 5, None, fmt.delta)
        else:
            prev = values[i - 1][2]
            cached = (tot - prev) / prev if prev else 0
            ws.write_formula(
                r0,
                5,
                f'=IF(E{rx - 1}=0,"",E{rx}/E{rx - 1}-1)',
                fmt.delta,
                cached if prev else "",
            )

    last = first + max(len(months), 1) - 1
    if months:
        ws.add_table(
            header_row,
            0,
            last + 1,
            len(headers) - 1,
            {
                "name": tr("PorMes", "ByMonth"),
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {
                        "header": headers[0],
                        "total_string": "Total",
                        "header_format": fmt.header,
                    },
                    {
                        "header": headers[1],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "total_value": sum(v[1] for v in values),
                        "format": fmt.int,
                    },
                    {
                        "header": headers[2],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(
                            r.subtotal or 0 for g in buckets.values() for r in g
                        ),
                    },
                    {
                        "header": headers[3],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(
                            r.tax_amount or 0 for g in buckets.values() for r in g
                        ),
                    },
                    {
                        "header": headers[4],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(v[2] for v in values),
                    },
                    {
                        "header": headers[5],
                        "header_format": fmt.header,
                        "format": fmt.delta,
                    },
                ],
            },
        )
        ws.conditional_format(
            first,
            4,
            last,
            4,
            {
                "type": "data_bar",
                "bar_color": COBALTO,
                "bar_solid": False,
                "data_bar_2010": True,
                "bar_no_border": True,
            },
        )
        ws.conditional_format(
            first, 4, last, 4, {"type": "top", "value": 1, "format": fmt.mark}
        )
        _bands(ws, first, last, len(headers) - 1, fmt)
        ws.set_row(header_row, 24)
        ws.freeze_panes(header_row + 1, 0)
        ws.fit_to_pages(1, 0)
    else:
        ws.write(
            header_row,
            0,
            tr(
                "Todavía no hay facturas con fecha y total.",
                "There are no invoices with a date and total yet.",
            ),
            fmt.muted,
        )
    return MonthSummary(first=first, last=last, values=values)


@dataclass
class VendorSummary:
    first: int
    last: int
    values: list[tuple[str, int, float]]


def _sorted_note(currency: str, labels: Labels) -> str:
    return tr(
        f"En {currency}, de mayor a menor. Se recalcula si editas la hoja Facturas.",
        f"In {currency}, highest first. Recalculates if you edit the {labels.invoices} sheet.",
    )


def _write_vendors(
    ws, rows: list[Row], fmt: Formats, currency: str, refs: InvoiceRefs
) -> VendorSummary:
    ws.hide_gridlines(2)
    labels = refs.labels
    ws.write(0, 0, tr("Gasto por proveedor", "Spending by vendor"), fmt.title)
    ws.write(1, 0, _sorted_note(currency, labels), fmt.subtitle)

    # Por el nombre unificado y sin distinguir mayusculas, como compara
    # SUMIFS. Se muestra la forma mas comun del nombre.
    groups: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        if r.vendor and r.total is not None and (r.currency or currency) == currency:
            groups[r.vendor.casefold()].append(r)
    grand = sum(r.total or 0 for g in groups.values() for r in g)
    ordered = sorted(groups.values(), key=lambda g: sum(r.total or 0 for r in g), reverse=True)

    headers = [
        labels.col("vendor"),
        tr("NIT", "Tax ID (NIT)"),
        tr("Facturas", "Invoices"),
        labels.col("total"),
        tr("% del gasto", "% of spending"),
        tr("Promedio", "Average"),
        tr("Última factura", "Latest invoice"),
    ]
    widths = [36, 18, 11, 16, 13, 14, 16]
    for i, w in enumerate(widths):
        ws.set_column(i, i, w)
    header_row = 3
    first = header_row + 1
    cur_crit = f'"{currency}"'
    values: list[tuple[str, int, float]] = []
    last_excel = first + max(len(ordered), 1)  # fila de Excel del ultimo dato

    for i, group in enumerate(ordered):
        r0 = first + i
        rx = r0 + 1
        name = Counter(r.vendor for r in group).most_common(1)[0][0]
        tax_id = Counter(r.vendor_tax_id for r in group if r.vendor_tax_id).most_common(1)
        count = len(group)
        total = sum(r.total or 0 for r in group)
        dates = [r.issue_date for r in group if r.issue_date]
        values.append((name, count, total))
        ws.write_string(r0, 0, name, fmt.text)
        ws.write(r0, 1, tax_id[0][0] if tax_id else "", fmt.muted)
        if _criteria_ok(name):
            ws.write_formula(
                r0,
                2,
                f'=COUNTIFS({refs.rng("vendor")},"="&$A{rx},{refs.rng("currency")},{cur_crit},{refs.rng("total")},"<>")',
                fmt.int,
                count,
            )
            ws.write_formula(
                r0,
                3,
                f'=SUMIFS({refs.rng("total")},{refs.rng("vendor")},"="&$A{rx},{refs.rng("currency")},{cur_crit})',
                fmt.money,
                total,
            )
        else:
            ws.write_number(r0, 2, count, fmt.int)
            ws.write_number(r0, 3, total, fmt.money)
        ws.write_formula(
            r0,
            4,
            f"=IFERROR(D{rx}/SUM($D${first + 1}:$D${last_excel}),0)",
            fmt.pct,
            total / grand if grand else 0,
        )
        ws.write_formula(
            r0, 5, f"=IFERROR(D{rx}/C{rx},0)", fmt.money, total / count if count else 0
        )
        if dates:
            d = max(dates)
            ws.write_datetime(r0, 6, datetime(d.year, d.month, d.day), fmt.date)
        else:
            ws.write_blank(r0, 6, None, fmt.date)

    last = first + max(len(ordered), 1) - 1
    if ordered:
        ws.add_table(
            header_row,
            0,
            last + 1,
            len(headers) - 1,
            {
                "name": tr("PorProveedor", "ByVendor"),
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {
                        "header": headers[0],
                        "total_string": "Total",
                        "header_format": fmt.header,
                    },
                    {"header": headers[1], "header_format": fmt.header},
                    {
                        "header": headers[2],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.int,
                        "total_value": sum(v[1] for v in values),
                    },
                    {
                        "header": headers[3],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": grand,
                    },
                    {"header": headers[4], "header_format": fmt.header, "format": fmt.pct},
                    {"header": headers[5], "header_format": fmt.header, "format": fmt.money},
                    {
                        "header": headers[6],
                        "header_format": fmt.header,
                        "format": fmt.date,
                    },
                ],
            },
        )
        ws.conditional_format(
            first,
            4,
            last,
            4,
            {
                "type": "data_bar",
                "bar_color": RESALTADOR,
                "bar_solid": True,
                "data_bar_2010": True,
                "bar_no_border": True,
                "min_type": "num",
                "min_value": 0,
                "max_type": "num",
                "max_value": 1,
            },
        )
        _bands(ws, first, last, len(headers) - 1, fmt)
        ws.set_row(header_row, 24)
        ws.freeze_panes(header_row + 1, 1)
        ws.fit_to_pages(1, 0)
    else:
        ws.write(
            header_row,
            0,
            tr(
                "Todavía no hay facturas con proveedor y total.",
                "There are no invoices with a vendor and total yet.",
            ),
            fmt.muted,
        )
    return VendorSummary(first=first, last=last, values=values)


@dataclass
class CategorySummary:
    first: int
    last: int
    values: list[tuple[str, int, float]]  # categoria, facturas, total
    # Hay al menos una factura clasificada: sin eso el grafico no dice nada.
    classified: bool


def _write_categories(
    ws, rows: list[Row], fmt: Formats, currency: str, refs: InvoiceRefs
) -> CategorySummary:
    ws.hide_gridlines(2)
    labels = refs.labels
    ws.write(0, 0, tr("Gasto por categoría", "Spending by category"), fmt.title)
    ws.write(1, 0, _sorted_note(currency, labels), fmt.subtitle)

    groups: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        label = r.category_label(labels)
        if label and r.total is not None and (r.currency or currency) == currency:
            groups[label].append(r)
    grand = sum(r.total or 0 for g in groups.values() for r in g)
    # Mayor gasto primero; "Sin clasificar" siempre al final.
    ordered = sorted(
        groups.items(),
        key=lambda kv: (
            kv[0] == labels.unclassified,
            -sum(r.total or 0 for r in kv[1]),
            kv[0],
        ),
    )

    headers = [
        labels.col("category"),
        tr("Facturas", "Invoices"),
        labels.col("total"),
        tr("% del gasto", "% of spending"),
        tr("Promedio", "Average"),
    ]
    widths = [30, 11, 16, 13, 14]
    for i, w in enumerate(widths):
        ws.set_column(i, i, w)
    header_row = 3
    first = header_row + 1
    cur_crit = f'"{currency}"'
    values: list[tuple[str, int, float]] = []
    last_excel = first + max(len(ordered), 1)

    for i, (name, group) in enumerate(ordered):
        r0 = first + i
        rx = r0 + 1
        count = len(group)
        total = sum(r.total or 0 for r in group)
        values.append((name, count, total))
        ws.write_string(r0, 0, name, fmt.text)
        ws.write_formula(
            r0,
            1,
            f'=COUNTIFS({refs.rng("category")},"="&$A{rx},{refs.rng("currency")},{cur_crit},{refs.rng("total")},"<>")',
            fmt.int,
            count,
        )
        ws.write_formula(
            r0,
            2,
            f'=SUMIFS({refs.rng("total")},{refs.rng("category")},"="&$A{rx},{refs.rng("currency")},{cur_crit})',
            fmt.money,
            total,
        )
        ws.write_formula(
            r0,
            3,
            f"=IFERROR(C{rx}/SUM($C${first + 1}:$C${last_excel}),0)",
            fmt.pct,
            total / grand if grand else 0,
        )
        ws.write_formula(
            r0, 4, f"=IFERROR(C{rx}/B{rx},0)", fmt.money, total / count if count else 0
        )

    last = first + max(len(ordered), 1) - 1
    if ordered:
        ws.add_table(
            header_row,
            0,
            last + 1,
            len(headers) - 1,
            {
                "name": tr("PorCategoria", "ByCategory"),
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {
                        "header": headers[0],
                        "total_string": "Total",
                        "header_format": fmt.header,
                    },
                    {
                        "header": headers[1],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.int,
                        "total_value": sum(v[1] for v in values),
                    },
                    {
                        "header": headers[2],
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": grand,
                    },
                    {"header": headers[3], "header_format": fmt.header, "format": fmt.pct},
                    {"header": headers[4], "header_format": fmt.header, "format": fmt.money},
                ],
            },
        )
        ws.conditional_format(
            first,
            3,
            last,
            3,
            {
                "type": "data_bar",
                "bar_color": RESALTADOR,
                "bar_solid": True,
                "data_bar_2010": True,
                "bar_no_border": True,
                "min_type": "num",
                "min_value": 0,
                "max_type": "num",
                "max_value": 1,
            },
        )
        _bands(ws, first, last, len(headers) - 1, fmt)
        ws.set_row(header_row, 24)
        ws.freeze_panes(header_row + 1, 1)
        ws.fit_to_pages(1, 0)
    else:
        ws.write(
            header_row,
            0,
            tr(
                "Todavía no hay facturas con total.", "There are no invoices with a total yet."
            ),
            fmt.muted,
        )
    classified = any(name != labels.unclassified for name, _c, _t in values)
    return CategorySummary(first=first, last=last, values=values, classified=classified)


def _write_lines(ws, rows: list[Row], fmt: Formats, labels: Labels) -> None:
    columns = [
        ("date", 12, fmt.date),
        ("vendor", 30, fmt.text),
        ("number", 18, fmt.text),
        ("description", 48, fmt.wrap),
        ("quantity", 10, fmt.int),
        ("unit_price", 15, fmt.money),
        ("amount", 14, fmt.money),
        ("currency", 9, fmt.center),
    ]
    for i, (_h, w, _f) in enumerate(columns):
        ws.set_column(i, i, w)
    r0 = 1
    amount_total = 0.0
    for r in rows:
        for item in r.line_items:
            amount = _num(item.get("amount"))
            amount_total += amount or 0
            vals = [
                r.issue_date,
                r.vendor,
                r.invoice_number,
                _text(item.get("description")),
                _num(item.get("quantity")),
                _num(item.get("unit_price")),
                amount,
                r.currency,
            ]
            for c, (v, (_h, _w, f)) in enumerate(zip(vals, columns, strict=True)):
                if v is None:
                    ws.write_blank(r0, c, None, f)
                elif isinstance(v, date):
                    ws.write_datetime(r0, c, datetime(v.year, v.month, v.day), f)
                else:
                    ws.write(r0, c, v, f)
            r0 += 1
    ws.add_table(
        0,
        0,
        r0,
        len(columns) - 1,
        {
            "name": tr("Detalle", "LineItems"),
            "style": "Table Style Medium 2",
            "total_row": True,
            "columns": [
                {
                    "header": labels.col(key),
                    "format": f,
                    "header_format": fmt.header,
                    **(
                        {"total_string": "Total"}
                        if key == "date"
                        else {"total_function": "sum", "total_value": amount_total}
                        if key == "amount"
                        else {}
                    ),
                }
                for key, _w, f in columns
            ],
        },
    )
    _bands(ws, 1, max(r0 - 1, 1), len(columns) - 1, fmt)
    ws.set_row(0, 24)
    ws.freeze_panes(1, 0)
    ws.set_landscape()
    ws.fit_to_pages(1, 0)


def _bands(ws, first: int, last: int, last_col: int, fmt: Formats) -> None:
    """Filas alternas en papel. Formato condicional y no estilo de tabla:
    asi se ven igual en Excel, Numbers, LibreOffice y Google Sheets."""
    ws.conditional_format(
        first,
        0,
        last,
        last_col,
        {"type": "formula", "criteria": "=MOD(ROW(),2)=0", "format": fmt.band},
    )


def _write_summary(
    wb,
    ws,
    rows: list[Row],
    fmt: Formats,
    currency: str,
    refs: InvoiceRefs,
    months: MonthSummary,
    vendors: VendorSummary,
    cats: CategorySummary,
    *,
    owner_label: str,
    today: date,
) -> None:
    labels = refs.labels
    lang = labels.lang
    ws.hide_gridlines(2)
    ws.set_column(0, 0, 2)
    ws.set_column(1, 12, 11.5)
    ws.set_column(13, 13, 2)

    ws.set_row(1, 34)
    ws.merge_range(1, 1, 1, 12, tr("Reporte de facturas", "Invoice report"), fmt.title)
    with_total = [
        r for r in rows if r.total is not None and (r.currency or currency) == currency
    ]
    ws.merge_range(
        2,
        1,
        2,
        12,
        tr(
            f"{owner_label} · {len(rows)} {'documento' if len(rows) == 1 else 'documentos'} · "
            f"generado por DocuFlow el {_fecha_larga(today, lang)}",
            f"{owner_label} · {len(rows)} {'document' if len(rows) == 1 else 'documents'} · "
            f"generated by DocuFlow on {_fecha_larga(today, lang)}",
        ),
        fmt.subtitle,
    )
    # Subrayado amarillo bajo el titulo: el marcatextos de la marca.
    ws.set_row(3, 4)
    ws.merge_range(3, 1, 3, 3, "", fmt.mark)

    total = sum(r.total or 0 for r in with_total)
    tax = sum(r.tax_amount or 0 for r in with_total)
    pending_docs = sum(1 for r in rows if r.state == "review")
    money_rng = refs.rng("total")
    cur_rng = refs.rng("currency")
    crit = f'"{currency}"'

    top_month = max(months.values, key=lambda v: v[2]) if months.values else None
    top_vendor = vendors.values[0] if vendors.values else None

    # Tarjetas: etiqueta / valor / nota, en bloques de 3 columnas.
    cards_row = 5
    ws.set_row(cards_row, 20)
    ws.set_row(cards_row + 1, 34)
    ws.set_row(cards_row + 2, 22)

    def card(
        col: int,
        label: str,
        value,
        value_fmt,
        note: str,
        formula: str | None = None,
        hl: bool = False,
    ):
        lf = fmt.card_label_hl if hl else fmt.card_label
        nf = fmt.card_note_hl if hl else fmt.card_note
        ws.merge_range(cards_row, col, cards_row, col + 2, label.upper(), lf)
        if formula:
            ws.merge_range(cards_row + 1, col, cards_row + 1, col + 2, "", value_fmt)
            ws.write_formula(cards_row + 1, col, formula, value_fmt, value)
        else:
            ws.merge_range(cards_row + 1, col, cards_row + 1, col + 2, value, value_fmt)
        ws.merge_range(cards_row + 2, col, cards_row + 2, col + 2, note, nf)

    card(
        1,
        tr("Gasto total", "Total spending"),
        total,
        fmt.card_value,
        tr(
            f"{len(with_total)} facturas con total",
            f"{_n(len(with_total), 'invoice')} with a total",
        ),
        f"=SUMIFS({money_rng},{cur_rng},{crit})",
    )
    card(
        4,
        tr("IVA pagado", "VAT paid"),
        tax,
        fmt.card_value,
        tr(f"{(tax / total):.1%} del gasto", f"{(tax / total):.1%} of spending")
        if total
        else tr("Sin datos de IVA", "No VAT data"),
        f"=SUMIFS({refs.rng('tax')},{cur_rng},{crit})",
    )
    card(
        7,
        tr("Promedio por factura", "Average per invoice"),
        total / len(with_total) if with_total else 0,
        fmt.card_value,
        tr("Mayor: ", "Highest: ")
        + f"{currency} {max((r.total or 0) for r in with_total):,.2f}"
        if with_total
        else "—",
        f"=IFERROR(AVERAGEIFS({money_rng},{cur_rng},{crit}),0)",
    )
    card(
        10,
        labels.status["review"],
        pending_docs,
        fmt.card_int_hl if pending_docs else fmt.card_int,
        tr("Facturas con datos dudosos", "Invoices with doubtful data")
        if pending_docs
        else tr("Todo verificado", "All verified"),
        f'=COUNTIF({refs.rng("status")},"{labels.status["review"]}")',
        hl=bool(pending_docs),
    )

    # Segunda fila de tarjetas: lo que alguien preguntaria primero.
    cards_row = 9
    ws.set_row(cards_row, 20)
    ws.set_row(cards_row + 1, 30)
    ws.set_row(cards_row + 2, 22)
    card(
        1,
        tr("Mes más alto", "Highest month"),
        _mes(top_month[0], lang) if top_month else "—",
        fmt.card_text,
        tr(
            f"{currency} {top_month[2]:,.2f} en {top_month[1]} facturas",
            f"{currency} {top_month[2]:,.2f} in {_n(top_month[1], 'invoice')}",
        )
        if top_month
        else tr("Sin fechas todavía", "No dates yet"),
    )
    card(
        4,
        tr("Proveedor principal", "Top vendor"),
        (_short(top_vendor[0], 30) if top_vendor else "—"),
        fmt.card_text,
        f"{currency} {top_vendor[2]:,.2f} · {top_vendor[2] / total:.0%} "
        + tr("del gasto", "of spending")
        if top_vendor and total
        else "—",
    )
    dated = [r.issue_date for r in rows if r.issue_date]
    card(
        7,
        tr("Periodo", "Period"),
        f"{_mes(min(dated), lang)} – {_mes(max(dated), lang)}" if dated else "—",
        fmt.card_text,
        tr(f"{len(months.values)} meses", f"{_n(len(months.values), 'month')}")
        if dated
        else tr("Sin fechas todavía", "No dates yet"),
    )
    card(
        10,
        tr("Proveedores", "Vendors"),
        len(vendors.values),
        fmt.card_int,
        tr("distintos", "distinct"),
    )

    # Graficos. Tamaños en pixeles; cada columna mide ~85 px con ancho 11.5.
    width = 12 * 85
    row = 13
    ws.merge_range(row, 1, row, 12, tr("Gasto por mes", "Spending by month"), fmt.section)
    if months.values:
        chart = wb.add_chart({"type": "column"})
        peak = max(range(len(months.values)), key=lambda i: months.values[i][2])
        chart.add_series(
            {
                "name": f"Total ({currency})",
                "categories": [labels.by_month, months.first, 0, months.last, 0],
                "values": [labels.by_month, months.first, 4, months.last, 4],
                "fill": {"color": COBALTO},
                "border": {"none": True},
                "gap": 60,
                "points": [None] * peak
                + [{"fill": {"color": RESALTADOR}, "border": {"color": ATENCION_TINTA}}],
                "data_labels": {
                    "value": True,
                    "num_format": "#,##0",
                    "font": {"size": 8, "color": GRIS},
                }
                if len(months.values) <= 12
                else {},
            }
        )
        _style_chart(chart, currency)
        chart.set_x_axis(
            {
                "num_format": _months_format("mmm yy"),
                "date_axis": False,
                "num_font": {"color": GRIS, "size": 9},
                "line": {"color": LINEA},
                "major_tick_mark": "none",
            }
        )
        chart.set_legend({"none": True})
        chart.set_size({"width": width, "height": 320})
        ws.insert_chart(
            row + 1, 1, chart, {"x_offset": 0, "y_offset": 8, "object_position": 1}
        )
    else:
        ws.write(
            row + 1,
            1,
            tr(
                "Aparece cuando haya facturas con fecha y total.",
                "Shows up once there are invoices with a date and total.",
            ),
            fmt.muted,
        )

    row = 32
    ws.merge_range(row, 1, row, 7, tr("Principales proveedores", "Top vendors"), fmt.section)
    ws.merge_range(row, 8, row, 12, tr("Estado de revisión", "Review status"), fmt.section)
    if vendors.values:
        n = min(TOP_VENDORS_CHART, len(vendors.values))
        bar = wb.add_chart({"type": "bar"})
        bar.add_series(
            {
                "name": f"Total ({currency})",
                "categories": [labels.by_vendor, vendors.first, 0, vendors.first + n - 1, 0],
                "values": [labels.by_vendor, vendors.first, 3, vendors.first + n - 1, 3],
                "fill": {"color": COBALTO},
                "border": {"none": True},
                "gap": 50,
                "points": [
                    {"fill": {"color": RESALTADOR}, "border": {"color": ATENCION_TINTA}}
                ],
                "data_labels": {
                    "value": True,
                    "num_format": "#,##0",
                    "font": {"size": 8, "color": GRIS},
                },
            }
        )
        _style_chart(bar, currency)
        bar.set_y_axis(
            {
                "reverse": True,
                "num_font": {"color": TINTA, "size": 9},
                "line": {"color": LINEA},
                "major_tick_mark": "none",
            }
        )
        bar.set_x_axis(
            {
                "num_format": "#,##0",
                "num_font": {"color": GRIS, "size": 8},
                "major_gridlines": {"visible": True, "line": {"color": LINEA}},
                "line": {"none": True},
            }
        )
        bar.set_legend({"none": True})
        bar.set_size({"width": 7 * 85 - 10, "height": 300})
        ws.insert_chart(row + 1, 1, bar, {"y_offset": 8, "object_position": 1})
    else:
        ws.write(
            row + 1,
            1,
            tr(
                "Aparece cuando haya proveedores con total.",
                "Shows up once there are vendors with a total.",
            ),
            fmt.muted,
        )

    # La dona lee de una tablita propia, a la derecha y fuera de la vista.
    counts = Counter(r.state for r in rows)
    order = [s for s in STATUS_COLOR if counts.get(s)]
    if order:
        helper_col = 16
        ws.write(row, helper_col, labels.col("status"), fmt.muted)
        ws.write(row, helper_col + 1, tr("Documentos", "Documents"), fmt.muted)
        for i, s in enumerate(order, start=1):
            ws.write(row + i, helper_col, labels.status[s], fmt.text)
            ws.write_formula(
                row + i,
                helper_col + 1,
                f"=COUNTIF({refs.rng('status')},Q{row + i + 1})",
                fmt.int,
                counts[s],
            )
        ws.set_column(helper_col, helper_col + 1, 14)
        dona = wb.add_chart({"type": "doughnut"})
        dona.add_series(
            {
                "name": labels.col("status"),
                "categories": [
                    labels.summary,
                    row + 1,
                    helper_col,
                    row + len(order),
                    helper_col,
                ],
                "values": [
                    labels.summary,
                    row + 1,
                    helper_col + 1,
                    row + len(order),
                    helper_col + 1,
                ],
                "points": [
                    {
                        "fill": {"color": STATUS_COLOR[s]},
                        "border": {"color": "#FFFFFF", "width": 1.5},
                    }
                    for s in order
                ],
                "data_labels": {
                    "value": True,
                    "font": {"size": 9, "bold": True, "color": "#FFFFFF"},
                },
            }
        )
        dona.set_hole_size(58)
        dona.set_title({"none": True})
        dona.set_legend({"position": "right", "font": {"size": 9, "color": TINTA}})
        dona.set_chartarea({"border": {"none": True}, "fill": {"color": "#FFFFFF"}})
        dona.set_size({"width": 5 * 85, "height": 300})
        ws.insert_chart(row + 1, 8, dona, {"y_offset": 8, "object_position": 1})

    # Gasto por categoria: solo si hay algo clasificado. Un grafico con una
    # sola barra de "Sin clasificar" no le dice nada a nadie.
    row = 51
    if cats.classified:
        n = min(TOP_CATEGORIES_CHART, len(cats.values))
        ws.merge_range(
            row, 1, row, 12, tr("Gasto por categoría", "Spending by category"), fmt.section
        )
        cat_bar = wb.add_chart({"type": "bar"})
        cat_bar.add_series(
            {
                "name": f"Total ({currency})",
                "categories": [labels.by_category, cats.first, 0, cats.first + n - 1, 0],
                "values": [labels.by_category, cats.first, 2, cats.first + n - 1, 2],
                "fill": {"color": COBALTO},
                "border": {"none": True},
                "gap": 45,
                "points": [
                    {"fill": {"color": RESALTADOR}, "border": {"color": ATENCION_TINTA}}
                    if i == 0
                    else {"fill": {"color": "#C9CCD6"}, "border": {"none": True}}
                    if name == labels.unclassified
                    else None
                    for i, (name, _c, _t) in enumerate(cats.values[:n])
                ],
                "data_labels": {
                    "value": True,
                    "num_format": "#,##0",
                    "font": {"size": 8, "color": GRIS},
                },
            }
        )
        _style_chart(cat_bar, currency)
        cat_bar.set_y_axis(
            {
                "reverse": True,
                "num_font": {"color": TINTA, "size": 9},
                "line": {"color": LINEA},
                "major_tick_mark": "none",
            }
        )
        cat_bar.set_x_axis(
            {
                "num_format": "#,##0",
                "num_font": {"color": GRIS, "size": 8},
                "major_gridlines": {"visible": True, "line": {"color": LINEA}},
                "line": {"none": True},
            }
        )
        cat_bar.set_legend({"none": True})
        height = 60 + 30 * n
        cat_bar.set_size({"width": width, "height": height})
        ws.insert_chart(row + 1, 1, cat_bar, {"y_offset": 8, "object_position": 1})
        # Filas de 20 px: deja el alto del grafico mas un respiro.
        row += 2 + (height + 8) // 20 + 1

    # Notas al pie.
    n_other = sum(
        1 for r in rows if r.total is not None and (r.currency or currency) != currency
    )
    notes = [
        tr(
            "Las cifras del resumen son fórmulas sobre la hoja Facturas: "
            "si corriges un dato ahí, todo se recalcula.",
            f"The summary figures are formulas over the {labels.invoices} sheet: "
            "if you fix a value there, everything recalculates.",
        ),
        tr(
            f"Solo se suman facturas en {currency}. ",
            f"Only invoices in {currency} are added up. ",
        )
        + (
            tr(
                f"{n_other} en otra moneda aparecen en Facturas pero no en los totales.",
                f"{n_other} in another currency appear in {labels.invoices} "
                "but not in the totals.",
            )
            if n_other
            else tr(
                "No hay facturas en otras monedas.",
                "There are no invoices in other currencies.",
            )
        ),
        tr(
            "“Por revisar” son facturas con algún dato que la IA no leyó con seguridad. "
            "Se confirman en DocuFlow.",
            "“To review” are invoices with some value the AI didn't read with confidence. "
            "They're confirmed in DocuFlow.",
        ),
        tr(
            "En la hoja Facturas, el nombre del archivo abre la factura original en DocuFlow.",
            f"In the {labels.invoices} sheet, the file name opens the original invoice "
            "in DocuFlow.",
        ),
    ]
    for i, text in enumerate(notes):
        ws.set_row(row + i, 15)
        ws.merge_range(row + i, 1, row + i, 12, f"•  {text}", fmt.note)

    ws.set_landscape()
    ws.set_paper(9)  # A4
    ws.fit_to_pages(1, 1)
    ws.print_area(0, 0, row + len(notes), 13)
    ws.set_footer("&L&8DocuFlow&R&8&D")


def _style_chart(chart, currency: str) -> None:
    chart.set_title({"none": True})
    chart.set_chartarea({"border": {"none": True}, "fill": {"color": "#FFFFFF"}})
    chart.set_plotarea({"fill": {"none": True}})
    chart.set_y_axis(
        {
            "num_format": "#,##0",
            "num_font": {"color": GRIS, "size": 9},
            "major_gridlines": {"visible": True, "line": {"color": LINEA}},
            "line": {"none": True},
            "name": currency,
            "name_font": {"size": 9, "color": GRIS, "bold": False},
            "min": 0,
        }
    )
