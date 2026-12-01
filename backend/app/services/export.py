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

STATUS = {
    "pending": "En cola",
    "ocr_running": "Leyendo",
    "extracting": "Leyendo",
    "embedding": "Leyendo",
    "needs_review": "Por revisar",
    "completed": "Verificada",
    "failed": "No se pudo leer",
}
STATUS_COLOR = {
    "Verificada": VERIFICADO,
    "Por revisar": RESALTADOR,
    "Leyendo": COBALTO,
    "En cola": "#9AA3C7",
    "No se pudo leer": ROJO,
}

MESES = (
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre"
).split()

TOP_VENDORS_CHART = 8
TOP_CATEGORIES_CHART = 8
# Criterios de SUMIFS: Excel trata * ? ~ como comodines y no acepta mas de
# 255 caracteres. Para esos nombres el valor va fijo, sin formula.
_WILDCARDS = set("*?~")


@dataclass
class Row:
    document_id: uuid.UUID
    filename: str
    status: str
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
    def vendor(self) -> str | None:
        return self.vendor_canonical or self.vendor_name

    @property
    def category_label(self) -> str | None:
        """Nombre de la categoria; "Sin clasificar" si hay factura sin categoria."""
        if self.category:
            return categories.label(self.category) or self.category
        if self.vendor_name or self.total is not None:
            return categories.UNCLASSIFIED_LABEL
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
            status=STATUS.get(document.status.value, document.status.value),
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


def _fecha_larga(d: date) -> str:
    return f"{d.day} de {MESES[d.month - 1]} de {d.year}"


def _short(text: str, n: int) -> str:
    return text if len(text) <= n else text[: n - 1].rstrip(" ,.") + "…"


def _mes(d: date) -> str:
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
        self.month = f(num_format="mmmm yyyy", align="left")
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
    columns: list[tuple[str, int, object]], header_fmt, total_fn=None
) -> list[dict]:
    out = []
    for header, _width, fmt in columns:
        col = {"header": header, "format": fmt, "header_format": header_fmt}
        if total_fn:
            col.update(total_fn(header))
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
    currency = _main_currency(rows)
    buffer = io.BytesIO()
    wb = xlsxwriter.Workbook(buffer, {"in_memory": True, "strings_to_urls": False})
    wb.set_properties(
        {
            "title": "Reporte de facturas",
            "subject": "Facturas leídas por DocuFlow",
            "author": "DocuFlow",
            "company": "DocuFlow",
            "comments": f"Generado el {_fecha_larga(today)}",
        }
    )
    fmt = Formats(wb, currency)

    # El orden de creacion es el orden de las pestañas.
    ws_summary = wb.add_worksheet("Resumen")
    ws_invoices = wb.add_worksheet("Facturas")
    ws_months = wb.add_worksheet("Por mes")
    ws_vendors = wb.add_worksheet("Por proveedor")
    ws_categories = wb.add_worksheet("Por categoría")
    has_lines = any(r.line_items for r in rows)
    ws_lines = wb.add_worksheet("Detalle") if has_lines else None

    ws_summary.set_tab_color(COBALTO)
    ws_invoices.set_tab_color(TINTA)
    for ws in (ws_months, ws_vendors, ws_categories, ws_lines):
        if ws is not None:
            ws.set_tab_color(RESALTADOR)

    refs = _write_invoices(ws_invoices, rows, fmt, currency, with_owner)
    months = _write_months(ws_months, rows, fmt, currency, refs)
    vendors = _write_vendors(ws_vendors, rows, fmt, currency, refs)
    cats = _write_categories(ws_categories, rows, fmt, currency, refs)
    if ws_lines is not None:
        _write_lines(ws_lines, rows, fmt)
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
    col: dict[str, str]

    def rng(self, name: str) -> str:
        c = self.col[name]
        return f"Facturas!${c}${self.first}:${c}${self.last}"


def _write_invoices(
    ws, rows: list[Row], fmt: Formats, currency: str, with_owner: bool
) -> InvoiceRefs:
    columns: list[tuple[str, int, object]] = [
        ("Fecha", 12, fmt.date),
        ("N.º de factura", 20, fmt.text),
        ("Proveedor", 32, fmt.text),
        ("Categoría", 24, fmt.text),
        ("NIT proveedor", 18, fmt.text),
        ("Cliente", 26, fmt.text),
        ("NIT cliente", 18, fmt.text),
        ("Moneda", 9, fmt.center),
        ("Subtotal", 13, fmt.money),
        ("IVA", 12, fmt.money),
        ("Total", 14, fmt.money),
        ("Estado", 15, fmt.text),
        ("Campos por revisar", 11, fmt.int),
        ("Vence", 12, fmt.date),
        ("Nombre leído", 32, fmt.muted),
        ("Archivo", 34, fmt.text),
        ("Subida", 12, fmt.date),
    ]
    if with_owner:
        columns.append(("Dueño", 22, fmt.text))
    names = [c[0] for c in columns]
    col = {n: xl_col_to_name(i) for i, n in enumerate(names)}

    header_row = 0
    first = header_row + 1  # 0-based
    single_currency = len({r.currency or currency for r in rows if r.total is not None}) <= 1

    for i, (_, width, _f) in enumerate(columns):
        ws.set_column(i, i, width)
    ws.set_row(header_row, 30)

    for r_i, r in enumerate(rows, start=first):
        values = {
            "Fecha": r.issue_date,
            "N.º de factura": r.invoice_number,
            "Proveedor": r.vendor,
            "Categoría": r.category_label,
            "NIT proveedor": r.vendor_tax_id,
            "Cliente": r.buyer_name,
            "NIT cliente": r.buyer_tax_id,
            "Moneda": r.currency,
            "Subtotal": r.subtotal,
            "IVA": r.tax_amount,
            "Total": r.total,
            "Estado": r.status,
            "Campos por revisar": r.pending_fields or None,
            "Vence": r.due_date,
            "Nombre leído": r.vendor_name,
            "Subida": r.uploaded_at.date() if r.uploaded_at else None,
            "Dueño": r.owner,
        }
        for c_i, (name, _w, cell_fmt) in enumerate(columns):
            if name == "Archivo":
                url = f"{settings.frontend_url.rstrip('/')}/documents/{r.document_id}"
                ws.write_url(
                    r_i, c_i, url, fmt.link, string=r.filename[:250], tip="Abrir en DocuFlow"
                )
                continue
            value = values[name]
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
        name: sum(getattr(r, attr) or 0 for r in rows)
        for name, attr in (("Subtotal", "subtotal"), ("IVA", "tax_amount"), ("Total", "total"))
    }

    def total_for(header: str) -> dict:
        if header == "Fecha":
            return {"total_string": "Total"}
        if header == "N.º de factura":
            return {"total_function": "count", "total_value": len(rows)}
        if header in sums and single_currency:
            return {"total_function": "sum", "total_value": sums[header]}
        if header == "Campos por revisar":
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
            "name": "Facturas",
            "style": "Table Style Medium 2",
            "total_row": True,
            "columns": _table_style_columns(columns, fmt.header, total_for),
            "autofilter": True,
        },
    )

    status_col = names.index("Estado")
    data = (first, status_col, last, status_col)
    for text, f in (
        ("Verificada", fmt.st_ok),
        ("Por revisar", fmt.st_review),
        ("No se pudo leer", fmt.st_fail),
        ("Leyendo", fmt.st_busy),
    ):
        ws.conditional_format(
            *data, {"type": "cell", "criteria": "==", "value": f'"{text}"', "format": f}
        )
    pend = names.index("Campos por revisar")
    ws.conditional_format(
        first,
        pend,
        last,
        pend,
        {"type": "cell", "criteria": ">", "value": 0, "format": fmt.pending_cell},
    )
    total_col = names.index("Total")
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
    ws.set_footer("&L&8DocuFlow&R&8Página &P de &N")
    if not single_currency:
        ws.write_comment(
            xl_rowcol_to_cell(header_row, total_col),
            "Hay facturas en varias monedas: la fila de total no las suma juntas.",
        )
    return InvoiceRefs(first=first + 1, last=last + 1, col=col)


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
    ws.write(0, 0, "Gasto por mes", fmt.title)
    ws.write(
        1,
        0,
        f"Facturas con fecha, en {currency}. Se recalcula si editas la hoja Facturas.",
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

    headers = ["Mes", "Facturas", "Subtotal", "IVA", "Total", "vs. mes anterior"]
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
            f"SUMIFS({refs.rng(target)},{refs.rng('Moneda')},{cur_crit},"
            f'{refs.rng("Fecha")},">="&{a},{refs.rng("Fecha")},"<"&EDATE({a},1))'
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
            f'=COUNTIFS({refs.rng("Moneda")},{cur_crit},{refs.rng("Fecha")},">="&$A{rx},'
            f'{refs.rng("Fecha")},"<"&EDATE($A{rx},1),{refs.rng("Total")},"<>")',
            fmt.int,
            count,
        )
        ws.write_formula(r0, 2, "=" + sumifs("Subtotal", rx), fmt.money, sub)
        ws.write_formula(r0, 3, "=" + sumifs("IVA", rx), fmt.money, tax)
        ws.write_formula(r0, 4, "=" + sumifs("Total", rx), fmt.money, tot)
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
                "name": "PorMes",
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {"header": "Mes", "total_string": "Total", "header_format": fmt.header},
                    {
                        "header": "Facturas",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "total_value": sum(v[1] for v in values),
                        "format": fmt.int,
                    },
                    {
                        "header": "Subtotal",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(
                            r.subtotal or 0 for g in buckets.values() for r in g
                        ),
                    },
                    {
                        "header": "IVA",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(
                            r.tax_amount or 0 for g in buckets.values() for r in g
                        ),
                    },
                    {
                        "header": "Total",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": sum(v[2] for v in values),
                    },
                    {
                        "header": "vs. mes anterior",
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
        ws.write(header_row, 0, "Todavía no hay facturas con fecha y total.", fmt.muted)
    return MonthSummary(first=first, last=last, values=values)


@dataclass
class VendorSummary:
    first: int
    last: int
    values: list[tuple[str, int, float]]


def _write_vendors(
    ws, rows: list[Row], fmt: Formats, currency: str, refs: InvoiceRefs
) -> VendorSummary:
    ws.hide_gridlines(2)
    ws.write(0, 0, "Gasto por proveedor", fmt.title)
    ws.write(
        1,
        0,
        f"En {currency}, de mayor a menor. Se recalcula si editas la hoja Facturas.",
        fmt.subtitle,
    )

    # Por el nombre unificado y sin distinguir mayusculas, como compara
    # SUMIFS. Se muestra la forma mas comun del nombre.
    groups: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        if r.vendor and r.total is not None and (r.currency or currency) == currency:
            groups[r.vendor.casefold()].append(r)
    grand = sum(r.total or 0 for g in groups.values() for r in g)
    ordered = sorted(groups.values(), key=lambda g: sum(r.total or 0 for r in g), reverse=True)

    headers = [
        "Proveedor",
        "NIT",
        "Facturas",
        "Total",
        "% del gasto",
        "Promedio",
        "Última factura",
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
                f'=COUNTIFS({refs.rng("Proveedor")},"="&$A{rx},{refs.rng("Moneda")},{cur_crit},{refs.rng("Total")},"<>")',
                fmt.int,
                count,
            )
            ws.write_formula(
                r0,
                3,
                f'=SUMIFS({refs.rng("Total")},{refs.rng("Proveedor")},"="&$A{rx},{refs.rng("Moneda")},{cur_crit})',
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
                "name": "PorProveedor",
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {
                        "header": "Proveedor",
                        "total_string": "Total",
                        "header_format": fmt.header,
                    },
                    {"header": "NIT", "header_format": fmt.header},
                    {
                        "header": "Facturas",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.int,
                        "total_value": sum(v[1] for v in values),
                    },
                    {
                        "header": "Total",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": grand,
                    },
                    {"header": "% del gasto", "header_format": fmt.header, "format": fmt.pct},
                    {"header": "Promedio", "header_format": fmt.header, "format": fmt.money},
                    {
                        "header": "Última factura",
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
        ws.write(header_row, 0, "Todavía no hay facturas con proveedor y total.", fmt.muted)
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
    ws.write(0, 0, "Gasto por categoría", fmt.title)
    ws.write(
        1,
        0,
        f"En {currency}, de mayor a menor. Se recalcula si editas la hoja Facturas.",
        fmt.subtitle,
    )

    groups: dict[str, list[Row]] = defaultdict(list)
    for r in rows:
        label = r.category_label
        if label and r.total is not None and (r.currency or currency) == currency:
            groups[label].append(r)
    grand = sum(r.total or 0 for g in groups.values() for r in g)
    # Mayor gasto primero; "Sin clasificar" siempre al final.
    ordered = sorted(
        groups.items(),
        key=lambda kv: (
            kv[0] == categories.UNCLASSIFIED_LABEL,
            -sum(r.total or 0 for r in kv[1]),
            kv[0],
        ),
    )

    headers = ["Categoría", "Facturas", "Total", "% del gasto", "Promedio"]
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
            f'=COUNTIFS({refs.rng("Categoría")},"="&$A{rx},{refs.rng("Moneda")},{cur_crit},{refs.rng("Total")},"<>")',
            fmt.int,
            count,
        )
        ws.write_formula(
            r0,
            2,
            f'=SUMIFS({refs.rng("Total")},{refs.rng("Categoría")},"="&$A{rx},{refs.rng("Moneda")},{cur_crit})',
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
                "name": "PorCategoria",
                "style": "Table Style Light 9",
                "total_row": True,
                "columns": [
                    {
                        "header": "Categoría",
                        "total_string": "Total",
                        "header_format": fmt.header,
                    },
                    {
                        "header": "Facturas",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.int,
                        "total_value": sum(v[1] for v in values),
                    },
                    {
                        "header": "Total",
                        "header_format": fmt.header,
                        "total_function": "sum",
                        "format": fmt.money,
                        "total_value": grand,
                    },
                    {"header": "% del gasto", "header_format": fmt.header, "format": fmt.pct},
                    {"header": "Promedio", "header_format": fmt.header, "format": fmt.money},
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
        ws.write(header_row, 0, "Todavía no hay facturas con total.", fmt.muted)
    classified = any(name != categories.UNCLASSIFIED_LABEL for name, _c, _t in values)
    return CategorySummary(first=first, last=last, values=values, classified=classified)


def _write_lines(ws, rows: list[Row], fmt: Formats) -> None:
    columns = [
        ("Fecha", 12, fmt.date),
        ("Proveedor", 30, fmt.text),
        ("N.º de factura", 18, fmt.text),
        ("Descripción", 48, fmt.wrap),
        ("Cantidad", 10, fmt.int),
        ("Precio unitario", 15, fmt.money),
        ("Importe", 14, fmt.money),
        ("Moneda", 9, fmt.center),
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
            "name": "Detalle",
            "style": "Table Style Medium 2",
            "total_row": True,
            "columns": [
                {
                    "header": h,
                    "format": f,
                    "header_format": fmt.header,
                    **(
                        {"total_string": "Total"}
                        if h == "Fecha"
                        else {"total_function": "sum", "total_value": amount_total}
                        if h == "Importe"
                        else {}
                    ),
                }
                for h, _w, f in columns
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
    ws.hide_gridlines(2)
    ws.set_column(0, 0, 2)
    ws.set_column(1, 12, 11.5)
    ws.set_column(13, 13, 2)

    ws.set_row(1, 34)
    ws.merge_range(1, 1, 1, 12, "Reporte de facturas", fmt.title)
    with_total = [
        r for r in rows if r.total is not None and (r.currency or currency) == currency
    ]
    ws.merge_range(
        2,
        1,
        2,
        12,
        f"{owner_label} · {len(rows)} {'documento' if len(rows) == 1 else 'documentos'} · "
        f"generado por DocuFlow el {_fecha_larga(today)}",
        fmt.subtitle,
    )
    # Subrayado amarillo bajo el titulo: el marcatextos de la marca.
    ws.set_row(3, 4)
    ws.merge_range(3, 1, 3, 3, "", fmt.mark)

    total = sum(r.total or 0 for r in with_total)
    tax = sum(r.tax_amount or 0 for r in with_total)
    pending_docs = sum(1 for r in rows if r.status == "Por revisar")
    money_rng = refs.rng("Total")
    cur_rng = refs.rng("Moneda")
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
        "Gasto total",
        total,
        fmt.card_value,
        f"{len(with_total)} facturas con total",
        f"=SUMIFS({money_rng},{cur_rng},{crit})",
    )
    card(
        4,
        "IVA pagado",
        tax,
        fmt.card_value,
        f"{(tax / total):.1%} del gasto" if total else "Sin datos de IVA",
        f"=SUMIFS({refs.rng('IVA')},{cur_rng},{crit})",
    )
    card(
        7,
        "Promedio por factura",
        total / len(with_total) if with_total else 0,
        fmt.card_value,
        f"Mayor: {currency} {max((r.total or 0) for r in with_total):,.2f}"
        if with_total
        else "—",
        f"=IFERROR(AVERAGEIFS({money_rng},{cur_rng},{crit}),0)",
    )
    card(
        10,
        "Por revisar",
        pending_docs,
        fmt.card_int_hl if pending_docs else fmt.card_int,
        "Facturas con datos dudosos" if pending_docs else "Todo verificado",
        f'=COUNTIF({refs.rng("Estado")},"Por revisar")',
        hl=bool(pending_docs),
    )

    # Segunda fila de tarjetas: lo que alguien preguntaria primero.
    cards_row = 9
    ws.set_row(cards_row, 20)
    ws.set_row(cards_row + 1, 30)
    ws.set_row(cards_row + 2, 22)
    card(
        1,
        "Mes más alto",
        _mes(top_month[0]) if top_month else "—",
        fmt.card_text,
        f"{currency} {top_month[2]:,.2f} en {top_month[1]} facturas"
        if top_month
        else "Sin fechas todavía",
    )
    card(
        4,
        "Proveedor principal",
        (_short(top_vendor[0], 30) if top_vendor else "—"),
        fmt.card_text,
        f"{currency} {top_vendor[2]:,.2f} · {top_vendor[2] / total:.0%} del gasto"
        if top_vendor and total
        else "—",
    )
    dated = [r.issue_date for r in rows if r.issue_date]
    card(
        7,
        "Periodo",
        f"{_mes(min(dated))} – {_mes(max(dated))}" if dated else "—",
        fmt.card_text,
        f"{len(months.values)} meses" if dated else "Sin fechas todavía",
    )
    card(10, "Proveedores", len(vendors.values), fmt.card_int, "distintos")

    # Graficos. Tamaños en pixeles; cada columna mide ~85 px con ancho 11.5.
    width = 12 * 85
    row = 13
    ws.merge_range(row, 1, row, 12, "Gasto por mes", fmt.section)
    if months.values:
        chart = wb.add_chart({"type": "column"})
        peak = max(range(len(months.values)), key=lambda i: months.values[i][2])
        chart.add_series(
            {
                "name": f"Total ({currency})",
                "categories": ["Por mes", months.first, 0, months.last, 0],
                "values": ["Por mes", months.first, 4, months.last, 4],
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
                "num_format": "mmm yy",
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
        ws.write(row + 1, 1, "Aparece cuando haya facturas con fecha y total.", fmt.muted)

    row = 32
    ws.merge_range(row, 1, row, 7, "Principales proveedores", fmt.section)
    ws.merge_range(row, 8, row, 12, "Estado de revisión", fmt.section)
    if vendors.values:
        n = min(TOP_VENDORS_CHART, len(vendors.values))
        bar = wb.add_chart({"type": "bar"})
        bar.add_series(
            {
                "name": f"Total ({currency})",
                "categories": ["Por proveedor", vendors.first, 0, vendors.first + n - 1, 0],
                "values": ["Por proveedor", vendors.first, 3, vendors.first + n - 1, 3],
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
        ws.write(row + 1, 1, "Aparece cuando haya proveedores con total.", fmt.muted)

    # La dona lee de una tablita propia, a la derecha y fuera de la vista.
    counts = Counter(r.status for r in rows)
    order = [
        s
        for s in ("Verificada", "Por revisar", "Leyendo", "En cola", "No se pudo leer")
        if counts.get(s)
    ]
    if order:
        helper_col = 16
        ws.write(row, helper_col, "Estado", fmt.muted)
        ws.write(row, helper_col + 1, "Documentos", fmt.muted)
        for i, s in enumerate(order, start=1):
            ws.write(row + i, helper_col, s, fmt.text)
            ws.write_formula(
                row + i,
                helper_col + 1,
                f"=COUNTIF({refs.rng('Estado')},Q{row + i + 1})",
                fmt.int,
                counts[s],
            )
        ws.set_column(helper_col, helper_col + 1, 14)
        dona = wb.add_chart({"type": "doughnut"})
        dona.add_series(
            {
                "name": "Estado",
                "categories": ["Resumen", row + 1, helper_col, row + len(order), helper_col],
                "values": [
                    "Resumen",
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
        ws.merge_range(row, 1, row, 12, "Gasto por categoría", fmt.section)
        cat_bar = wb.add_chart({"type": "bar"})
        cat_bar.add_series(
            {
                "name": f"Total ({currency})",
                "categories": ["Por categoría", cats.first, 0, cats.first + n - 1, 0],
                "values": ["Por categoría", cats.first, 2, cats.first + n - 1, 2],
                "fill": {"color": COBALTO},
                "border": {"none": True},
                "gap": 45,
                "points": [
                    {"fill": {"color": RESALTADOR}, "border": {"color": ATENCION_TINTA}}
                    if i == 0
                    else {"fill": {"color": "#C9CCD6"}, "border": {"none": True}}
                    if name == categories.UNCLASSIFIED_LABEL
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
    notes = [
        "Las cifras del resumen son fórmulas sobre la hoja Facturas: "
        "si corriges un dato ahí, todo se recalcula.",
        f"Solo se suman facturas en {currency}. "
        + (
            f"{n_other} en otra moneda aparecen en Facturas pero no en los totales."
            if (
                n_other := sum(
                    1
                    for r in rows
                    if r.total is not None and (r.currency or currency) != currency
                )
            )
            else "No hay facturas en otras monedas."
        ),
        "“Por revisar” son facturas con algún dato que la IA no leyó con seguridad. "
        "Se confirman en DocuFlow.",
        "En la hoja Facturas, el nombre del archivo abre la factura original en DocuFlow.",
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
