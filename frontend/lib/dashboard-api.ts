// Cliente del Panel. Aparte de lib/api.ts para no pisar ese archivo; usa la
// misma convencion: mismo origen (/api), cookie de sesion, 401 -> entrada.
import { API_URL, ApiError, handleUnauthorized, type DocumentStatus } from "@/lib/api";
import { pageText } from "@/lib/i18n/config";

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

export interface DayPoint {
  day: string; // "2026-03-14"
  invoice_count: number;
  total_sum: number;
}

export interface TileInvoice {
  document_id: string;
  invoice_number: string | null;
  issue_date: string | null;
  total: number | null;
}

export interface VendorTile {
  vendor_name: string;
  invoice_count: number;
  total_sum: number;
  invoices: TileInvoice[];
  // Cuantos nombres distintos se unificaron en este proveedor.
  variants?: number;
}

export interface CategoryPoint {
  category: string; // "alimentos" o "sin_categoria"
  label: string;
  invoice_count: number;
  total_sum: number;
}

export interface VendorRest {
  vendors: number;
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
  daily: DayPoint[];
  daily_end: string; // "2026-07-25"
  vendor_map: VendorTile[];
  vendor_rest: VendorRest | null;
  // Ordenadas por total, de mayor a menor. Puede faltar en servidores viejos.
  categories?: CategoryPoint[];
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

// --- Analista IA ---

export type AnalystEvent =
  | { type: "stage"; stage: "started" | "thinking" | "answering" }
  | { type: "stage"; stage: "tool"; name: string; label: string };

export interface AnalystInvoice {
  document_id: string;
  filename: string;
  vendor_name: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  total: number | null;
  currency: string;
  needs_review: boolean;
}

export type AnalystChart =
  | { kind: "monthly"; data: MonthPoint[] }
  | {
      kind: "vendors";
      data: { vendor_name: string; invoice_count: number; total_sum: number; share_of_total: number | null }[];
    };

export interface AnalystAnswer {
  question: string;
  answer: string;
  steps: { name: string; label: string }[];
  documents: AnalystInvoice[];
  chart: AnalystChart | null;
  quota_remaining: number | null;
}

/**
 * Pregunta al analista y recibe las etapas mientras ocurren (NDJSON): cada
 * consulta que corre llega como un evento, y al final la respuesta.
 */
export async function askAnalyst(
  question: string,
  history: { question: string; answer: string }[],
  onEvent: (event: AnalystEvent) => void,
  signal?: AbortSignal,
): Promise<AnalystAnswer> {
  const response = await fetch(`${API_URL}/analyst/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, history: history.slice(-4) }),
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  handleUnauthorized(response);
  if (!response.ok || !response.body) {
    let message = `Error ${response.status}`;
    try {
      const body = await response.json();
      if (typeof body?.detail === "string") message = body.detail;
    } catch {
      /* sin cuerpo JSON */
    }
    throw new ApiError(response.status, message);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.type === "stage") onEvent(event as AnalystEvent);
      else if (event.type === "result") return event.data as AnalystAnswer;
      else if (event.type === "error") throw new ApiError(500, event.message);
    }
  }
  throw new ApiError(
    500,
    pageText("La respuesta se cortó antes de terminar.", "The response was cut off before it finished."),
  );
}
