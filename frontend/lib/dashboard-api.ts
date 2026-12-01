// Cliente del Panel. Aparte de lib/api.ts para no pisar ese archivo; usa la
// misma convencion: mismo origen (/api), cookie de sesion, 401 -> entrada.
import { API_URL, ApiError, handleUnauthorized, type DocumentStatus } from "@/lib/api";

export type DashboardScope = "all" | "own" | "showcase";

export interface StatusCount {
  status: DocumentStatus;
  count: number;
}

export interface DocumentStats {
  total: number;
  pages: number;
  by_status: StatusCount[];
  uploaded_last_30d: number;
  uploaded_prev_30d: number;
  processing_p50_s: number | null;
  processing_p90_s: number | null;
}

export interface InvoiceStats {
  count: number;
  with_total: number;
  total_sum: number;
  tax_sum: number;
  avg_total: number | null;
  currency: string | null;
  earliest_issue_date: string | null;
  latest_issue_date: string | null;
}

export interface MonthPoint {
  month: string; // "2026-03"
  invoice_count: number;
  total_sum: number;
  tax_sum: number;
}

export interface VendorPoint {
  vendor_name: string;
  invoice_count: number;
  total_sum: number;
}

export interface FieldStats {
  field_name: string;
  extracted: number;
  missing: number;
  avg_confidence: number | null;
  pending: number;
  reviewed: number;
  corrected: number;
}

export interface ConfidenceBucket {
  start: number;
  end: number;
  count: number;
}

export interface ReviewStats {
  threshold: number;
  fields_total: number;
  pending_fields: number;
  documents_pending: number;
  reviewed_fields: number;
  corrected_fields: number;
  straight_through_documents: number;
  documents_with_fields: number;
  confidence_histogram: ConfidenceBucket[];
}

export interface OcrBucket {
  label: string;
  start: number;
  end: number;
  count: number;
}

export interface OcrStats {
  pages: number;
  pages_with_ocr: number;
  avg_confidence: number | null;
  low_quality_pages: number;
  min_confidence: number;
  buckets: OcrBucket[];
}

export interface CostMonth {
  month: string;
  cost_usd: number;
  calls: number;
}

export interface CostPurpose {
  purpose: string;
  calls: number;
  cost_usd: number;
  avg_latency_ms: number;
}

export interface CostPanel {
  total_calls: number;
  total_cost_usd: number;
  avg_latency_ms: number;
  mocked_calls: number;
  failed_calls: number;
  documents_billed: number;
  cost_per_document_usd: number;
  projected_cost_per_1000_docs_usd: number;
  monthly: CostMonth[];
  by_purpose: CostPurpose[];
}

export interface DashboardOverview {
  scope: DashboardScope;
  generated_at: string;
  documents: DocumentStats;
  invoices: InvoiceStats;
  monthly: MonthPoint[];
  vendors: VendorPoint[];
  fields: FieldStats[];
  review: ReviewStats;
  ocr: OcrStats;
  // Solo llega para admins.
  cost: CostPanel | null;
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  handleUnauthorized(response);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      typeof body?.detail === "string" ? body.detail : `Error ${response.status}`,
    );
  }
  return response.json() as Promise<T>;
}

export const dashboardApi = {
  overview: (months = 36, signal?: AbortSignal) =>
    get<DashboardOverview>(`/dashboard/overview?months=${months}`, signal),
};
