"use client";

/**
 * Piezas compartidas de las pantallas de documentos: estado, icono de
 * archivo, barra de confianza y fecha relativa.
 *
 * Los colores cargan significado y no se usan para nada mas: resaltador es
 * "necesita ojo humano", verde es "verificado", cobalto es "trabajando".
 */
import { FileImage, FileJson2, FileText } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import type { DocumentStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export const STATUS_LABEL: Record<DocumentStatus, string> = {
  pending: "En cola",
  ocr_running: "Leyendo",
  extracting: "Extrayendo",
  embedding: "Indexando",
  needs_review: "Por revisar",
  completed: "Verificada",
  failed: "Falló",
};

export const IN_PROGRESS = new Set<DocumentStatus>([
  "pending",
  "ocr_running",
  "extracting",
  "embedding",
]);

export function StatusPill({ status, className }: { status: DocumentStatus; className?: string }) {
  const working = IN_PROGRESS.has(status);
  const tone =
    status === "needs_review"
      ? "bg-resaltador/30 text-atencion-tinta"
      : status === "completed"
        ? "bg-verificado/12 text-verificado"
        : status === "failed"
          ? "bg-destructive/12 text-destructive"
          : "bg-primary/10 text-primary";
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full px-2.5 py-0.5 text-xs font-medium",
        tone,
        className,
      )}
    >
      <span className="relative flex size-1.5">
        {working && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60 motion-reduce:hidden" />
        )}
        <span className="relative inline-flex size-1.5 rounded-full bg-current" />
      </span>
      {STATUS_LABEL[status] ?? status}
      {/* Mientras trabaja, un haz cruza la pastilla: el mismo escaneo de la marca. */}
      {working && (
        <span
          aria-hidden
          className="escaneando pointer-events-none absolute inset-0"
        />
      )}
    </span>
  );
}

export function FileGlyph({ mime, className }: { mime: string; className?: string }) {
  // El JSON de Hacienda ya viene verificado: va en verde, como un campo confirmado.
  const dte = mime === "application/json";
  const Icon = dte ? FileJson2 : mime === "application/pdf" ? FileText : FileImage;
  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-lg",
        dte
          ? "bg-verificado/10 text-verificado ring-1 ring-verificado/20"
          : "bg-primary/8 text-primary ring-1 ring-primary/12",
        className,
      )}
    >
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

export function ConfidenceBar({
  value,
  flagged,
  className,
}: {
  value: number;
  flagged: boolean;
  className?: string;
}) {
  const still = useReducedMotion();
  const pct = Math.max(2, Math.round(value * 100));
  return (
    <span aria-hidden className={cn("block h-1.5 w-16 overflow-hidden rounded-full bg-foreground/8", className)}>
      <motion.span
        initial={still ? false : { width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        className={cn("block h-full rounded-full", flagged ? "bg-resaltador" : "bg-verificado")}
      />
    </span>
  );
}

export function ago(iso: string): string {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
  if (seconds < 60) return "hace un momento";
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  if (seconds < 86400) return rtf.format(-Math.round(seconds / 3600), "hour");
  if (seconds < 86400 * 30) return rtf.format(-Math.round(seconds / 86400), "day");
  return new Date(iso).toLocaleDateString("es-SV", { day: "numeric", month: "short", year: "numeric" });
}
