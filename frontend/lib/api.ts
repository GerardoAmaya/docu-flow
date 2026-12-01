// Cliente de la API. Todo pasa por aqui para que el manejo de errores y la
// URL base vivan en un solo lugar.

// Mismo origen: Next reenvia /api a la VM (ver next.config.ts). La sesion es
// una cookie HttpOnly que el navegador manda solo; aqui no se toca ningun token.
export const API_URL = "/api";

export type DocumentStatus =
  | "pending"
  | "ocr_running"
  | "extracting"
  | "embedding"
  | "needs_review"
  | "completed"
  | "failed";

export interface DocumentSummary {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: DocumentStatus;
  page_count: number | null;
  uploaded_at: string;
  error_message: string | null;
}

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExtractedFieldData {
  id: string;
  document_id: string;
  field_name: string;
  value_text: string | null;
  corrected_value: string | null;
  confidence: number;
  page_number: number | null;
  bbox: BBox | null;
  source_snippet: string | null;
  needs_review: boolean;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

export interface PageSummary {
  id: string;
  page_number: number;
  width_px: number | null;
  height_px: number | null;
  ocr_confidence: number | null;
  // La pagina quedo bajo el umbral de OCR del servidor.
  low_quality: boolean;
}

// --- Sesion ---

export type Permission =
  | "view"
  | "upload"
  | "correct"
  | "reprocess"
  | "chat"
  | "manage_users";

export type Role = "admin" | "reviewer" | "demo";

export interface Profile {
  email: string;
  role: Role;
  display_name: string | null;
  picture_url: string | null;
  permissions: Permission[];
  chat_quota: { used: number; limit: number; remaining: number };
}

/** Error con el codigo HTTP, para decidir que decirle a la persona. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** El mensaje que la API puso en `detail`, o uno generico si no hay. */
async function errorFrom(response: Response): Promise<ApiError> {
  let message = `Error ${response.status}`;
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") message = body.detail;
  } catch {
    /* sin cuerpo JSON: queda el generico */
  }
  return new ApiError(response.status, message);
}

// Sin sesion (o con una que ya no vale) se vuelve a la entrada. Un 403 no:
// es una accion que esta cuenta no puede hacer, y la pantalla lo explica.
export function handleUnauthorized(response: Response): void {
  if (response.status === 401 && typeof window !== "undefined") {
    if (window.location.pathname !== "/entrar") window.location.href = "/entrar";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
    credentials: "same-origin",
  });
  handleUnauthorized(response);
  if (!response.ok) throw await errorFrom(response);
  return response.json() as Promise<T>;
}

export const authApi = {
  // Navegacion completa, no fetch: Google tiene que ver el navegador.
  googleStartUrl: `${API_URL}/auth/google/start`,

  me: async (): Promise<Profile | null> => {
    const response = await fetch(`${API_URL}/auth/me`, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw await errorFrom(response);
    return response.json();
  },

  demo: () => request<Profile>("/auth/demo", { method: "POST" }),

  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
};

export interface AdminUser {
  id: string;
  email: string;
  display_name: string | null;
  picture_url: string | null;
  role: Exclude<Role, "demo">;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string | null;
  chat_calls: number;
  cost_usd: number;
}

export interface AdminOverview {
  demo: {
    enabled: boolean;
    chat_today: number;
    chat_limit_per_day: number;
    chat_limit_per_visitor: number;
    last_login_at: string | null;
    chat_calls_total: number;
    cost_usd_total: number;
  };
  month_cost_usd: number;
}

export const adminApi = {
  users: () => request<{ items: AdminUser[] }>("/admin/users"),
  overview: () => request<AdminOverview>("/admin/overview"),
  create: (email: string, role: AdminUser["role"]) =>
    request<AdminUser>("/admin/users", {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  update: (id: string, changes: Partial<Pick<AdminUser, "role" | "is_active">>) =>
    request<AdminUser>(`/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(changes),
    }),
};

export const api = {
  listDocuments: () =>
    request<{ items: DocumentSummary[]; total: number }>("/documents?limit=100"),

  getDocument: (id: string) => request<DocumentSummary>(`/documents/${id}`),

  listPages: (id: string) =>
    request<{ items: PageSummary[] }>(`/documents/${id}/pages`),

  listFields: (id: string) =>
    request<{ items: ExtractedFieldData[] }>(`/documents/${id}/fields`),

  // Quien corrige lo pone la API desde la sesion, no el cliente.
  correctField: (fieldId: string, value: string) =>
    request<ExtractedFieldData>(`/fields/${fieldId}`, {
      method: "PATCH",
      body: JSON.stringify({ corrected_value: value }),
    }),

  reprocess: (id: string) =>
    request<DocumentSummary>(`/documents/${id}/reprocess`, { method: "POST" }),

  // Mismo origen: el <img> manda la cookie solo, sin token en la URL.
  pageImageUrl: (documentId: string, pageNumber: number) =>
    `${API_URL}/documents/${documentId}/pages/${pageNumber}/image`,
};

// Etiquetas en el idioma del usuario, no los nombres de columna de la base.
export const FIELD_LABELS: Record<string, string> = {
  vendor_name: "Proveedor",
  vendor_tax_id: "NIT del proveedor",
  buyer_name: "Cliente",
  buyer_tax_id: "NIT del cliente",
  invoice_number: "Número de factura",
  issue_date: "Fecha de emisión",
  due_date: "Vencimiento",
  currency: "Moneda",
  subtotal: "Subtotal",
  tax_amount: "IVA",
  total: "Total",
};

// Campos que se muestran alineados por dígito.
export const NUMERIC_FIELDS = new Set([
  "subtotal",
  "tax_amount",
  "total",
  "vendor_tax_id",
  "buyer_tax_id",
  "invoice_number",
]);

export interface ReviewQueueItem {
  document_id: string;
  filename: string;
  status: DocumentStatus;
  pending_fields: number;
  lowest_confidence: number;
}

export interface AggregateSummary {
  invoice_count: number;
  invoices_with_total: number;
  subtotal_sum: number;
  tax_sum: number;
  total_sum: number;
  earliest_issue_date: string | null;
  latest_issue_date: string | null;
  by_vendor: { vendor_name: string; invoice_count: number; total_sum: number }[];
}

export interface Citation {
  quote: string;
  document_id: string;
  filename: string;
  page_number: number | null;
  bbox: BBox | null;
}

export type ChatStage =
  | { type: "stage"; stage: "started" | "searching" | "verifying" }
  | { type: "stage"; stage: "waiting"; seconds: number }
  | { type: "stage"; stage: "answering"; excerpts: number };

export interface ChatAnswer {
  question: string;
  answer: string;
  sufficient_context: boolean;
  retrieved_chunks: number;
  discarded_citations: number;
  is_aggregate_question: boolean;
  covers_full_corpus: boolean;
  citations: Citation[];
  quota_remaining: number | null;
}

export const extraApi = {
  reviewQueue: () =>
    request<{ items: ReviewQueueItem[] }>("/review/queue"),

  summary: () => request<AggregateSummary>("/invoices/summary"),

  ask: (question: string) =>
    request<ChatAnswer>("/chat", {
      method: "POST",
      body: JSON.stringify({ question }),
    }),

  /**
   * La misma pregunta, recibiendo las etapas mientras ocurren (NDJSON).
   * Si algun proxy acumula el stream, las etapas llegan juntas al final y la
   * respuesta igual llega: el progreso es un extra, no una dependencia.
   */
  askStream: async (question: string, onStage: (stage: ChatStage) => void): Promise<ChatAnswer> => {
    const response = await fetch(`${API_URL}/chat/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
      credentials: "same-origin",
      cache: "no-store",
    });
    handleUnauthorized(response);
    if (!response.ok || !response.body) throw await errorFrom(response);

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
        if (event.type === "stage") onStage(event as ChatStage);
        else if (event.type === "result") return event.data as ChatAnswer;
        else if (event.type === "error") throw new ApiError(500, event.message);
      }
    }
    throw new ApiError(500, "La respuesta se cortó antes de terminar.");
  },
};

/** Formatea montos como dinero, con el signo pegado al numero. */
export function money(value: number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined) return "—";
  return `${currency} ${value.toLocaleString("es-SV", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
