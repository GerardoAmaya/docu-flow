"""Analista: preguntas sobre las cifras, respondidas con consultas exactas.

El chat de facturas (rag.py) busca fragmentos de texto: sirve para "que dice
la factura de Pipil" y no para "cual fue el mes mas alto", porque solo ve una
muestra. Aqui el modelo no lee facturas: elige entre unas pocas consultas SQL
fijas, les pasa parametros y redacta con lo que devuelven. Los numeros salen
de la base, no del modelo.

**Nada de SQL libre.** Cada herramienta es una consulta escrita a mano, con
parametros enlazados y el alcance de quien pregunta (scope.py) puesto por el
servidor. El modelo no puede pedir datos de otra cuenta aunque quiera: el
filtro no es un argumento que el controle.
"""

from __future__ import annotations

import json
import logging
import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import text as sql_text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core import progress
from app.core.config import settings
from app.core.i18n import tr
from app.core.scope import Scope
from app.services import categories
from app.services.language import language_instruction
from app.services.llm import LLMClient

log = logging.getLogger("docuflow.analyst")

# Vueltas maximas del ciclo. Una pregunta normal usa una o dos consultas; el
# tope evita que un modelo indeciso gaste tokens dando vueltas.
MAX_ROUNDS = 6

SYSTEM_PROMPT = """You are DocuFlow's analyst. You answer questions about the
user's invoices using ONLY the tools provided, which run exact queries on the
extracted invoice data the user is allowed to see.

How to work:
- Call tools to get the numbers. Never compute totals in your head from
  memory, never estimate, never invent invoices, vendors or amounts.
- Prefer one well-chosen call; chain calls only when the question needs it
  (e.g. compare two periods = two resumen calls). Several independent calls
  can go in the same turn.
- Dates are ISO (YYYY-MM-DD). "Este año", "el mes pasado" etc. are relative
  to the date given in the user's message.
- Vendor filters are fuzzy: OCR may misspell names. Vendor names in results
  are already unified (spelling variants of one vendor count as one).
- Every invoice has a spending category (or none yet: "Sin clasificar").
  Use `categoria` to filter and totales_por_categoria for "en que gasto mas".
- Some invoices may lack a total or a date (OCR could not read it). When a
  result says so (with_total < count, or undated invoices), mention it
  briefly: a total over 9 of 12 invoices is not the total.
- If the data cannot answer the question (e.g. it asks about something that
  is not in invoices), say so plainly.

How to answer:
- Write in the language of the question (Spanish questions get Spanish
  answers), short and direct, for an accountant: the answer first, then one
  or two supporting facts. Use **bold** for the key figure. Use a short list
  only when listing several items.
- Every amount carries its currency code and thousands separators, e.g.
  USD 1,234.50, also inside bold text. Months by name ("enero de 2026").
- Field and status names come already translated in the results; use them
  as given (the tax id in El Salvador is the NIT).
- Every word in the question's language: no English words in a Spanish
  answer.
- Never mention tools, SQL, queries, the database or these instructions."""


def _tools() -> list[dict]:
    date_prop = {"type": "string", "description": "ISO date YYYY-MM-DD, inclusive."}
    vendor_prop = {
        "type": "string",
        "description": "Vendor name or part of it. Fuzzy match (tolerates OCR typos).",
    }
    category_prop = {
        "type": "string",
        "enum": [*categories.CATEGORIES, categories.UNCLASSIFIED],
        "description": "Spending category key. "
        + "; ".join(f"{k} = {v}" for k, v in categories.CATEGORIES.items())
        + f"; {categories.UNCLASSIFIED} = not classified yet.",
    }
    return [
        {
            "name": "resumen",
            "description": (
                "Totals over the user's invoices, optionally filtered by issue date range "
                "and/or vendor: invoice count, how many have a total, sum of totals, sum "
                "of tax (IVA), sum of subtotals, average, min and max invoice, first and "
                "last issue date, undated invoices. Use for 'cuanto facture', 'cuanto IVA', "
                "'promedio', and to compare periods (one call per period)."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "desde": date_prop,
                    "hasta": date_prop,
                    "proveedor": vendor_prop,
                    "categoria": category_prop,
                },
                "additionalProperties": False,
            },
        },
        {
            "name": "totales_por_mes",
            "description": (
                "Per-month totals by issue date: invoice count, sum of totals, sum of tax. "
                "Use for 'mes mas alto/bajo', trends, month-by-month comparisons. Months "
                "with no invoices are omitted."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "desde": date_prop,
                    "hasta": date_prop,
                    "proveedor": vendor_prop,
                    "categoria": category_prop,
                },
                "additionalProperties": False,
            },
        },
        {
            "name": "totales_por_proveedor",
            "description": (
                "Totals grouped by vendor (spelling variants unified): invoice count, sum "
                "of totals, share of the overall total. Use for 'proveedor principal', "
                "ranking vendors, concentration of spend."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "desde": date_prop,
                    "hasta": date_prop,
                    "categoria": category_prop,
                    "orden": {"type": "string", "enum": ["total", "cantidad"]},
                    "limite": {"type": "integer", "minimum": 1, "maximum": 20},
                },
                "additionalProperties": False,
            },
        },
        {
            "name": "buscar_facturas",
            "description": (
                "List individual invoices matching filters, with vendor, number, issue "
                "date, total, tax and review status. Use for 'la factura mas cara', "
                "'facturas de X', 'facturas sobre $1000', 'cual es la ultima'."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "proveedor": vendor_prop,
                    "categoria": category_prop,
                    "desde": date_prop,
                    "hasta": date_prop,
                    "monto_min": {"type": "number"},
                    "monto_max": {"type": "number"},
                    "numero": {
                        "type": "string",
                        "description": "Invoice number or part of it.",
                    },
                    "orden": {
                        "type": "string",
                        "enum": ["total_desc", "total_asc", "fecha_desc", "fecha_asc"],
                    },
                    "limite": {"type": "integer", "minimum": 1, "maximum": 15},
                },
                "additionalProperties": False,
            },
        },
        {
            "name": "totales_por_categoria",
            "description": (
                "Totals grouped by spending category (Alimentos, Combustible, Servicios "
                "basicos...): invoice count, sum of totals, share of the overall total. "
                "Use for 'en que gasto mas', 'cuanto en farmacia', spend breakdown."
            ),
            "input_schema": {
                "type": "object",
                "properties": {
                    "desde": date_prop,
                    "hasta": date_prop,
                    "proveedor": vendor_prop,
                },
                "additionalProperties": False,
            },
        },
        {
            "name": "estado_revision",
            "description": (
                "Review status: documents by processing status, how many invoices wait "
                "for human review, and which fields are pending most often. Use for "
                "'que falta revisar', 'cuantas estan listas'."
            ),
            "input_schema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
        },
    ]


# Lo que la interfaz muestra mientras corre cada herramienta (es, en).
TOOL_LABELS = {
    "resumen": ("Sumando las facturas", "Adding up the invoices"),
    "totales_por_mes": ("Agrupando por mes", "Grouping by month"),
    "totales_por_proveedor": ("Agrupando por proveedor", "Grouping by vendor"),
    "totales_por_categoria": ("Agrupando por categoría", "Grouping by category"),
    "buscar_facturas": ("Buscando facturas", "Searching invoices"),
    "estado_revision": ("Revisando pendientes", "Checking what's pending"),
}


def tool_label(name: str) -> str:
    labels = TOOL_LABELS.get(name)
    return tr(*labels) if labels else name


# Nombres para el usuario, no de columna: sin esto el modelo traduce
# "vendor_tax_id" como CUIT o RUC, que no existen en El Salvador.
FIELD_LABELS = {
    "vendor_name": "Proveedor",
    "vendor_tax_id": "NIT del proveedor",
    "buyer_name": "Cliente",
    "buyer_tax_id": "NIT del cliente",
    "invoice_number": "Número de factura",
    "issue_date": "Fecha de emisión",
    "due_date": "Vencimiento",
    "currency": "Moneda",
    "subtotal": "Subtotal",
    "tax_amount": "IVA",
    "total": "Total",
}
STATUS_LABELS = {
    "pending": "en cola",
    "ocr_running": "leyendo",
    "extracting": "extrayendo",
    "embedding": "indexando",
    "needs_review": "por revisar",
    "completed": "verificada",
    "failed": "falló la lectura",
}


# El proveedor agrupado: variantes de un mismo nombre unidas (vendors.py).
VENDOR = "COALESCE(i.vendor_canonical, i.vendor_name)"


class ToolInputError(ValueError):
    pass


def _category(value) -> str | None:
    """Clave de categoria; acepta tambien el nombre ("Salud y farmacia")."""
    if value in (None, ""):
        return None
    text = str(value).strip()
    if text in categories.CATEGORIES or text == categories.UNCLASSIFIED:
        return text
    for key, label in categories.CATEGORIES.items():
        if text.casefold() == label.casefold():
            return key
    raise ToolInputError(
        f"Categoria desconocida: {text!r}. Usa una de: "
        + ", ".join([*categories.CATEGORIES, categories.UNCLASSIFIED])
    )


def _category_label(key: str | None) -> str:
    return categories.label(key or categories.UNCLASSIFIED) or str(key)


def _date(value) -> date | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ToolInputError(f"Fecha invalida: {value!r}. Usa YYYY-MM-DD.") from exc


def _num(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    return value


class Queries:
    """Las consultas permitidas, ya atadas al alcance de quien pregunta."""

    def __init__(self, db: Session, scope: Scope):
        self.db = db
        self.scope_sql, self.scope_params = scope.sql("d")

    def _filters(self, args: dict, *, vendor: bool = True) -> tuple[str, dict]:
        clauses = [self.scope_sql]
        params = dict(self.scope_params)
        if (d := _date(args.get("desde"))) is not None:
            clauses.append("i.issue_date >= :desde")
            params["desde"] = d
        if (h := _date(args.get("hasta"))) is not None:
            clauses.append("i.issue_date <= :hasta")
            params["hasta"] = h
        if vendor and (p := (args.get("proveedor") or "").strip()):
            # ILIKE para "Pipil" dentro del nombre; trigramas para "Pipi1".
            # Contra el canonico y contra lo leido: cualquiera de las dos
            # formas encuentra al proveedor entero.
            clauses.append(
                f"({VENDOR} ILIKE :vendor_like OR i.vendor_name ILIKE :vendor_like"
                f" OR similarity({VENDOR}, :vendor) > 0.3)"
            )
            params["vendor"] = p[:120]
            params["vendor_like"] = f"%{p[:120]}%"
        if category := _category(args.get("categoria")):
            if category == categories.UNCLASSIFIED:
                clauses.append("i.category IS NULL")
            else:
                clauses.append("i.category = :categoria")
                params["categoria"] = category
        return " AND ".join(clauses), params

    def _currency(self) -> str:
        """La moneda mas comun de las facturas visibles (USD si no hay dato)."""
        value = self.db.execute(
            sql_text(f"""
                SELECT MODE() WITHIN GROUP (ORDER BY i.currency)
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {self.scope_sql}
            """),
            self.scope_params,
        ).scalar()
        return value or "USD"

    def run(self, name: str, args: dict) -> dict:
        handler = getattr(self, f"tool_{name}", None)
        if handler is None:
            raise ToolInputError(f"Herramienta desconocida: {name}")
        return handler(args or {})

    def tool_resumen(self, args: dict) -> dict:
        where, params = self._filters(args)
        row = self.db.execute(
            sql_text(f"""
                SELECT COUNT(*) AS count,
                       COUNT(i.total) AS with_total,
                       COALESCE(SUM(i.total), 0) AS total_sum,
                       COALESCE(SUM(i.tax_amount), 0) AS tax_sum,
                       COALESCE(SUM(i.subtotal), 0) AS subtotal_sum,
                       AVG(i.total) AS avg_total,
                       MIN(i.total) AS min_total,
                       MAX(i.total) AS max_total,
                       MIN(i.issue_date) AS first_date,
                       MAX(i.issue_date) AS last_date,
                       COUNT(*) FILTER (WHERE i.issue_date IS NULL) AS undated,
                       MODE() WITHIN GROUP (ORDER BY i.currency) AS currency
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {where}
            """),
            params,
        ).one()
        return {
            "count": row.count,
            "with_total": row.with_total,
            "total_sum": _num(row.total_sum),
            "tax_sum": _num(row.tax_sum),
            "subtotal_sum": _num(row.subtotal_sum),
            "avg_total": round(_num(row.avg_total), 2) if row.avg_total is not None else None,
            "min_total": _num(row.min_total),
            "max_total": _num(row.max_total),
            "first_issue_date": row.first_date.isoformat() if row.first_date else None,
            "last_issue_date": row.last_date.isoformat() if row.last_date else None,
            "dated": row.count - row.undated,
            "undated": row.undated,
            "currency": row.currency or "USD",
            "note": (
                "Date filters exclude undated invoices."
                if (args.get("desde") or args.get("hasta"))
                else None
            ),
        }

    def tool_totales_por_mes(self, args: dict) -> dict:
        where, params = self._filters(args)
        rows = self.db.execute(
            sql_text(f"""
                SELECT to_char(date_trunc('month', i.issue_date), 'YYYY-MM') AS month,
                       COUNT(*) AS invoice_count,
                       COALESCE(SUM(i.total), 0) AS total_sum,
                       COALESCE(SUM(i.tax_amount), 0) AS tax_sum
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {where} AND i.issue_date IS NOT NULL
                GROUP BY 1 ORDER BY 1
            """),
            params,
        ).all()
        undated = self.db.execute(
            sql_text(f"""
                SELECT COUNT(*) FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {self.scope_sql} AND i.issue_date IS NULL
            """),
            self.scope_params,
        ).scalar()
        return {
            "months": [
                {
                    "month": r.month,
                    "invoice_count": r.invoice_count,
                    "total_sum": _num(r.total_sum),
                    "tax_sum": _num(r.tax_sum),
                }
                for r in rows
            ],
            "undated_invoices": undated,
            "currency": self._currency(),
        }

    def tool_totales_por_proveedor(self, args: dict) -> dict:
        where, params = self._filters(args, vendor=False)
        order = (
            "COUNT(*) DESC"
            if args.get("orden") == "cantidad"
            else "SUM(i.total) DESC NULLS LAST"
        )
        params["limit"] = max(1, min(int(args.get("limite") or 10), 20))
        rows = self.db.execute(
            sql_text(f"""
                SELECT {VENDOR} AS vendor_name,
                       COUNT(*) AS invoice_count,
                       COUNT(DISTINCT i.vendor_name) AS variants,
                       COALESCE(SUM(i.total), 0) AS total_sum,
                       COALESCE(SUM(i.total), 0)
                         / NULLIF(SUM(SUM(i.total)) OVER (), 0) AS share
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {where} AND i.vendor_name IS NOT NULL
                GROUP BY 1
                ORDER BY {order}
                LIMIT :limit
            """),
            params,
        ).all()
        return {
            "vendors": [
                {
                    "vendor_name": r.vendor_name,
                    "invoice_count": r.invoice_count,
                    "spelling_variants": r.variants,
                    "total_sum": _num(r.total_sum),
                    "share_of_total": round(float(r.share), 4)
                    if r.share is not None
                    else None,
                }
                for r in rows
            ],
            "note": "Spelling variants of the same vendor are already counted together.",
            "currency": self._currency(),
        }

    def tool_totales_por_categoria(self, args: dict) -> dict:
        where, params = self._filters(args)
        rows = self.db.execute(
            sql_text(f"""
                SELECT i.category,
                       COUNT(*) AS invoice_count,
                       COUNT(i.total) AS with_total,
                       COALESCE(SUM(i.total), 0) AS total_sum,
                       COALESCE(SUM(i.total), 0)
                         / NULLIF(SUM(SUM(i.total)) OVER (), 0) AS share
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {where}
                GROUP BY i.category
                ORDER BY SUM(i.total) DESC NULLS LAST, COUNT(*) DESC
            """),
            params,
        ).all()
        return {
            "categories": [
                {
                    "category": _category_label(r.category),
                    "invoice_count": r.invoice_count,
                    "with_total": r.with_total,
                    "total_sum": _num(r.total_sum),
                    "share_of_total": round(float(r.share), 4)
                    if r.share is not None
                    else None,
                }
                for r in rows
            ],
            "currency": self._currency(),
        }

    def tool_buscar_facturas(self, args: dict) -> dict:
        where, params = self._filters(args)
        if args.get("monto_min") is not None:
            where += " AND i.total >= :monto_min"
            params["monto_min"] = float(args["monto_min"])
        if args.get("monto_max") is not None:
            where += " AND i.total <= :monto_max"
            params["monto_max"] = float(args["monto_max"])
        if numero := (args.get("numero") or "").strip():
            where += " AND i.invoice_number ILIKE :numero"
            params["numero"] = f"%{numero[:64]}%"
        order = {
            "total_asc": "i.total ASC NULLS LAST",
            "fecha_desc": "i.issue_date DESC NULLS LAST",
            "fecha_asc": "i.issue_date ASC NULLS LAST",
        }.get(args.get("orden"), "i.total DESC NULLS LAST")
        params["limit"] = max(1, min(int(args.get("limite") or 8), 15))
        rows = self.db.execute(
            sql_text(f"""
                SELECT d.id AS document_id, d.filename, d.status,
                       {VENDOR} AS vendor_name, i.invoice_number, i.issue_date,
                       i.total, i.tax_amount, i.currency, i.category
                FROM invoices i JOIN documents d ON d.id = i.document_id
                WHERE {where}
                ORDER BY {order}
                LIMIT :limit
            """),
            params,
        ).all()
        return {
            "invoices": [
                {
                    "document_id": str(r.document_id),
                    "filename": r.filename,
                    "vendor_name": r.vendor_name,
                    "invoice_number": r.invoice_number,
                    "issue_date": r.issue_date.isoformat() if r.issue_date else None,
                    "total": _num(r.total),
                    "tax": _num(r.tax_amount),
                    "currency": r.currency or "USD",
                    "category": _category_label(r.category),
                    "needs_review": str(r.status) == "needs_review",
                }
                for r in rows
            ]
        }

    def tool_estado_revision(self, args: dict) -> dict:
        by_status = self.db.execute(
            sql_text(f"""
                SELECT d.status::text AS status, COUNT(*) AS count
                FROM documents d WHERE {self.scope_sql}
                GROUP BY 1 ORDER BY 2 DESC
            """),
            self.scope_params,
        ).all()
        fields = self.db.execute(
            sql_text(f"""
                SELECT f.field_name, COUNT(*) AS pending
                FROM extracted_fields f JOIN documents d ON d.id = f.document_id
                WHERE {self.scope_sql} AND f.needs_review
                GROUP BY 1 ORDER BY 2 DESC
            """),
            self.scope_params,
        ).all()
        return {
            "documents_by_status": {
                STATUS_LABELS.get(r.status, r.status): r.count for r in by_status
            },
            "pending_fields": {
                FIELD_LABELS.get(r.field_name, r.field_name): r.pending for r in fields
            },
        }


@dataclass
class AnalystAnswer:
    question: str
    answer: str
    steps: list[dict] = field(default_factory=list)
    documents: list[dict] = field(default_factory=list)
    chart: dict | None = None


def _remember(result: AnalystAnswer, name: str, data: dict) -> None:
    """Guarda lo que la interfaz puede mostrar junto a la respuesta."""
    if name == "totales_por_mes" and data.get("months"):
        result.chart = {"kind": "monthly", "data": data["months"][-12:]}
    elif name == "totales_por_proveedor" and data.get("vendors"):
        result.chart = {"kind": "vendors", "data": data["vendors"][:8]}
    elif name == "buscar_facturas":
        seen = {d["document_id"] for d in result.documents}
        for invoice in data.get("invoices", []):
            if invoice["document_id"] not in seen and len(result.documents) < 6:
                result.documents.append(invoice)
                seen.add(invoice["document_id"])


def _mock_answer(queries: Queries, question: str) -> AnalystAnswer:
    """Sin modelo (MOCK_LLM): una respuesta armada con las mismas consultas."""
    result = AnalystAnswer(question=question, answer="")
    progress.report("tool", name="totales_por_mes", label=tool_label("totales_por_mes"))
    monthly = queries.run("totales_por_mes", {})
    result.steps.append({"name": "totales_por_mes", "label": tool_label("totales_por_mes")})
    _remember(result, "totales_por_mes", monthly)
    months = monthly["months"]
    if months:
        top = max(months, key=lambda m: m["total_sum"])
        result.answer = tr(
            f"Modo de prueba: el mes más alto fue **{top['month']}**, con "
            f"USD {top['total_sum']:,.2f} en {top['invoice_count']} facturas.",
            f"Test mode: the highest month was **{top['month']}**, with "
            f"USD {top['total_sum']:,.2f} across {top['invoice_count']} invoices.",
        )
    else:
        result.answer = tr(
            "Modo de prueba: todavía no hay facturas con fecha.",
            "Test mode: there are no dated invoices yet.",
        )
    return result


def answer(
    db: Session,
    question: str,
    *,
    scope: Scope,
    user_id: uuid.UUID | None = None,
    history: list[dict] | None = None,
    today: date | None = None,
) -> AnalystAnswer:
    """Corre el ciclo pregunta -> consultas -> respuesta."""
    queries = Queries(db, scope)
    if settings.mock_llm:
        return _mock_answer(queries, question)

    today = today or date.today()
    client = LLMClient(db, user_id=user_id)
    messages: list[dict] = []
    # Las ultimas vueltas, solo en texto: alcanza para "¿y el segundo?".
    for turn in (history or [])[-4:]:
        if turn.get("question") and turn.get("answer"):
            messages.append({"role": "user", "content": str(turn["question"])[:2000]})
            messages.append({"role": "assistant", "content": str(turn["answer"])[:4000]})
    messages.append(
        {
            "role": "user",
            "content": (
                f"Today is {today.isoformat()}.\n\nQuestion: {question}\n\n"
                + language_instruction(question)
            ),
        }
    )

    result = AnalystAnswer(question=question, answer="")
    tools = _tools()
    progress.report("thinking")

    for _ in range(MAX_ROUNDS):
        message = client.create_message(
            purpose="analyst",
            model=settings.analyst_model,
            max_tokens=settings.llm_max_tokens,
            system=SYSTEM_PROMPT,
            tools=tools,
            messages=messages,
        )
        if message.stop_reason == "refusal":
            result.answer = tr(
                "No puedo responder esa pregunta.", "I can't answer that question."
            )
            return result

        if message.stop_reason != "tool_use":
            result.answer = "".join(
                getattr(b, "text", "") for b in message.content if b.type == "text"
            ).strip()
            return result

        # El mensaje completo vuelve tal cual: los bloques de razonamiento
        # tienen una firma y el modelo los necesita en la siguiente vuelta.
        messages.append(
            {
                "role": "assistant",
                "content": [b.model_dump(exclude_none=True) for b in message.content],
            }
        )
        tool_results = []
        for block in message.content:
            if block.type != "tool_use":
                continue
            label = tool_label(block.name)
            progress.report("tool", name=block.name, label=label)
            result.steps.append({"name": block.name, "label": label})
            try:
                data = queries.run(block.name, dict(block.input or {}))
                _remember(result, block.name, data)
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": json.dumps(data, ensure_ascii=False, default=str),
                    }
                )
            except (ToolInputError, ValueError, TypeError, SQLAlchemyError) as exc:
                db.rollback()
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": str(exc),
                        "is_error": True,
                    }
                )
        # Todos los resultados en un solo mensaje: es lo que espera la API.
        messages.append({"role": "user", "content": tool_results})
        progress.report("answering")

    log.warning("el analista agoto sus vueltas: %r", question[:120])
    result.answer = tr(
        "No logré llegar a una respuesta clara. Prueba a preguntarlo de forma más concreta.",
        "I couldn't reach a clear answer. Try asking it more specifically.",
    )
    return result
