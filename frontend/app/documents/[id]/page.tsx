"use client";

/**
 * Revision de una factura: la pagina original a la izquierda, los campos a la
 * derecha. Al elegir un campo, el recuadro se desliza sobre la imagen hasta
 * el renglon de donde salio el dato. Ese movimiento es lo que hace creible el
 * numero: se ve de donde viene.
 */
import {
  ArrowLeft,
  ImageOff,
  Check,
  CircleDashed,
  Quote,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { CategoryPicker } from "@/components/docs/CategoryPicker";
import { DeleteDocument } from "@/components/docs/DeleteDocument";
import { DteCard } from "@/components/docs/DteCard";
import { PageViewer } from "@/components/docs/PageViewer";
import { ConfidenceBar, FileGlyph, StatusPill } from "@/components/docs/Status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  BBox,
  DocumentSummary,
  ExtractedFieldData,
  FIELD_LABELS,
  InvoiceDetail,
  NUMERIC_FIELDS,
  PageSummary,
  api,
} from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const FIELD_ORDER = [
  "vendor_name", "vendor_tax_id", "buyer_name", "buyer_tax_id",
  "invoice_number", "issue_date", "due_date", "currency",
  "subtotal", "tax_amount", "total",
];

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<ReviewSkeleton />}>
      <Review id={id} />
    </Suspense>
  );
}

function Review({ id }: { id: string }) {
  const { can, isDemo } = useSession();
  const search = useSearchParams();
  const still = useReducedMotion();

  const [document, setDocument] = useState<DocumentSummary | null>(null);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [fields, setFields] = useState<ExtractedFieldData[]>([]);
  // La factura extraida; null si todavia no hay (documento en proceso o fallido).
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Una cita del chat llega con la zona a resaltar en la URL. Mientras esa
  // marca esta activa manda sobre el campo seleccionado.
  const citedBox = parseBBox(search.get("bbox"));
  const citedPage = Number(search.get("page")) || null;
  const [showingCitation, setShowingCitation] = useState(Boolean(citedBox));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [doc, pageList, fieldList, inv] = await Promise.all([
          api.getDocument(id), api.listPages(id), api.listFields(id),
          // Sin factura no hay categoria que mostrar; no es un error de la pagina.
          api.getInvoice(id).catch(() => null),
        ]);
        if (cancelled) return;
        setDocument(doc);
        setInvoice(inv);
        setPages(pageList.items);
        setFields(fieldList.items);
        setSelected(fieldList.items.find((f) => f.needs_review)?.id ?? null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const ordered = useMemo(() => {
    const index = new Map(FIELD_ORDER.map((n, i) => [n, i]));
    return [...fields].sort(
      (a, b) => (index.get(a.field_name) ?? 99) - (index.get(b.field_name) ?? 99),
    );
  }, [fields]);

  const activeField = ordered.find((f) => f.id === selected) ?? null;
  const highlight = showingCitation && citedBox ? citedBox : activeField?.bbox ?? null;
  const activePage =
    (showingCitation ? citedPage : activeField?.page_number) ?? pages[0]?.page_number ?? 1;
  const pending = fields.filter((f) => f.needs_review).length;
  // "Sin dato" no es "verificado": un campo que el modelo no encontro y nadie
  // marco no es dato confiable, es un hueco. Se cuentan aparte.
  // La peor pagina bajo el umbral, si hay alguna.
  const lowQuality =
    pages
      .filter((p) => p.low_quality)
      .sort((a, b) => (a.ocr_confidence ?? 0) - (b.ocr_confidence ?? 0))[0] ?? null;
  const missing = fields.filter(
    (f) => !f.needs_review && f.value_text === null && f.corrected_value === null,
  ).length;
  const settled = fields.length - pending;
  // Factura electronica: los datos salen del JSON de Hacienda, no de una imagen.
  const isDte = document?.source === "dte";
  const progress = fields.length ? settled / fields.length : 0;


  async function save(field: ExtractedFieldData) {
    const value = draft[field.id] ?? field.corrected_value ?? field.value_text ?? "";
    // En el demo la correccion se ve y se siente, pero no se guarda: la cuenta
    // es compartida y lo que uno corrija lo veria el siguiente visitante.
    if (!can("correct")) {
      setFields((prev) =>
        prev.map((f) =>
          f.id === field.id
            ? {
                ...f,
                corrected_value: value,
                needs_review: false,
                reviewed_at: new Date().toISOString(),
                reviewed_by: "demo (simulado)",
              }
            : f,
        ),
      );
      setDraft((prev) => { const n = { ...prev }; delete n[field.id]; return n; });
      toast.success("Corrección simulada", {
        description: "En el demo no se guarda: al recargar vuelve el valor original.",
      });
      return;
    }
    setSaving(field.id);
    setError(null);
    try {
      const updated = await api.correctField(field.id, value);
      setFields((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      setDraft((prev) => { const n = { ...prev }; delete n[field.id]; return n; });
      toast.success("Campo verificado", { description: FIELD_LABELS[field.field_name] });
    } catch (err) {
      toast.error("No se guardó el cambio", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(null);
    }
  }

  if (loading) return <ReviewSkeleton />;

  if (error && !document) {
    return (
      <main className="mx-auto max-w-xl px-6 py-20 text-center">
        <p className="font-medium text-destructive">No se pudo cargar el documento.</p>
        <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/">Volver a las facturas</Link>
        </Button>
      </main>
    );
  }

  const boxLabel = showingCitation
    ? "Cita"
    : activeField
      ? FIELD_LABELS[activeField.field_name] ?? activeField.field_name
      : "";

  return (
    <main className="pagina-entra mx-auto max-w-7xl px-4 pt-6 pb-16 sm:px-6">
      <Link
        href="/"
        className="group inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4 transition-transform group-hover:-translate-x-0.5" />
        Todas las facturas
      </Link>

      <header className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        {document && <FileGlyph mime={document.mime_type} className="size-11" />}
        {/* En el telefono el titulo toma la fila entera junto al icono; el
            estado y las acciones bajan a la siguiente. */}
        <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.75rem)]">
          <h1 className="truncate text-2xl font-semibold tracking-[-0.02em]">{document?.filename}</h1>
          {invoice && (
            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <CategoryPicker
                documentId={id}
                category={invoice.category ?? null}
                label={invoice.category_label ?? null}
                editable={can("correct") || isDemo}
                simulated={!can("correct")}
                onChange={(category, label) =>
                  setInvoice((prev) => (prev ? { ...prev, category, category_label: label } : prev))
                }
              />
              {invoice.vendor_canonical && invoice.vendor_canonical !== invoice.vendor_name && (
                <span
                  className="min-w-0 truncate text-xs text-muted-foreground"
                  title="Así se agrupa este proveedor en el Panel y los reportes."
                >
                  Proveedor agrupado como{" "}
                  <span className="font-medium text-foreground">{invoice.vendor_canonical}</span>
                </span>
              )}
            </div>
          )}
          <p className="mt-0.5 text-sm text-muted-foreground">
            {pending > 0
              ? `${pending} ${pending === 1 ? "campo espera" : "campos esperan"} tu confirmación`
              : "Todos los campos están verificados"}
            {isDemo && " · modo demo: las correcciones no se guardan"}
          </p>
        </div>
        {document && <StatusPill status={pending > 0 ? "needs_review" : document.status} />}
        {/* Un revisor solo ve lo suyo, asi que si puede borrar lo propio,
            puede borrar cualquier documento que tenga a la vista. */}
        {document && (can("delete_documents") || can("delete_own_documents")) && (
          <DeleteDocument
            id={document.id}
            filename={document.filename}
            freesQuota={!can("delete_documents")}
          />
        )}
      </header>

      {/* Progreso de verificacion: cuanto de la factura ya es dato confiable. */}
      <div className="mt-4 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/8">
          <motion.div
            initial={still ? false : { width: 0 }}
            animate={{ width: `${progress * 100}%` }}
            transition={{ type: "spring", stiffness: 120, damping: 20 }}
            className={cn("h-full rounded-full", pending ? "bg-primary" : "bg-verificado")}
          />
        </div>
        <span className="figure text-xs text-muted-foreground">
          {pending} {pending === 1 ? "pendiente" : "pendientes"}
          {missing > 0 && ` · ${missing} sin dato`} · {fields.length} campos
        </span>
      </div>

      {lowQuality && (
        // La falla en una foto mala es esperable: se dice por que pasa y que
        // hacer, en vez de dejar que parezca un error del sistema.
        <motion.div
          initial={still ? false : { opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          role="note"
          className="mt-5 flex gap-3 rounded-xl border border-atencion-tinta/30 bg-atencion-lavado px-4 py-3"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-resaltador/40 text-atencion-tinta">
            <ImageOff className="size-4" aria-hidden />
          </span>
          <div className="text-sm">
            <p className="font-medium text-atencion-tinta">
              Imagen de baja calidad: el OCR leyó con{" "}
              <span className="figure">{Math.round(lowQuality.ocr_confidence ?? 0)}%</span> de
              confianza
              {pages.length > 1 && ` en la página ${lowQuality.page_number}`}.
            </p>
            <p className="mt-0.5 text-pretty text-muted-foreground">
              Es esperable que falten datos o vengan mal leídos. Los campos obligatorios vacíos
              quedaron marcados: complétalos mirando la imagen.
            </p>
          </div>
        </motion.div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        {isDte ? (
          <section aria-label="Factura electrónica">
            <div className="lg:sticky lg:top-20">
              {invoice?.dte ? (
                <DteCard dte={invoice.dte} highlight={activeField?.field_name ?? null} />
              ) : (
                <div className="grid place-items-center rounded-2xl border border-dashed px-6 py-16 text-center text-sm text-muted-foreground">
                  {document?.status === "failed"
                    ? "No se pudo leer el JSON de esta factura electrónica."
                    : "Leyendo el JSON de la factura electrónica…"}
                </div>
              )}
            </div>
          </section>
        ) : (
        <section aria-label="Página original">
          <div className="lg:sticky lg:top-20">
          <PageViewer
            src={api.pageImageUrl(id, activePage)}
            alt={`Página ${activePage} de ${document?.filename ?? "la factura"}`}
            highlight={highlight}
            tone={showingCitation ? "cite" : activeField?.needs_review ? "flag" : "ok"}
            label={boxLabel}
            value={
              showingCitation || !activeField
                ? null
                : (draft[activeField.id] ?? activeField.corrected_value ?? activeField.value_text)
            }
            confidence={showingCitation || !activeField?.value_text ? null : activeField.confidence}
          />
          <figcaption className="mt-3 flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                {showingCitation ? (
                  <>
                    <Quote className="size-3.5 text-[var(--indigo)]" /> Zona citada en la respuesta del chat
                  </>
                ) : highlight ? (
                  <>Página {activePage} · zona de donde salió el dato</>
                ) : activeField ? (
                  <>
                    <CircleDashed className="size-3.5" /> Este campo no tiene una zona localizada
                  </>
                ) : (
                  <>Elige un campo para ver de dónde salió</>
                )}
              </span>
              {showingCitation && (
                <button
                  type="button"
                  onClick={() => setShowingCitation(false)}
                  className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline"
                >
                  <X className="size-3.5" /> Quitar
                </button>
              )}
              {pages.length > 1 && !showingCitation && (
                <span className="figure shrink-0">
                  {activePage} / {pages.length}
                </span>
              )}
          </figcaption>
          </div>
        </section>
        )}

        <section aria-label="Campos extraídos">
          <ul className="space-y-2">
            {ordered.map((field, i) => (
              <FieldRow
                key={field.id}
                field={field}
                index={i}
                isSelected={field.id === selected && !showingCitation}
                draftValue={draft[field.id]}
                isSaving={saving === field.id}
                simulated={!can("correct")}
                sourcePath={isDte ? field.source_snippet : null}
                onSelect={() => { setSelected(field.id); setShowingCitation(false); }}
                onChange={(v) => setDraft((p) => ({ ...p, [field.id]: v }))}
                onSave={() => save(field)}
              />
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

function FieldRow({
  field, index, isSelected, draftValue, isSaving, simulated, sourcePath, onSelect, onChange, onSave,
}: {
  field: ExtractedFieldData;
  index: number;
  isSelected: boolean;
  draftValue: string | undefined;
  isSaving: boolean;
  simulated: boolean;
  // En un DTE: la ruta del JSON de donde sale el valor (p. ej. resumen.totalPagar).
  sourcePath?: string | null;
  onSelect: () => void;
  onChange: (v: string) => void;
  onSave: () => void;
}) {
  const still = useReducedMotion();
  const stored = field.corrected_value ?? field.value_text ?? "";
  const value = draftValue ?? stored;
  const dirty = draftValue !== undefined && draftValue !== stored;
  const isNumeric = NUMERIC_FIELDS.has(field.field_name);
  const flagged = field.needs_review;
  // Un campo dudoso se puede confirmar tal cual: a veces el modelo dudo y
  // acerto. Confirmar es una decision humana tanto como corregir.
  // Confirmar un campo vacio no tiene sentido: hay que escribir el valor.
  const canConfirm = flagged && !dirty && stored.trim() !== "";
  const missingRequired = flagged && stored.trim() === "";

  return (
    <motion.li
      initial={still ? false : { opacity: 0, x: 10 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: still ? 0 : index * 0.03, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      onClick={onSelect}
      className={cn(
        "relative cursor-pointer rounded-xl border bg-card/80 p-3 transition-all",
        isSelected
          ? "border-primary/50 shadow-[0_10px_30px_-20px_color-mix(in_oklab,var(--primary)_80%,transparent)] ring-1 ring-primary/30"
          : "hover:border-foreground/20",
        flagged && !isSelected && "border-atencion-tinta/30 bg-atencion-lavado",
      )}
    >
      {flagged && <span aria-hidden className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-resaltador" />}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-muted-foreground">
          {FIELD_LABELS[field.field_name] ?? field.field_name}
        </span>
        <Confidence field={field} />
      </div>

      <div className="mt-2 flex items-center gap-2">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onSelect}
          placeholder={missingRequired ? "Escríbelo mirando la imagen" : "Sin dato"}
          aria-label={FIELD_LABELS[field.field_name] ?? field.field_name}
          className={cn(
            "h-9 w-full rounded-lg border bg-background/80 px-2.5 text-[15px] transition-colors outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20",
            isNumeric && "figure text-right",
          )}
        />
        <AnimatePresence initial={false}>
          {(dirty || canConfirm) && (
            <motion.span
              initial={still ? false : { opacity: 0, scale: 0.85, width: 0 }}
              animate={{ opacity: 1, scale: 1, width: "auto" }}
              exit={still ? undefined : { opacity: 0, scale: 0.85, width: 0 }}
              className="shrink-0 overflow-hidden"
            >
              <Button
                size="sm"
                variant={dirty ? "default" : "outline"}
                onClick={(e) => { e.stopPropagation(); onSave(); }}
                disabled={isSaving}
                className="h-9 active:scale-[0.97]"
                title={simulated ? "En el demo se simula" : undefined}
              >
                <Check className="size-4" />
                {isSaving ? "Guardando" : dirty ? "Guardar" : "Confirmar"}
              </Button>
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {sourcePath && (
        <p className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" title={sourcePath}>
          {sourcePath}
        </p>
      )}

      {field.corrected_value !== null && field.value_text !== field.corrected_value && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          El modelo había leído{" "}
          <span className={cn("line-through decoration-destructive/60", isNumeric && "figure")}>
            {field.value_text || "nada"}
          </span>
        </p>
      )}
    </motion.li>
  );
}

function Confidence({ field }: { field: ExtractedFieldData }) {
  if (field.reviewed_at) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-verificado/12 px-2 py-0.5 text-xs font-medium text-verificado">
        <ShieldCheck className="size-3.5" /> Verificado
      </span>
    );
  }
  if (field.value_text === null && field.needs_review) {
    // Obligatorio y vacio: no es "sin dato", es un hueco que hay que llenar.
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-resaltador/35 px-2 py-0.5 text-xs font-medium text-atencion-tinta">
        <TriangleAlert className="size-3.5" /> Falta · obligatorio
      </span>
    );
  }
  if (field.value_text === null) {
    return <span className="shrink-0 text-xs text-muted-foreground">No encontrado</span>;
  }
  const percent = Math.round(field.confidence * 100);
  const flagged = field.needs_review;
  return (
    <span className="flex shrink-0 items-center gap-2">
      {flagged && <TriangleAlert className="size-3.5 text-atencion-tinta" aria-label="Necesita revisión" />}
      <ConfidenceBar value={field.confidence} flagged={flagged} />
      <span className={cn("figure w-9 text-right text-xs", flagged ? "text-atencion-tinta" : "text-muted-foreground")}>
        {percent}%
      </span>
    </span>
  );
}

function ReviewSkeleton() {
  return (
    <main className="mx-auto max-w-7xl px-4 pt-6 pb-16 sm:px-6">
      <Skeleton className="h-4 w-36" />
      <div className="mt-5 flex items-center gap-4">
        <Skeleton className="size-11 rounded-lg" />
        <Skeleton className="h-7 w-64" />
      </div>
      <div className="mt-8 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <Skeleton className="aspect-[3/4] rounded-2xl" />
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      </div>
    </main>
  );
}

function parseBBox(raw: string | null): BBox | null {
  if (!raw) return null;
  const parts = raw.split(",").map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) return null;
  const [x, y, w, h] = parts;
  return { x, y, w, h };
}
