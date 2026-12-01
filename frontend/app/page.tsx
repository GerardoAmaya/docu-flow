"use client";

/**
 * Facturas: el libro contable de un vistazo.
 *
 * Arriba las cifras, despues lo que espera a una persona y al final todo lo
 * leido. La cola de revision va antes que la lista a proposito: es lo unico
 * de esta pantalla que pide hacer algo.
 */
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Search,
  X,
  Lock,
  Receipt,
  ScanSearch,
  TriangleAlert,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { toast } from "sonner";

import { CountUp } from "@/components/CountUp";
import {
  ConfidenceBar,
  FileGlyph,
  IN_PROGRESS,
  StatusPill,
  ago,
} from "@/components/docs/Status";
import { CategoryChip } from "@/components/docs/CategoryPicker";
import { ExportButton } from "@/components/ExportButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  API_URL,
  AggregateSummary,
  ApiError,
  DocumentSummary,
  ReviewQueueItem,
  api,
  extraApi,
  handleUnauthorized,
} from "@/lib/api";
import { CATEGORIES, categoryMeta, UNCATEGORIZED } from "@/lib/categories";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

type Filter = "all" | "review" | "done" | "working" | "failed";

// Ocho por pagina: cabe sin scroll en una laptop junto con las cifras.
const PAGE_SIZE = 8;

const FILTERS: { value: Filter; label: string; match: (d: DocumentSummary) => boolean }[] = [
  { value: "all", label: "Todas", match: () => true },
  { value: "review", label: "Por revisar", match: (d) => d.status === "needs_review" },
  { value: "done", label: "Verificadas", match: (d) => d.status === "completed" },
  { value: "working", label: "En proceso", match: (d) => IN_PROGRESS.has(d.status) },
  { value: "failed", label: "Fallidas", match: (d) => d.status === "failed" },
];

// Tiene factura extraida (o deberia): solo esas pueden estar "sin clasificar".
function isInvoice(d: DocumentSummary): boolean {
  return d.status === "completed" || d.status === "needs_review";
}

export default function HomePage() {
  const { can, profile, isDemo, refresh: refreshSession } = useSession();
  const still = useReducedMotion();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [summary, setSummary] = useState<AggregateSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Subida en curso: cual va y de cuantas. null = nada subiendo.
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  // "all" o la clave de una categoria; "sin_categoria" = facturas sin clasificar.
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(1);

  const refresh = useCallback(async () => {
    try {
      const [docs, q] = await Promise.all([api.listDocuments(), extraApi.reviewQueue()]);
      setDocuments(docs.items);
      setQueue(q.items);
      setError(null);
      // El resumen puede no existir si todavia no se extrajo ninguna factura.
      try {
        setSummary(await extraApi.summary());
      } catch {
        setSummary(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Mientras haya documentos en proceso se refresca solo: el pipeline es
  // asincrono y sin esto habria que recargar a mano.
  const working = documents.some((d) => IN_PROGRESS.has(d.status));
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [working, refresh]);

  /** Sube una por una: el worker de la VM procesa de a una y asi el cupo
   * se respeta en orden. Se detiene al primer rechazo por cupo. */
  async function upload(picked: File[]) {
    if (picked.length === 0) return;
    const quota = profile?.upload_quota;
    // El peso se revisa aqui: subir 20 MB para que la API los rechace gasta
    // datos y tiempo de quien sube.
    const maxBytes = (quota?.max_upload_mb ?? 25) * 1024 * 1024;
    const heavy = picked.filter((f) => f.size > (isJson(f) ? MAX_JSON_BYTES : maxBytes));
    if (heavy.length > 0) {
      toast.error(
        heavy.length === 1 ? "Un archivo pesa demasiado" : `${heavy.length} archivos pesan demasiado`,
        {
          description: `El máximo es ${quota?.max_upload_mb ?? 25} MB por archivo (1 MB si es JSON): ${heavy
            .slice(0, 3)
            .map((f) => f.name)
            .join(", ")}`,
        },
      );
      picked = picked.filter((f) => !heavy.includes(f));
      if (picked.length === 0) return;
    }
    let files = picked;
    if (quota?.remaining != null && files.length > quota.remaining) {
      files = picked.slice(0, quota.remaining);
      toast.warning(
        quota.remaining === 0
          ? "Ya usaste todo tu cupo de facturas"
          : `Solo caben ${quota.remaining} más en tu cupo`,
        {
          description:
            quota.remaining === 0
              ? `Tu cuenta permite ${quota.limit}. Pide más a quien administra DocuFlow.`
              : `Se suben las primeras ${quota.remaining} de ${picked.length}.`,
        },
      );
      if (files.length === 0) return;
    }

    let received = 0;
    let duplicates = 0;
    const failed: string[] = [];
    setUploading({ done: 0, total: files.length });
    for (const [i, file] of files.entries()) {
      try {
        const body = new FormData();
        body.append("file", file);
        const response = await fetch(`${API_URL}/documents`, {
          method: "POST",
          body,
          credentials: "same-origin",
        });
        handleUnauthorized(response);
        if (!response.ok) {
          const detail = await response.json().catch(() => null);
          throw new ApiError(response.status, detail?.detail ?? `Error ${response.status}`);
        }
        const result = await response.json();
        if (result.duplicate) duplicates += 1;
        else received += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failed.push(`${file.name}: ${message}`);
        // Sin cupo, las siguientes fallarian igual.
        if (err instanceof ApiError && err.status === 403) break;
      } finally {
        setUploading({ done: i + 1, total: files.length });
      }
      // La lista se va llenando mientras sube, no al final.
      if (files.length > 1 && i % 3 === 2) refresh();
    }
    setUploading(null);
    await Promise.all([refresh(), refreshSession()]);

    if (received + duplicates > 0) {
      toast.success(
        files.length === 1
          ? duplicates
            ? "Ya estaba cargada"
            : "Factura recibida"
          : `${received} ${received === 1 ? "factura recibida" : "facturas recibidas"}`,
        {
          description:
            duplicates && files.length > 1
              ? `${duplicates} ya existían y no se volvieron a procesar.`
              : duplicates
                ? `${files[0].name} es idéntica a una que ya existe.`
                : "Entran a la cola: OCR, extracción e índice. La lista se actualiza sola.",
        },
      );
    }
    if (failed.length > 0) {
      toast.error(
        failed.length === 1
          ? "Un archivo no se pudo subir"
          : `${failed.length} archivos no se pudieron subir`,
        { description: failed.slice(0, 3).join(" · ") },
      );
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (!can("upload")) return;
    upload(Array.from(e.dataTransfer.files ?? []));
  }

  const pendingFields = queue.reduce((n, item) => n + item.pending_fields, 0);
  // El buscador ignora mayusculas y acentos: "factura" encuentra "Factura_ñ".
  const normalize = (v: string) =>
    v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const matching = useMemo(() => {
    const q = normalize(query.trim());
    const byStatus = FILTERS.find((f) => f.value === filter)!.match;
    // La busqueda tambien encuentra por proveedor y por categoria.
    const haystack = (d: DocumentSummary) =>
      normalize(
        [d.filename, d.vendor ?? "", d.category ? categoryMeta(d.category).label : ""].join(" "),
      );
    const byCategory = (d: DocumentSummary) =>
      category === "all" ||
      (category === UNCATEGORIZED ? isInvoice(d) && !d.category : d.category === category);
    return documents.filter((d) => byStatus(d) && byCategory(d) && (!q || haystack(d).includes(q)));
  }, [documents, filter, query, category]);
  // Solo se ofrecen las categorias que aparecen en la lista.
  const present = useMemo(() => {
    const keys = new Set(documents.map((d) => d.category).filter(Boolean));
    return {
      categories: CATEGORIES.filter((c) => keys.has(c.key)),
      uncategorized: documents.some((d) => isInvoice(d) && !d.category),
    };
  }, [documents]);
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = matching.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Cambiar el filtro o la busqueda vuelve a la primera pagina: quedarse en
  // la 3 de un resultado que ahora tiene una sola pagina muestra la nada.
  useEffect(() => setPage(1), [filter, query, category]);
  const firstName = profile?.display_name?.split(" ")[0];

  return (
    <main className="pagina-entra relative isolate mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-6">
      <div
        aria-hidden
        className="renglones pointer-events-none absolute top-0 left-1/2 -z-10 h-72 w-screen -translate-x-1/2 [mask-image:linear-gradient(to_bottom,#000,transparent)]"
      />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            {isDemo ? "Modo demo · solo exploración" : firstName ? `Hola, ${firstName}` : "Hola"}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Facturas</h1>
          <p className="mt-2 max-w-xl text-pretty text-muted-foreground">
            Cada documento se lee, se extrae y se marca lo dudoso para que una persona lo
            confirme antes de darlo por bueno.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-2">
            {documents.length > 0 && <ExportButton className="h-10 px-3" />}
            <UploadButton
              canUpload={can("upload")}
              uploading={uploading}
              onPick={(files) => upload(files)}
            />
          </div>
          {profile?.upload_quota?.limit != null && (
            <p className="figure text-xs text-muted-foreground">
              {profile.upload_quota.used} de {profile.upload_quota.limit} facturas
              {profile.upload_quota.max_pages != null &&
                ` · ${profile.upload_quota.max_pages} págs. y ${profile.upload_quota.max_upload_mb} MB c/u`}
            </p>
          )}
        </div>
      </header>

      <Stats summary={summary} pendingFields={pendingFields} loading={loading} />

      <AnimatePresence initial={false}>
        {queue.length > 0 && (
          <motion.section
            initial={still ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-10"
            aria-labelledby="cola"
          >
            <div className="flex items-center gap-2">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-resaltador opacity-75 motion-reduce:hidden" />
                <span className="relative inline-flex size-2 rounded-full bg-resaltador" />
              </span>
              <h2 id="cola" className="text-lg font-semibold tracking-tight">
                Esperan tu revisión
              </h2>
              <span className="figure text-sm text-muted-foreground">{queue.length}</span>
            </div>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {queue.map((item, i) => (
                <motion.li
                  key={item.document_id}
                  initial={still ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: still ? 0 : i * 0.05, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                >
                  <Link
                    href={`/documents/${item.document_id}`}
                    className="group relative block overflow-hidden rounded-xl border border-atencion-tinta/25 bg-atencion-lavado p-4 transition-all hover:-translate-y-0.5 hover:shadow-[0_16px_40px_-24px_color-mix(in_oklab,var(--resaltador)_90%,transparent)] active:scale-[0.99]"
                  >
                    <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-resaltador" />
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 truncate font-medium">{item.filename}</span>
                      <ArrowUpRight className="size-4 shrink-0 text-atencion-tinta transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3 text-sm">
                      <span className="inline-flex items-center gap-1.5 text-atencion-tinta">
                        <TriangleAlert className="size-3.5" aria-hidden />
                        {item.pending_fields} {item.pending_fields === 1 ? "campo" : "campos"}
                      </span>
                      <span className="flex items-center gap-2">
                        <ConfidenceBar value={item.lowest_confidence} flagged />
                        <span className="figure text-xs text-atencion-tinta">
                          {Math.round(item.lowest_confidence * 100)}%
                        </span>
                      </span>
                    </div>
                  </Link>
                </motion.li>
              ))}
            </ul>
          </motion.section>
        )}
      </AnimatePresence>

      <section
        className="mt-10"
        aria-labelledby="todas"
        onDragOver={(e) => {
          if (!can("upload")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="todas" className="text-lg font-semibold tracking-tight">
            Todos los documentos
          </h2>
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
          <div role="tablist" aria-label="Filtrar documentos" className="flex flex-wrap gap-1">
            {FILTERS.map((f) => {
              const count = documents.filter(f.match).length;
              if (f.value !== "all" && count === 0) return null;
              const active = filter === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    "relative rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="doc-filter"
                      transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 35 }}
                      className="absolute inset-0 rounded-full bg-primary"
                    />
                  )}
                  <span className="relative">
                    {f.label} <span className="opacity-70">{count}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
          {(present.categories.length > 0 || category !== "all") && (
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger
                size="sm"
                aria-label="Filtrar por categoría"
                className={cn(
                  "h-8 max-w-44 shrink-0 bg-card/70 text-xs",
                  category !== "all" && "border-primary/50 text-foreground",
                )}
              >
                <SelectValue placeholder="Categoría" />
              </SelectTrigger>
              <SelectContent position="popper" align="end" className="w-64">
                <SelectItem value="all">Todas las categorías</SelectItem>
                <SelectSeparator />
                {present.categories.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    <c.icon className="size-3.5" style={{ color: c.color }} aria-hidden />
                    {c.label}
                  </SelectItem>
                ))}
                {present.uncategorized && (
                  <SelectItem value={UNCATEGORIZED}>
                    {(() => {
                      const m = categoryMeta(null);
                      return <m.icon className="size-3.5 text-muted-foreground" aria-hidden />;
                    })()}
                    Sin clasificar
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          )}
          <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Archivo o proveedor"
              aria-label="Buscar documentos por archivo, proveedor o categoría"
              className="h-8 bg-card/70 pr-8 pl-8 text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Limpiar búsqueda"
                className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          </div>
          </div>
        </div>

        <div
          className={cn(
            "relative mt-4 overflow-hidden rounded-2xl border bg-card/70 backdrop-blur transition-colors",
            dragging && "border-primary bg-primary/5",
          )}
        >
          {dragging && (
            <div className="absolute inset-0 z-10 grid place-items-center bg-primary/8 backdrop-blur-sm">
              <p className="inline-flex items-center gap-2 font-medium text-primary">
                <FileUp className="size-5" /> Suelta las facturas para leerlas
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="border-b bg-destructive/8 px-4 py-3 text-sm text-destructive">
              No se pudo cargar la lista. {error}
            </p>
          )}

          {loading ? (
            <ul className="divide-y">
              {[0, 1, 2, 3, 4].map((i) => (
                <li key={i} className="flex items-center gap-3 px-4 py-3">
                  <Skeleton className="size-9 rounded-lg" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-5 w-20 rounded-full" />
                </li>
              ))}
            </ul>
          ) : documents.length === 0 ? (
            <Empty canUpload={can("upload")} />
          ) : (
            <motion.ul layout={!still} className="divide-y">
              <AnimatePresence initial={false}>
                {visible.map((doc, i) => (
                  <motion.li
                    key={doc.id}
                    layout={!still}
                    initial={still ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={still ? undefined : { opacity: 0 }}
                    transition={{ duration: 0.25, delay: still ? 0 : Math.min(i, 10) * 0.025 }}
                  >
                    <Link
                      href={`/documents/${doc.id}`}
                      className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-primary/[0.04]"
                    >
                      <FileGlyph mime={doc.mime_type} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{doc.filename}</span>
                        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          {doc.category && (
                            <CategoryChip
                              category={doc.category}
                              compact
                              iconOnlyOnPhone
                              className="shrink-0 max-sm:py-0.5"
                            />
                          )}
                          <span className="min-w-0 truncate">
                          {doc.vendor ? (
                            <span className="text-ink-soft">{doc.vendor} · </span>
                          ) : null}
                          {doc.source === "dte" ? (
                            <span className="font-medium text-verificado">DTE · </span>
                          ) : (
                            <>
                              {doc.page_count ?? "—"} {doc.page_count === 1 ? "página" : "páginas"} ·{" "}
                            </>
                          )}
                          {ago(doc.uploaded_at)}
                          {doc.owner_email && (
                            <span className="ml-1.5 rounded-full bg-[var(--indigo)]/10 px-1.5 py-px text-[var(--indigo)]">
                              de {doc.owner_email.split("@")[0]}
                            </span>
                          )}
                          </span>
                        </span>
                      </span>
                      <StatusPill status={doc.status} />
                      <ArrowUpRight className="hidden size-4 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100 sm:block" />
                    </Link>
                  </motion.li>
                ))}
              </AnimatePresence>
            </motion.ul>
          )}

          {!loading && documents.length > 0 && matching.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <span className="flotar grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
                <Search className="size-5" aria-hidden />
              </span>
              <p className="font-medium">Ningún documento coincide</p>
              <p className="text-sm text-muted-foreground">
                Prueba con otra parte del nombre o cambia el filtro.
              </p>
            </div>
          )}

          {matching.length > PAGE_SIZE && (
            <Pagination
              page={currentPage}
              pageCount={pageCount}
              total={matching.length}
              onPage={setPage}
            />
          )}
        </div>
      </section>
    </main>
  );
}

function Pagination({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const still = useReducedMotion();
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  return (
    <nav
      aria-label="Paginación"
      className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3"
    >
      <p className="figure text-xs text-muted-foreground">
        {from}–{to} de {total}
      </p>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          aria-label="Página anterior"
        >
          <ChevronLeft className="size-4" />
        </Button>
        {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => {
          const active = n === page;
          return (
            <button
              key={n}
              type="button"
              onClick={() => onPage(n)}
              aria-label={`Página ${n}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "figure relative grid size-8 place-items-center rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                active ? "text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="doc-page"
                  transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 35 }}
                  className="absolute inset-0 rounded-lg bg-primary"
                />
              )}
              <span className="relative">{n}</span>
            </button>
          );
        })}
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => onPage(page + 1)}
          disabled={page >= pageCount}
          aria-label="Página siguiente"
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </nav>
  );
}

// El JSON de una factura electronica pesa unos KB; la API corta en 1 MB.
const MAX_JSON_BYTES = 1024 * 1024;

function isJson(file: File): boolean {
  return file.type === "application/json" || file.name.toLowerCase().endsWith(".json");
}

function UploadButton({
  canUpload,
  uploading,
  onPick,
}: {
  canUpload: boolean;
  uploading: { done: number; total: number } | null;
  onPick: (files: File[]) => void;
}) {
  if (!canUpload) {
    // El demo ve el boton pero no puede usarlo, y se le dice por que: subir
    // gasta tokens y mezclaria archivos ajenos en la demo publica.
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="inline-flex h-10 cursor-not-allowed items-center gap-2 rounded-lg border border-dashed px-4 text-sm text-muted-foreground"
          >
            <Lock className="size-4" aria-hidden />
            Subir factura
          </span>
        </TooltipTrigger>
        <TooltipContent>Disponible con una cuenta completa. En el demo solo se explora.</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Button asChild className="destello h-10 cursor-pointer px-4 active:scale-[0.98]">
      <label>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.tiff,.json,application/json"
          multiple
          className="sr-only"
          disabled={uploading !== null}
          onChange={(e) => {
            onPick(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <FileUp className="size-4" aria-hidden />
        {uploading
          ? uploading.total > 1
            ? `Subiendo ${Math.min(uploading.done + 1, uploading.total)} de ${uploading.total}…`
            : "Subiendo…"
          : "Subir facturas"}
      </label>
    </Button>
  );
}

function Stats({
  summary,
  pendingFields,
  loading,
}: {
  summary: AggregateSummary | null;
  pendingFields: number;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
    );
  }
  const incomplete = summary ? summary.invoice_count - summary.invoices_with_total : 0;
  return (
    <dl className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat icon={Receipt} label="Facturas leídas" value={summary?.invoice_count ?? 0} index={0} />
      <Stat
        icon={Wallet}
        label="Total facturado"
        value={summary?.total_sum ?? 0}
        money
        note={
          incomplete > 0 && summary
            ? `Sobre ${summary.invoices_with_total} de ${summary.invoice_count} con total`
            : undefined
        }
        index={1}
      />
      <Stat icon={Receipt} label="IVA acumulado" value={summary?.tax_sum ?? 0} money index={2} />
      <Stat
        icon={ScanSearch}
        label="Campos por revisar"
        value={pendingFields}
        tone={pendingFields > 0 ? "flag" : "ok"}
        note={pendingFields > 0 ? "Esperan confirmación humana" : "Todo verificado"}
        index={3}
      />
    </dl>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  money,
  note,
  tone,
  index,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  money?: boolean;
  note?: string;
  tone?: "flag" | "ok";
  index: number;
}) {
  const still = useReducedMotion();
  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: still ? 0 : index * 0.06, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "group relative overflow-hidden rounded-2xl border bg-card/80 p-4 backdrop-blur transition-shadow hover:shadow-[0_18px_40px_-28px_color-mix(in_oklab,var(--primary)_60%,transparent)]",
        tone === "flag" && "border-atencion-tinta/25 bg-atencion-lavado",
      )}
    >
      <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span
          className={cn(
            "grid size-6 place-items-center rounded-md",
            tone === "flag"
              ? "bg-resaltador/40 text-atencion-tinta"
              : tone === "ok"
                ? "bg-verificado/12 text-verificado"
                : "bg-primary/10 text-primary",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </span>
        {label}
      </dt>
      <dd className="mt-3">
        <CountUp
          value={value}
          decimals={money ? 2 : 0}
          prefix={money ? "$" : ""}
          className={cn(
            "figure text-2xl font-semibold tracking-tight",
            tone === "flag" && "text-atencion-tinta",
          )}
        />
      </dd>
      {note && <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>}
    </motion.div>
  );
}

function Empty({ canUpload }: { canUpload: boolean }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <span className="flotar grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
        <FileUp className="size-5" aria-hidden />
      </span>
      <p className="font-medium">Todavía no hay facturas</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        {canUpload
          ? "Sube PDFs, escaneos o fotos (varios a la vez), o arrástralos aquí. ¿Factura electrónica? Sube su JSON de Hacienda y queda lista al instante, con datos exactos."
          : "Cuando una cuenta completa suba facturas, aparecerán aquí."}
      </p>
    </div>
  );
}
