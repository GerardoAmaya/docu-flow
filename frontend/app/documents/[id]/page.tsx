"use client";

/**
 * Revision de una factura: la pagina original a la izquierda, los campos a la
 * derecha. Al elegir un campo, el recuadro se desliza sobre la imagen hasta
 * el renglon de donde salio el dato. Ese movimiento es lo que hace creible el
 * numero: se ve de donde viene.
 */
import {
  ArrowLeft,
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

import { ConfidenceBar, FileGlyph, StatusPill } from "@/components/docs/Status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  BBox,
  DocumentSummary,
  ExtractedFieldData,
  FIELD_LABELS,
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
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [imageReady, setImageReady] = useState(false);

  // Una cita del chat llega con la zona a resaltar en la URL. Mientras esa
  // marca esta activa manda sobre el campo seleccionado.
  const citedBox = parseBBox(search.get("bbox"));
  const citedPage = Number(search.get("page")) || null;
  const [showingCitation, setShowingCitation] = useState(Boolean(citedBox));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [doc, pageList, fieldList] = await Promise.all([
          api.getDocument(id), api.listPages(id), api.listFields(id),
        ]);
        if (cancelled) return;
        setDocument(doc);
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
  const missing = fields.filter(
    (f) => !f.needs_review && f.value_text === null && f.corrected_value === null,
  ).length;
  const settled = fields.length - pending;
  const progress = fields.length ? settled / fields.length : 0;

  useEffect(() => setImageReady(false), [activePage]);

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

  const boxTone = showingCitation
    ? "border-[var(--indigo)] bg-[color-mix(in_oklab,var(--indigo)_14%,transparent)]"
    : activeField?.needs_review
      ? "border-atencion-tinta bg-resaltador/30"
      : "border-primary bg-primary/12";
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
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-[-0.02em]">{document?.filename}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {pending > 0
              ? `${pending} ${pending === 1 ? "campo espera" : "campos esperan"} tu confirmación`
              : "Todos los campos están verificados"}
            {isDemo && " · modo demo: las correcciones no se guardan"}
          </p>
        </div>
        {document && <StatusPill status={pending > 0 ? "needs_review" : document.status} />}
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

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <section aria-label="Página original">
          <figure className="lg:sticky lg:top-20">
            <div className="relative overflow-hidden rounded-2xl border bg-card p-2 shadow-[0_30px_70px_-45px_color-mix(in_oklab,var(--primary)_60%,transparent)]">
              {/* La caja mide exactamente lo que la imagen: asi los porcentajes del
                  recuadro siguen cayendo en su sitio aunque la imagen se achique
                  para caber en la pantalla. */}
              <div className="relative mx-auto w-fit overflow-hidden rounded-xl bg-muted">
                {!imageReady && <Skeleton className="absolute inset-0 min-h-96 min-w-72 rounded-none" />}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={activePage}
                  src={api.pageImageUrl(id, activePage)}
                  alt={`Página ${activePage} de ${document?.filename ?? "la factura"}`}
                  onLoad={() => setImageReady(true)}
                  className={cn(
                    "block h-auto max-h-[calc(100dvh-12rem)] w-auto max-w-full transition-opacity duration-500",
                    imageReady ? "opacity-100" : "opacity-0",
                  )}
                />
                <AnimatePresence>
                  {highlight && imageReady && (
                    // Los bbox vienen normalizados 0-1: como porcentajes de CSS
                    // el recuadro escala con la imagen. Un solo recuadro que se
                    // mueve, no uno por campo: el desplazamiento dice "de aqui
                    // a aqui", y eso se lee mejor que un parpadeo.
                    <motion.div
                      key="box"
                      initial={still ? false : { opacity: 0, scale: 1.15 }}
                      animate={{
                        opacity: 1,
                        scale: 1,
                        left: `${highlight.x * 100}%`,
                        top: `${highlight.y * 100}%`,
                        width: `${highlight.w * 100}%`,
                        height: `${highlight.h * 100}%`,
                      }}
                      exit={still ? undefined : { opacity: 0 }}
                      transition={
                        still ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 28, mass: 0.8 }
                      }
                      className={cn(
                        "pointer-events-none absolute rounded-[4px] border-2 shadow-[0_0_0_4px_color-mix(in_oklab,var(--background)_35%,transparent)]",
                        boxTone,
                      )}
                    >
                      <span
                        className={cn(
                          "absolute -top-6 left-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap shadow-sm",
                          showingCitation
                            ? "bg-[var(--indigo)] text-white"
                            : activeField?.needs_review
                              ? "bg-resaltador text-[#3a2a00]"
                              : "bg-primary text-primary-foreground",
                        )}
                      >
                        {boxLabel}
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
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
          </figure>
        </section>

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
  field, index, isSelected, draftValue, isSaving, simulated, onSelect, onChange, onSave,
}: {
  field: ExtractedFieldData;
  index: number;
  isSelected: boolean;
  draftValue: string | undefined;
  isSaving: boolean;
  simulated: boolean;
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
  const canConfirm = flagged && !dirty;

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
          placeholder="Sin dato"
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
