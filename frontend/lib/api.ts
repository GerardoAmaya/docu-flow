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
  // Solo llega a un admin, y solo en documentos de otra persona.
  owner_email?: string | null;
  // Categoria de gasto y proveedor unificado de su factura, si ya la tiene.
  category?: string | null;
  vendor?: string | null;
  // "dte": JSON de factura electronica de Hacienda (sin paginas ni OCR).
  source?: "dte" | "file";
}

export interface InvoiceDetail {
  id: string;
  document_id: string;
  vendor_name: string | null;
  vendor_tax_id: string | null;
  buyer_name: string | null;
  buyer_tax_id: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  due_date: string | null;
  currency: string | null;
  subtotal: number | null;
  tax_amount: number | null;
  total: number | null;
  category?: string | null;
  category_label?: string | null;
  // El nombre con el que se agrupa el proveedor en reportes.
  vendor_canonical?: string | null;
  // Solo si vino del JSON de una factura electronica (DTE de Hacienda).
  dte?: DteView | null;
}

export interface DteParty {
  nombre: string | null;
  nombre_comercial: string | null;
  // NIT o documento, ya con guiones.
  documento: string | null;
  nrc: string | null;
  actividad: string | null;
  correo: string | null;
}

export interface DteView {
  tipo_dte: string;
  tipo_label: string;
  version: number | null;
  ambiente: string | null;
  numero_control: string | null;
  codigo_generacion: string | null;
  sello_recibido: string | null;
  fecha_emision: string | null;
  hora_emision: string | null;
  moneda: string | null;
  emisor: DteParty;
  receptor: DteParty | null;
  receptor_rol: string;
  items: {
    numero: number | null;
    descripcion: string;
    cantidad: number | null;
    precio_unitario: number | null;
    descuento: number;
    monto: number | null;
  }[];
  // Lineas del resumen con valor, en el orden del PDF. `path`: ruta en el JSON.
  totales: { label: string; amount: number; path: string }[];
  condicion_operacion: string | null;
  total_letras: string | null;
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
  | "manage_users"
  | "delete_documents"
  | "delete_own_documents";

export type Role = "admin" | "reviewer" | "demo";

export interface Profile {
  email: string;
  role: Role;
  display_name: string | null;
  picture_url: string | null;
  permissions: Permission[];
  chat_quota: { used: number; limit: number; remaining: number };
  // null si la cuenta no sube. limit/remaining null = sin tope (admin).
  upload_quota: {
    used: number;
    limit: number | null;
    remaining: number | null;
    max_pages: number | null;
    max_upload_mb: number;
  } | null;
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
  documents: number;
  // Lo que rige (propio o por defecto). null = sin tope.
  max_documents: number | null;
  max_documents_custom: boolean;
  chat_per_day: number;
  chat_per_day_custom: boolean;
  max_pages: number | null;
}

export interface QuotaChanges {
  // null vuelve al valor por defecto del rol.
  max_documents?: number | null;
  chat_per_day?: number | null;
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
  storage: {
    total_bytes: number;
    used_bytes: number;
    free_bytes: number;
    uploads_bytes: number;
    pages_bytes: number;
    documents: number;
  };
  defaults: {
    reviewer_max_documents: number;
    reviewer_chat_per_day: number;
    reviewer_max_pages: number;
  };
}

export interface ActivityActor {
  name: string | null;
  email: string | null;
  role: Role | null;
  picture_url: string | null;
}

export type ActivityEvent = {
  id: string;
  at: string;
  actor: ActivityActor;
  document_id?: string;
  filename?: string;
} & (
  | { kind: "login" | "authorized" | "upload" }
  | { kind: "processed"; status: DocumentStatus }
  | { kind: "failed"; detail: string | null }
  | { kind: "corrected" | "confirmed"; field: string; before: string | null; after: string | null }
  | { kind: "question"; cost_usd: number; failed: boolean }
);

export const adminApi = {
  users: () => request<{ items: AdminUser[] }>("/admin/users"),
  purge: (id: string) =>
    request<{ deleted: number; freed_bytes: number; skipped: number }>(
      `/admin/users/${id}/purge`,
      { method: "POST" },
    ),
  activity: (limit = 40) => request<{ items: ActivityEvent[] }>(`/admin/activity?limit=${limit}`),
  overview: () => request<AdminOverview>("/admin/overview"),
  create: (email: string, role: AdminUser["role"]) =>
    request<AdminUser>("/admin/users", {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  update: (
    id: string,
    changes: Partial<Pick<AdminUser, "role" | "is_active">> & QuotaChanges,
  ) =>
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

  // Solo admin. Borra el documento, sus paginas y su indice.
  deleteDocument: (id: string) =>
    request<{ deleted: number; freed_bytes: number }>(`/documents/${id}`, { method: "DELETE" }),

  // 404 si todavia no se extrajo la factura.
  getInvoice: (id: string) => request<InvoiceDetail>(`/documents/${id}/invoice`),

  setCategory: (id: string, category: string) =>
    request<{ category: string; category_label: string }>(`/documents/${id}/category`, {
      method: "PUT",
      body: JSON.stringify({ category }),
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

/** 1536000 -> "1.5 MB". */
export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toLocaleString("es-SV", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}
