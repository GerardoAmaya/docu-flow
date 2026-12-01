"""API response schemas. Kept separate from ORM models so the database can
change shape without breaking the contract the frontend depends on."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.core.config import settings
from app.models import DocumentStatus
from app.services import categories
from app.services import dte as dte_service


class DocumentSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    mime_type: str
    size_bytes: int
    status: DocumentStatus
    page_count: int | None = None
    uploaded_at: datetime
    processed_at: datetime | None = None
    error_message: str | None = None
    # Solo para admins, y solo si el documento es de otra persona: el demo
    # es publico y no tiene por que ver correos.
    owner_email: str | None = None
    # De la factura, si ya se extrajo: categoria (clave) y proveedor (el
    # nombre canonico o, si no hay, el leido).
    category: str | None = None
    vendor: str | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def source(self) -> str:
        """De donde salen los datos: "dte" (JSON de Hacienda) o "file" (OCR)."""
        return "dte" if self.mime_type == "application/json" else "file"


class UploadResponse(BaseModel):
    document: DocumentSummary
    # True cuando el archivo ya existia: no se reprocesa ni se cobran tokens.
    duplicate: bool = Field(description="True if this exact file was already uploaded before.")


class DocumentList(BaseModel):
    items: list[DocumentSummary]
    total: int
    limit: int
    offset: int


class PageSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    page_number: int
    width_px: int | None = None
    height_px: int | None = None
    ocr_confidence: float | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def low_quality(self) -> bool:
        """La pagina quedo bajo el umbral de OCR: es esperable que falten datos.

        Se calcula aqui y no en el cliente para que el umbral viva en un solo
        lugar (OCR_MIN_CONFIDENCE).
        """
        return (
            self.ocr_confidence is not None
            and self.ocr_confidence < settings.ocr_min_confidence
        )


class PageDetail(PageSummary):
    ocr_text: str | None = None
    # Palabras con bbox normalizado 0-1: [{"text","conf","x","y","w","h"}, ...]
    ocr_words: list[dict] | None = None


class PageList(BaseModel):
    items: list[PageSummary]


class InvoiceDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    vendor_name: str | None = None
    vendor_tax_id: str | None = None
    buyer_name: str | None = None
    buyer_tax_id: str | None = None
    invoice_number: str | None = None
    issue_date: date | None = None
    due_date: date | None = None
    currency: str | None = None
    subtotal: float | None = None
    tax_amount: float | None = None
    total: float | None = None
    line_items: list[dict] | None = None
    # Nombre bajo el que se agrupan las variantes del proveedor.
    vendor_canonical: str | None = None
    category: str | None = None
    # El JSON original del DTE. No sale tal cual: la interfaz recibe `dte`.
    source_payload: dict | None = Field(default=None, exclude=True)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def category_label(self) -> str | None:
        return categories.label(self.category)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def dte(self) -> dict | None:
        """La factura electronica lista para mostrar, si vino de un DTE."""
        return dte_service.summarize(self.source_payload)


class CategoryUpdate(BaseModel):
    category: str = Field(description="Clave de la categoria, ver GET /invoices/categories.")


class CategoryOut(BaseModel):
    category: str
    category_label: str


class CategoryOption(BaseModel):
    key: str
    label: str


class FieldDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    document_id: uuid.UUID
    field_name: str
    value_text: str | None = None
    corrected_value: str | None = None
    confidence: float
    page_number: int | None = None
    bbox: dict | None = None
    source_snippet: str | None = None
    needs_review: bool
    reviewed_at: datetime | None = None
    reviewed_by: str | None = None


class FieldList(BaseModel):
    items: list[FieldDetail]


class FieldCorrection(BaseModel):
    corrected_value: str | None = Field(
        default=None, description="Valor correcto segun el revisor. null borra el campo."
    )
    reviewed_by: str | None = Field(default=None, max_length=256)


class ReviewQueueItem(BaseModel):
    document_id: uuid.UUID
    filename: str
    status: DocumentStatus
    pending_fields: int
    lowest_confidence: float


class ReviewQueue(BaseModel):
    items: list[ReviewQueueItem]


class CostStats(BaseModel):
    total_calls: int
    input_tokens: int
    output_tokens: int
    total_cost_usd: float
    avg_latency_ms: float
    mocked_calls: int
    failed_calls: int
    documents_processed: int
    cost_per_document_usd: float
    projected_cost_per_1000_docs_usd: float


class SearchResult(BaseModel):
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    page_number: int | None = None
    content: str
    score: float
    # Posicion en cada una de las dos ramas. None significa que esa rama no
    # encontro el fragmento, lo que hace visible el aporte de cada indice.
    vector_rank: int | None = None
    text_rank: int | None = None


class SearchResponse(BaseModel):
    query: str
    items: list[SearchResult]


class ChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    top_k: int = Field(default=8, ge=1, le=20)
    # Limita la busqueda a un documento. Util para "preguntale a esta factura".
    document_id: uuid.UUID | None = None


class CitationOut(BaseModel):
    quote: str
    document_id: uuid.UUID
    filename: str
    page_number: int | None = None
    # Zona de la pagina que respalda la cita, normalizada 0-1.
    bbox: dict | None = None


class ChatResponse(BaseModel):
    question: str
    answer: str
    sufficient_context: bool
    retrieved_chunks: int
    discarded_citations: int
    # True cuando la pregunta pide una suma, conteo o extremo. Si ademas
    # covers_full_corpus es False, la respuesta cubre solo la muestra
    # recuperada y el cliente deberia consultar /invoices/summary.
    is_aggregate_question: bool = False
    covers_full_corpus: bool = False
    citations: list[CitationOut]
    # Preguntas que le quedan hoy a esta sesion. La interfaz lo muestra para
    # que el tope no llegue por sorpresa.
    quota_remaining: int | None = None


class VendorTotal(BaseModel):
    vendor_name: str
    invoice_count: int
    total_sum: float


class AggregateSummary(BaseModel):
    invoice_count: int
    # Cuantas de esas facturas tienen total extraido. La diferencia entre
    # ambos numeros es la cobertura real detras de las sumas.
    invoices_with_total: int
    subtotal_sum: float
    tax_sum: float
    total_sum: float
    earliest_issue_date: date | None = None
    latest_issue_date: date | None = None
    by_vendor: list[VendorTotal]


class VendorGroup(BaseModel):
    canonical_name: str
    invoice_count: int
    total_sum: float
    # Todas las variantes de escritura que se fusionaron en este grupo.
    # Exponerlas deja auditar la decision en vez de confiar a ciegas.
    variants: list[str]
    merged: bool


class VendorGroupList(BaseModel):
    threshold: float
    items: list[VendorGroup]
