"""Panel: los agregados del tablero en una sola llamada.

Todo se calcula en SQL y todo pasa por el alcance de quien pregunta
(`app/core/scope.py`): un revisor ve las cifras de lo que subio, el demo las
de la vitrina y el admin las de todos. Facturas, campos y paginas se cuentan
siempre a traves de su documento, porque el dueno vive en `documents`.

El costo del modelo es solo para admins: dice cuanto se gasta en total, y eso
no es asunto de un revisor ni de un visitante del demo.
"""

from __future__ import annotations

from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.auth import CurrentUser
from app.core.config import settings
from app.core.db import get_db
from app.core.permissions import Role
from app.core.scope import scope_for
from app.services import categories as cat

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

# El proveedor agrupado: el canonico (variantes unidas) o, si aun no se
# calculo, el nombre tal cual se leyo.
VENDOR = "COALESCE(i.vendor_canonical, i.vendor_name)"

# Rectangulos del mapa de proveedores; el resto se junta en "Otros".
TREEMAP_TILES = 14

# Cubetas de confianza de OCR (0-100). La de en medio coincide con el umbral
# por defecto (70) para que "baja calidad" se lea de un vistazo.
OCR_BUCKETS: list[tuple[float, float, str]] = [
    (0, 50, "< 50"),
    (50, 70, "50–70"),
    (70, 85, "70–85"),
    (85, 95, "85–95"),
    (95, 100.0001, "95+"),
]


class StatusCount(BaseModel):
    status: str
    count: int


class DocumentStats(BaseModel):
    total: int
    pages: int
    by_status: list[StatusCount]
    uploaded_last_30d: int
    uploaded_prev_30d: int
    # Segundos desde que se sube hasta que queda procesado (mediana y p90).
    processing_p50_s: float | None
    processing_p90_s: float | None


class InvoiceStats(BaseModel):
    count: int
    with_total: int
    total_sum: float
    tax_sum: float
    avg_total: float | None
    currency: str | None
    earliest_issue_date: date | None
    latest_issue_date: date | None


class MonthPoint(BaseModel):
    month: str  # "2026-03"
    invoice_count: int
    total_sum: float
    tax_sum: float


class VendorPoint(BaseModel):
    vendor_name: str
    invoice_count: int
    total_sum: float


class DayPoint(BaseModel):
    day: date
    invoice_count: int
    total_sum: float


class TileInvoice(BaseModel):
    document_id: str
    invoice_number: str | None
    issue_date: date | None
    total: float | None


class VendorTile(BaseModel):
    vendor_name: str
    invoice_count: int
    total_sum: float
    # Cuantas formas distintas de escribir el nombre se unieron aqui.
    variants: int
    # Las facturas mas altas de este proveedor, para abrirlas desde el mapa.
    invoices: list[TileInvoice]


class VendorRest(BaseModel):
    vendors: int
    invoice_count: int
    total_sum: float


class CategoryPoint(BaseModel):
    # Clave de la lista fija, o "sin_categoria" para lo no clasificado.
    category: str
    label: str
    invoice_count: int
    total_sum: float


class FieldStats(BaseModel):
    field_name: str
    extracted: int
    # Sin valor: el modelo no lo encontro en el documento.
    missing: int
    avg_confidence: float | None
    pending: int
    # Revisado por una persona: confirmado tal cual o corregido.
    reviewed: int
    corrected: int


class ConfidenceBucket(BaseModel):
    start: float
    end: float
    count: int


class ReviewStats(BaseModel):
    threshold: float
    fields_total: int
    pending_fields: int
    documents_pending: int
    reviewed_fields: int
    corrected_fields: int
    # Facturas cuyos campos nunca necesitaron a una persona.
    straight_through_documents: int
    documents_with_fields: int
    confidence_histogram: list[ConfidenceBucket]


class OcrBucket(BaseModel):
    label: str
    start: float
    end: float
    count: int


class OcrStats(BaseModel):
    pages: int
    pages_with_ocr: int
    avg_confidence: float | None
    low_quality_pages: int
    min_confidence: float
    buckets: list[OcrBucket]


class CostMonth(BaseModel):
    month: str
    cost_usd: float
    calls: int


class CostPurpose(BaseModel):
    purpose: str
    calls: int
    cost_usd: float
    avg_latency_ms: float


class CostStatsPanel(BaseModel):
    total_calls: int
    total_cost_usd: float
    avg_latency_ms: float
    mocked_calls: int
    failed_calls: int
    documents_billed: int
    cost_per_document_usd: float
    projected_cost_per_1000_docs_usd: float
    monthly: list[CostMonth]
    by_purpose: list[CostPurpose]


class DashboardOverview(BaseModel):
    # "all" (admin), "own" (revisor) o "showcase" (demo).
    scope: str
    generated_at: datetime
    documents: DocumentStats
    invoices: InvoiceStats
    monthly: list[MonthPoint]
    vendors: list[VendorPoint]
    # Ultimo año dia por dia (solo los dias con facturas), para el calendario.
    daily: list[DayPoint]
    daily_end: date
    # Mapa de proveedores: los principales con sus facturas y el resto junto.
    vendor_map: list[VendorTile]
    vendor_rest: VendorRest | None
    # Gasto por categoria, de mayor a menor.
    categories: list[CategoryPoint]
    fields: list[FieldStats]
    review: ReviewStats
    ocr: OcrStats
    # Solo para admins; null para el resto.
    cost: CostStatsPanel | None


@router.get("/overview", response_model=DashboardOverview)
def overview(
    user: CurrentUser,
    months: int = Query(default=12, ge=3, le=36),
    vendors: int = Query(default=8, ge=3, le=20),
    db: Session = Depends(get_db),
) -> DashboardOverview:
    scope = scope_for(user)
    where, params = scope.sql("d")
    scope_name = "all" if scope.everything else "showcase" if scope.showcase_only else "own"

    def rows(sql: str, **extra):
        return db.execute(text(sql), {**params, **extra}).all()

    def one(sql: str, **extra):
        return db.execute(text(sql), {**params, **extra}).one()

    # --- Documentos -------------------------------------------------------
    doc = one(f"""
        SELECT COUNT(*) AS total,
               COALESCE(SUM(d.page_count), 0) AS pages,
               COUNT(*) FILTER (WHERE d.uploaded_at >= now() - interval '30 days') AS last30,
               COUNT(*) FILTER (WHERE d.uploaded_at >= now() - interval '60 days'
                                  AND d.uploaded_at <  now() - interval '30 days') AS prev30,
               percentile_cont(0.5) WITHIN GROUP (
                   ORDER BY EXTRACT(EPOCH FROM d.processed_at - d.uploaded_at)
               ) FILTER (WHERE d.processed_at IS NOT NULL) AS p50,
               percentile_cont(0.9) WITHIN GROUP (
                   ORDER BY EXTRACT(EPOCH FROM d.processed_at - d.uploaded_at)
               ) FILTER (WHERE d.processed_at IS NOT NULL) AS p90
        FROM documents d
        WHERE {where}
    """)
    by_status = rows(f"""
        SELECT d.status::text AS status, COUNT(*) AS count
        FROM documents d
        WHERE {where}
        GROUP BY d.status
        ORDER BY COUNT(*) DESC
    """)

    # --- Facturas ---------------------------------------------------------
    inv = one(f"""
        SELECT COUNT(i.id) AS count,
               COUNT(i.total) AS with_total,
               COALESCE(SUM(i.total), 0) AS total_sum,
               COALESCE(SUM(i.tax_amount), 0) AS tax_sum,
               AVG(i.total) AS avg_total,
               MIN(i.issue_date) AS earliest,
               MAX(i.issue_date) AS latest,
               MODE() WITHIN GROUP (ORDER BY i.currency) AS currency
        FROM invoices i
        JOIN documents d ON d.id = i.document_id
        WHERE {where}
    """)

    # Serie mensual por fecha de emision, con los meses vacios en cero. Se
    # ancla en la ultima fecha razonable y no en hoy: un lote de facturas
    # historicas tambien tiene que verse. Las fechas futuras absurdas (un 2099
    # mal leido por el OCR) no mueven el ancla.
    monthly = rows(
        f"""
        WITH anchor AS (
            SELECT date_trunc('month', COALESCE(MAX(i.issue_date), CURRENT_DATE))::date
                   AS last_month
            FROM invoices i
            JOIN documents d ON d.id = i.document_id
            WHERE {where} AND i.issue_date <= CURRENT_DATE + 31
        ),
        series AS (
            SELECT generate_series(
                       (SELECT last_month FROM anchor) - make_interval(months => :months - 1),
                       (SELECT last_month FROM anchor),
                       interval '1 month'
                   )::date AS month
        )
        SELECT to_char(s.month, 'YYYY-MM') AS month,
               COUNT(i.id) AS invoice_count,
               COALESCE(SUM(i.total), 0) AS total_sum,
               COALESCE(SUM(i.tax_amount), 0) AS tax_sum
        FROM series s
        LEFT JOIN (
            invoices i JOIN documents d ON d.id = i.document_id AND {where}
        ) ON date_trunc('month', i.issue_date)::date = s.month
        GROUP BY s.month
        ORDER BY s.month
    """,
        months=months,
    )

    top_vendors = rows(
        f"""
        SELECT {VENDOR} AS vendor_name,
               COUNT(*) AS invoice_count,
               COALESCE(SUM(i.total), 0) AS total_sum
        FROM invoices i
        JOIN documents d ON d.id = i.document_id
        WHERE {where} AND i.vendor_name IS NOT NULL AND btrim(i.vendor_name) <> ''
        GROUP BY 1
        ORDER BY SUM(i.total) DESC NULLS LAST, COUNT(*) DESC
        LIMIT :vendors
    """,
        vendors=vendors,
    )

    # --- Calendario: un año hacia atras desde la misma ancla que la serie
    # mensual, para que un lote historico tambien se vea.
    daily_end = one(f"""
        SELECT COALESCE(MAX(i.issue_date), CURRENT_DATE) AS last_day
        FROM invoices i
        JOIN documents d ON d.id = i.document_id
        WHERE {where} AND i.issue_date <= CURRENT_DATE + 31
    """).last_day
    daily = rows(
        f"""
        SELECT i.issue_date AS day, COUNT(*) AS invoice_count,
               COALESCE(SUM(i.total), 0) AS total_sum
        FROM invoices i
        JOIN documents d ON d.id = i.document_id
        WHERE {where} AND i.issue_date > CAST(:end AS date) - 371
          AND i.issue_date <= CAST(:end AS date)
        GROUP BY i.issue_date
        ORDER BY i.issue_date
    """,
        end=daily_end,
    )

    # --- Mapa de proveedores: por total, con sus facturas mas altas.
    tiles = rows(
        f"""
        WITH v AS (
            SELECT {VENDOR} AS vendor_name, COUNT(*) AS invoice_count,
                   SUM(i.total) AS total_sum,
                   COUNT(DISTINCT i.vendor_name) AS variants,
                   ROW_NUMBER() OVER (ORDER BY SUM(i.total) DESC, COUNT(*) DESC) AS rank
            FROM invoices i
            JOIN documents d ON d.id = i.document_id
            WHERE {where} AND i.total > 0
              AND i.vendor_name IS NOT NULL AND btrim(i.vendor_name) <> ''
            GROUP BY 1
        )
        SELECT v.vendor_name, v.invoice_count, v.total_sum, v.variants, v.rank,
               (SELECT json_agg(x ORDER BY x.total DESC NULLS LAST)
                FROM (SELECT i2.document_id::text AS document_id, i2.invoice_number,
                             i2.issue_date, i2.total
                      FROM invoices i2
                      JOIN documents d ON d.id = i2.document_id
                      WHERE {where} AND i2.total > 0
                        AND COALESCE(i2.vendor_canonical, i2.vendor_name) = v.vendor_name
                      ORDER BY i2.total DESC NULLS LAST
                      LIMIT 8) x) AS invoices
        FROM v
        WHERE v.rank <= :tiles
        ORDER BY v.rank
    """,
        tiles=TREEMAP_TILES,
    )
    rest = one(
        f"""
        SELECT COUNT(*) AS vendors, COALESCE(SUM(n), 0) AS invoice_count,
               COALESCE(SUM(t), 0) AS total_sum
        FROM (
            SELECT COUNT(*) AS n, SUM(i.total) AS t,
                   ROW_NUMBER() OVER (ORDER BY SUM(i.total) DESC, COUNT(*) DESC) AS rank
            FROM invoices i
            JOIN documents d ON d.id = i.document_id
            WHERE {where} AND i.total > 0
              AND i.vendor_name IS NOT NULL AND btrim(i.vendor_name) <> ''
            GROUP BY {VENDOR}
        ) v
        WHERE v.rank > :tiles
    """,
        tiles=TREEMAP_TILES,
    )

    # --- Categorias de gasto. Lo no clasificado va junto, al final si empata.
    by_category = rows(f"""
        SELECT COALESCE(i.category, '{cat.UNCLASSIFIED}') AS category,
               COUNT(*) AS invoice_count,
               COALESCE(SUM(i.total), 0) AS total_sum
        FROM invoices i
        JOIN documents d ON d.id = i.document_id
        WHERE {where}
        GROUP BY 1
        ORDER BY 3 DESC, 2 DESC, 1
    """)

    # --- Campos y revision humana ----------------------------------------
    # "Corregido" es cuando la persona cambio el valor; si lo confirmo tal
    # cual, cuenta como revisado pero no corregido. Se compara sin espacios
    # sobrantes para que un espacio no cuente como error del modelo.
    corrected_sql = (
        "f.corrected_value IS NOT NULL "
        "AND btrim(f.corrected_value) IS DISTINCT FROM btrim(f.value_text)"
    )
    fields = rows(f"""
        SELECT f.field_name AS field_name,
               COUNT(*) AS extracted,
               COUNT(*) FILTER (
                   WHERE f.value_text IS NULL OR btrim(f.value_text) = ''
               ) AS missing,
               AVG(f.confidence) AS avg_confidence,
               COUNT(*) FILTER (WHERE f.needs_review) AS pending,
               COUNT(*) FILTER (WHERE f.reviewed_at IS NOT NULL) AS reviewed,
               COUNT(*) FILTER (WHERE {corrected_sql}) AS corrected
        FROM extracted_fields f
        JOIN documents d ON d.id = f.document_id
        WHERE {where}
        GROUP BY f.field_name
        ORDER BY f.field_name
    """)

    review = one(f"""
        SELECT COUNT(*) AS fields_total,
               COUNT(*) FILTER (WHERE f.needs_review) AS pending,
               COUNT(DISTINCT f.document_id) FILTER (WHERE f.needs_review) AS docs_pending,
               COUNT(*) FILTER (WHERE f.reviewed_at IS NOT NULL) AS reviewed,
               COUNT(*) FILTER (WHERE {corrected_sql}) AS corrected,
               COUNT(DISTINCT f.document_id) AS docs_with_fields
        FROM extracted_fields f
        JOIN documents d ON d.id = f.document_id
        WHERE {where}
    """)
    straight_through = one(f"""
        SELECT COUNT(*) AS n FROM (
            SELECT f.document_id
            FROM extracted_fields f
            JOIN documents d ON d.id = f.document_id
            WHERE {where}
            GROUP BY f.document_id
            HAVING bool_and(NOT f.needs_review AND f.reviewed_at IS NULL)
        ) t
    """).n

    # Veinte cubetas de 0.05: el umbral (0.85) cae en un borde y no parte una
    # cubeta en dos. La confianza 1.0 cae en la ultima.
    histogram = rows(f"""
        SELECT LEAST(FLOOR(f.confidence * 20), 19)::int AS bucket, COUNT(*) AS count
        FROM extracted_fields f
        JOIN documents d ON d.id = f.document_id
        WHERE {where}
        GROUP BY 1
    """)
    hist_counts = {r.bucket: r.count for r in histogram}

    # --- OCR --------------------------------------------------------------
    min_conf = float(settings.ocr_min_confidence)
    ocr = one(
        f"""
        SELECT COUNT(*) AS pages,
               COUNT(p.ocr_confidence) AS with_ocr,
               AVG(p.ocr_confidence) AS avg_conf,
               COUNT(*) FILTER (WHERE p.ocr_confidence < :min_conf) AS low
        FROM document_pages p
        JOIN documents d ON d.id = p.document_id
        WHERE {where}
    """,
        min_conf=min_conf,
    )
    bucket_cases = " ".join(
        f"WHEN p.ocr_confidence < {end} THEN {n}" for n, (_, end, _) in enumerate(OCR_BUCKETS)
    )
    ocr_hist = rows(f"""
        SELECT CASE {bucket_cases} ELSE {len(OCR_BUCKETS) - 1} END AS bucket,
               COUNT(*) AS count
        FROM document_pages p
        JOIN documents d ON d.id = p.document_id
        WHERE {where} AND p.ocr_confidence IS NOT NULL
        GROUP BY 1
    """)
    ocr_counts = {r.bucket: r.count for r in ocr_hist}

    return DashboardOverview(
        scope=scope_name,
        generated_at=datetime.now(UTC),
        documents=DocumentStats(
            total=doc.total,
            pages=int(doc.pages),
            by_status=[StatusCount(status=r.status, count=r.count) for r in by_status],
            uploaded_last_30d=doc.last30,
            uploaded_prev_30d=doc.prev30,
            processing_p50_s=_round(doc.p50, 1),
            processing_p90_s=_round(doc.p90, 1),
        ),
        invoices=InvoiceStats(
            count=inv.count,
            with_total=inv.with_total,
            total_sum=float(inv.total_sum),
            tax_sum=float(inv.tax_sum),
            avg_total=_round(inv.avg_total, 2),
            currency=inv.currency,
            earliest_issue_date=inv.earliest,
            latest_issue_date=inv.latest,
        ),
        monthly=[
            MonthPoint(
                month=r.month,
                invoice_count=r.invoice_count,
                total_sum=float(r.total_sum),
                tax_sum=float(r.tax_sum),
            )
            for r in monthly
        ],
        vendors=[
            VendorPoint(
                vendor_name=r.vendor_name,
                invoice_count=r.invoice_count,
                total_sum=float(r.total_sum),
            )
            for r in top_vendors
        ],
        daily=[
            DayPoint(day=r.day, invoice_count=r.invoice_count, total_sum=float(r.total_sum))
            for r in daily
        ],
        daily_end=daily_end,
        vendor_map=[
            VendorTile(
                vendor_name=r.vendor_name,
                invoice_count=r.invoice_count,
                total_sum=float(r.total_sum),
                variants=r.variants,
                invoices=[TileInvoice(**i) for i in (r.invoices or [])],
            )
            for r in tiles
        ],
        vendor_rest=(
            VendorRest(
                vendors=rest.vendors,
                invoice_count=int(rest.invoice_count),
                total_sum=float(rest.total_sum),
            )
            if rest.vendors
            else None
        ),
        categories=[
            CategoryPoint(
                category=r.category,
                # Una clave vieja que ya no esta en la lista se muestra tal cual.
                label=cat.label(r.category) or r.category,
                invoice_count=r.invoice_count,
                total_sum=float(r.total_sum),
            )
            for r in by_category
        ],
        fields=[
            FieldStats(
                field_name=r.field_name,
                extracted=r.extracted,
                missing=r.missing,
                avg_confidence=_round(r.avg_confidence, 4),
                pending=r.pending,
                reviewed=r.reviewed,
                corrected=r.corrected,
            )
            for r in fields
        ],
        review=ReviewStats(
            threshold=float(settings.field_review_threshold),
            fields_total=review.fields_total,
            pending_fields=review.pending,
            documents_pending=review.docs_pending,
            reviewed_fields=review.reviewed,
            corrected_fields=review.corrected,
            straight_through_documents=straight_through,
            documents_with_fields=review.docs_with_fields,
            confidence_histogram=[
                ConfidenceBucket(start=b / 20, end=(b + 1) / 20, count=hist_counts.get(b, 0))
                for b in range(20)
            ],
        ),
        ocr=OcrStats(
            pages=ocr.pages,
            pages_with_ocr=ocr.with_ocr,
            avg_confidence=_round(ocr.avg_conf, 1),
            low_quality_pages=ocr.low,
            min_confidence=min_conf,
            buckets=[
                OcrBucket(
                    label=label, start=start, end=min(end, 100.0), count=ocr_counts.get(n, 0)
                )
                for n, (start, end, label) in enumerate(OCR_BUCKETS)
            ],
        ),
        cost=_cost(db, months) if user.role == Role.admin.value else None,
    )


def _cost(db: Session, months: int) -> CostStatsPanel:
    """Gasto del modelo, de toda la instalacion. Solo lo pide un admin."""
    total = db.execute(
        text("""
        SELECT COUNT(*) AS calls,
               COALESCE(SUM(c.cost_usd), 0) AS cost,
               COALESCE(AVG(c.latency_ms), 0) AS latency,
               COUNT(*) FILTER (WHERE c.was_mocked) AS mocked,
               COUNT(*) FILTER (WHERE c.error IS NOT NULL) AS failed
        FROM llm_calls c
    """)
    ).one()

    # El costo por documento sale solo de las llamadas atadas a un documento
    # (extraccion): mezclar el chat lo inflaria y la proyeccion a mil
    # facturas dejaria de significar lo que dice.
    per_doc = db.execute(
        text("""
        SELECT COUNT(DISTINCT c.document_id) AS docs,
               COALESCE(SUM(c.cost_usd), 0) AS cost
        FROM llm_calls c
        WHERE c.document_id IS NOT NULL
    """)
    ).one()
    docs = per_doc.docs or 0
    doc_cost = float(per_doc.cost)
    per_document = doc_cost / docs if docs else 0.0

    monthly = db.execute(
        text("""
        WITH series AS (
            SELECT generate_series(
                       date_trunc('month', now()) - make_interval(months => :months - 1),
                       date_trunc('month', now()),
                       interval '1 month'
                   ) AS month
        )
        SELECT to_char(s.month, 'YYYY-MM') AS month,
               COALESCE(SUM(c.cost_usd), 0) AS cost,
               COUNT(c.id) AS calls
        FROM series s
        LEFT JOIN llm_calls c ON date_trunc('month', c.created_at) = s.month
        GROUP BY s.month
        ORDER BY s.month
    """),
        {"months": months},
    ).all()

    purposes = db.execute(
        text("""
        SELECT c.purpose AS purpose,
               COUNT(*) AS calls,
               COALESCE(SUM(c.cost_usd), 0) AS cost,
               COALESCE(AVG(c.latency_ms), 0) AS latency
        FROM llm_calls c
        GROUP BY c.purpose
        ORDER BY SUM(c.cost_usd) DESC NULLS LAST
    """)
    ).all()

    return CostStatsPanel(
        total_calls=total.calls,
        total_cost_usd=round(float(total.cost), 6),
        avg_latency_ms=round(float(total.latency), 1),
        mocked_calls=total.mocked,
        failed_calls=total.failed,
        documents_billed=docs,
        cost_per_document_usd=round(per_document, 6),
        projected_cost_per_1000_docs_usd=round(per_document * 1000, 2),
        monthly=[
            CostMonth(month=r.month, cost_usd=round(float(r.cost), 6), calls=r.calls)
            for r in monthly
        ],
        by_purpose=[
            CostPurpose(
                purpose=r.purpose,
                calls=r.calls,
                cost_usd=round(float(r.cost), 6),
                avg_latency_ms=round(float(r.latency), 1),
            )
            for r in purposes
        ],
    )


def _round(value, digits: int) -> float | None:
    return None if value is None else round(float(value), digits)
