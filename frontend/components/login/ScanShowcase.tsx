"use client";

/**
 * La firma de la entrada: lo que hace DocuFlow, contado en nueve segundos.
 *
 * Un haz de escaneo baja por una factura. Cada campo que toca se enmarca y
 * pasa a la lista de la derecha con su confianza. Uno sale bajo el umbral, se
 * marca en resaltador para revision humana, y al rato aparece verificado.
 * Es el producto entero: OCR, extraccion, confianza medida y la persona que
 * confirma lo dudoso.
 *
 * Reglas: es adorno, se dice que es un ejemplo, y con movimiento reducido se
 * muestra quieto en su estado final.
 */
import { motion, useReducedMotion } from "motion/react";
import { Check, ScanLine, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const CYCLE_MS = 9500;
const BEAM_START = 0.5;
const BEAM_DURATION = 2.6;
const REVIEW_AT = 5.6;

interface Field {
  key: "vendor" | "nit" | "date" | "tax" | "total";
  value: string;
  confidence: number;
  // Caja sobre la factura, en % del papel.
  box: { top: number; left: number; width: number; height: number };
}

const FIELDS: Field[] = [
  {
    key: "vendor",
    value: "Café de Altura, S.A.",
    confidence: 0.98,
    box: { top: 9, left: 22, width: 56, height: 8 },
  },
  {
    key: "nit",
    value: "0614-120389-102-4",
    confidence: 0.61,
    box: { top: 20, left: 8, width: 50, height: 6.5 },
  },
  {
    key: "date",
    value: "02/07/2026",
    confidence: 0.95,
    box: { top: 20, left: 64, width: 28, height: 6.5 },
  },
  {
    key: "tax",
    value: "USD 401.50",
    confidence: 0.93,
    box: { top: 73, left: 56, width: 36, height: 6.5 },
  },
  {
    key: "total",
    value: "USD 3,490.00",
    confidence: 0.97,
    box: { top: 83, left: 50, width: 42, height: 8.5 },
  },
];

const THRESHOLD = 0.85;

const INK = "bg-foreground/30";
const SOFT = "bg-foreground/12";

// La hoja: cada barra en % del papel.
const PAPER: { top: number; left: number; width: number; height?: number; tone: string }[] = [
  { top: 9.5, left: 8, width: 10, height: 7.5, tone: "rounded-md bg-primary/20" },
  { top: 11.8, left: 25, width: 48, height: 3, tone: INK },
  { top: 22.2, left: 10, width: 9, tone: SOFT },
  { top: 22.2, left: 21, width: 34, tone: INK },
  { top: 22.2, left: 67, width: 23, tone: INK },
  { top: 36, left: 8, width: 30, height: 1.6, tone: "bg-foreground/22" },
  { top: 36, left: 76, width: 16, height: 1.6, tone: "bg-foreground/22" },
  ...[41.5, 47, 52.5, 58, 63.5].flatMap((top, k) => [
    { top, left: 8, width: [52, 40, 58, 34, 46][k], tone: SOFT },
    { top, left: 78, width: 14, tone: SOFT },
  ]),
  { top: 75.2, left: 8, width: 18, tone: SOFT },
  { top: 75.2, left: 59, width: 30, tone: INK },
  { top: 86, left: 8, width: 22, height: 2.6, tone: "bg-foreground/22" },
  { top: 85.6, left: 53, width: 36, height: 3.4, tone: "bg-foreground/40" },
];

/** Segundo en que el haz pasa por la parte alta de una caja. */
function reachAt(top: number) {
  return BEAM_START + (BEAM_DURATION * (top + 10)) / 120;
}

type Size = "md" | "lg";

export function ScanShowcase({ className, size = "md" }: { className?: string; size?: Size }) {
  const still = useReducedMotion() ?? false;
  const [cycle, setCycle] = useState(0);
  const { t } = useI18n();

  useEffect(() => {
    if (still) return;
    const timer = setInterval(() => setCycle((c) => c + 1), CYCLE_MS);
    return () => clearInterval(timer);
  }, [still]);

  return (
    <div
      aria-label={t.showcase.aria}
      role="img"
      className={cn(
        "relative grid grid-cols-[1.05fr_1fr] items-center",
        size === "lg" ? "gap-6 xl:gap-8" : "gap-5",
        className,
      )}
    >
      <Paper key={`paper-${cycle}`} still={still} />
      <Extracted key={`list-${cycle}`} still={still} size={size} />
    </div>
  );
}

function Paper({ still }: { still: boolean }) {
  const { t } = useI18n();
  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border bg-card shadow-[0_30px_60px_-30px_color-mix(in_oklab,var(--primary)_45%,transparent)]">
      {/* La factura: barras que se leen como texto sin serlo, en las mismas
          coordenadas que las cajas de los campos, para que el resaltado caiga
          justo encima de "su" renglon. */}
      <div aria-hidden className="absolute inset-0">
        {PAPER.map((bar, k) => (
          <span
            key={k}
            className={cn("absolute rounded-full", bar.tone)}
            style={{ top: `${bar.top}%`, left: `${bar.left}%`, width: `${bar.width}%`, height: `${bar.height ?? 2}%` }}
          />
        ))}
        <span className="absolute top-[32%] right-[8%] left-[8%] border-t border-dashed border-foreground/15" />
        <span className="absolute top-[70%] right-[8%] left-[8%] border-t border-foreground/15" />
      </div>

      {FIELDS.map((field) => (
        <FieldBox key={field.key} field={field} still={still} />
      ))}

      {!still && (
        <motion.div
          aria-hidden
          initial={{ top: "-12%" }}
          animate={{ top: "112%" }}
          transition={{ delay: BEAM_START, duration: BEAM_DURATION, ease: [0.45, 0, 0.55, 1] }}
          className="pointer-events-none absolute inset-x-0 h-14 -translate-y-1/2"
        >
          <div className="absolute inset-x-0 top-1/2 h-px bg-resaltador shadow-[0_0_14px_3px_var(--resaltador)]" />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-resaltador/20 to-transparent" />
        </motion.div>
      )}

      <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full border bg-background/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground backdrop-blur">
        <ScanLine className="size-3" />
        {t.showcase.example}
      </span>
    </div>
  );
}

function FieldBox({ field, still }: { field: Field; still: boolean }) {
  const doubtful = field.confidence < THRESHOLD;
  const t = reachAt(field.box.top);
  return (
    <motion.div
      aria-hidden
      initial={still ? false : { opacity: 0, scale: 1.08 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={still ? { duration: 0 } : { delay: t, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "absolute rounded-[5px] border-[1.5px]",
        doubtful
          ? "border-atencion-tinta bg-resaltador/30"
          : "border-primary/70 bg-primary/8",
      )}
      style={{
        top: `${field.box.top}%`,
        left: `${field.box.left}%`,
        width: `${field.box.width}%`,
        height: `${field.box.height}%`,
      }}
    />
  );
}

function Extracted({ still, size }: { still: boolean; size: Size }) {
  return (
    <ol className={size === "lg" ? "space-y-3" : "space-y-2"}>
      {FIELDS.map((field) => (
        <ExtractedRow key={field.key} field={field} still={still} size={size} />
      ))}
    </ol>
  );
}

function ExtractedRow({ field, still, size }: { field: Field; still: boolean; size: Size }) {
  const lg = size === "lg";
  const doubtful = field.confidence < THRESHOLD;
  const at = reachAt(field.box.top) + 0.25;
  // El campo dudoso termina verificado: lo confirmo una persona.
  const [reviewed, setReviewed] = useState(still && doubtful);
  const { t } = useI18n();

  useEffect(() => {
    if (still || !doubtful) return;
    const timer = setTimeout(() => setReviewed(true), REVIEW_AT * 1000);
    return () => clearTimeout(timer);
  }, [still, doubtful]);

  const pct = Math.round(field.confidence * 100);

  return (
    <motion.li
      initial={still ? false : { opacity: 0, x: -14, filter: "blur(4px)" }}
      animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
      transition={still ? { duration: 0 } : { delay: at, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "relative rounded-lg border bg-card/80 shadow-sm backdrop-blur transition-colors duration-500",
        lg ? "rounded-xl px-4 py-3" : "px-3 py-2",
        doubtful && !reviewed && "border-atencion-tinta/50 bg-atencion-lavado",
        doubtful && reviewed && "border-verificado/40 bg-verificado-lavado",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn(
            "font-medium tracking-wider text-muted-foreground uppercase",
            lg ? "text-[11px]" : "text-[10px]",
          )}
        >
          {t.showcase.fields[field.key]}
        </span>
        <span
          className={cn(
            "figure",
            lg ? "text-xs" : "text-[10px]",
            doubtful && !reviewed ? "text-atencion-tinta" : "text-muted-foreground",
          )}
        >
          {doubtful && reviewed ? "100%" : `${pct}%`}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <span className={cn("figure truncate font-medium", lg ? "text-base" : "text-[13px]")}>{field.value}</span>
        {doubtful && (
          <motion.span
            key={reviewed ? "ok" : "flag"}
            initial={still ? false : { opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 500, damping: 22 }}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full font-medium",
              lg ? "px-2 py-0.5 text-[11px]" : "px-1.5 py-px text-[10px]",
              reviewed
                ? "bg-verificado/15 text-verificado"
                : "bg-resaltador/40 text-atencion-tinta",
            )}
          >
            {reviewed ? <Check className="size-3" /> : <TriangleAlert className="size-3" />}
            {reviewed ? t.showcase.verified : t.showcase.review}
          </motion.span>
        )}
      </div>
      <div className={cn("overflow-hidden rounded-full bg-foreground/8", lg ? "mt-2 h-1.5" : "mt-1.5 h-1")}>
        <motion.div
          initial={still ? false : { width: 0 }}
          animate={{ width: `${doubtful && reviewed ? 100 : pct}%` }}
          transition={
            still ? { duration: 0 } : { delay: reviewed ? 0 : at + 0.1, duration: 0.7, ease: "easeOut" }
          }
          className={cn(
            "h-full rounded-full",
            doubtful && !reviewed ? "bg-resaltador" : doubtful ? "bg-verificado" : "bg-primary",
          )}
        />
      </div>
    </motion.li>
  );
}
