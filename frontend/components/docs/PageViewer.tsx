"use client";

/**
 * La pagina original con el dato senalado, y una lupa que lo acerca.
 *
 * Sobre una factura entera, el renglon de un NIT ocupa un par de pixeles de
 * alto: el recuadro solo no basta para leerlo. Por eso tres cosas a la vez:
 *
 * - Foco: el resto de la pagina se oscurece apenas y el recuadro va sin
 *   relleno, para que el texto que senala se siga leyendo.
 * - Lupa: un panel que amplia la zona (1.5x a 8x segun su tamano) y se
 *   desplaza como una camara de un campo al siguiente.
 * - Junto a la ampliacion, lo que leyo el modelo: comparar es el trabajo.
 *
 * La lupa se pone en la mitad de la pagina que no tiene el dato, para no
 * taparlo nunca.
 */
import { Minus, Plus, Search, ZoomIn } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import type { BBox } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// Proporcion de la lupa (alto / ancho): una franja, como un renglon.
const LENS_RATIO = 0.34;
// Margen alrededor del dato dentro de la lupa, en fraccion de la lupa.
const FILL = 0.72;

export type Tone = "flag" | "ok" | "cite";

const TONE: Record<Tone, { box: string; chip: string; ring: string }> = {
  flag: {
    box: "border-atencion-tinta",
    chip: "bg-resaltador text-[#3a2a00]",
    ring: "ring-atencion-tinta/40",
  },
  ok: { box: "border-primary", chip: "bg-primary text-primary-foreground", ring: "ring-primary/35" },
  cite: {
    box: "border-[var(--indigo)]",
    chip: "bg-[var(--indigo)] text-white",
    ring: "ring-[var(--indigo)]/40",
  },
};

export function PageViewer({
  src,
  alt,
  highlight,
  tone,
  label,
  value,
  confidence,
}: {
  src: string;
  alt: string;
  highlight: BBox | null;
  tone: Tone;
  label: string;
  value?: string | null;
  confidence?: number | null;
}) {
  const still = useReducedMotion();
  // `t` ya es el tono del recuadro en este componente.
  const words = useI18n().t.viewer;
  const [ready, setReady] = useState(false);
  const [aspect, setAspect] = useState(1.3); // alto / ancho de la pagina
  const [lensOn, setLensOn] = useState(true);
  const [boost, setBoost] = useState(1); // zoom extra que pide la persona

  // Un poco de aire alrededor del dato: el OCR recorta justo al borde de las
  // letras, y un recuadro pegado al texto lo tapa.
  const box = highlight ? pad(highlight, 0.006, 0.004) : null;
  const spring = still ? { duration: 0 } : { type: "spring" as const, stiffness: 220, damping: 30, mass: 0.9 };
  const t = TONE[tone];

  // Zoom: que el dato ocupe ~72 % de la lupa a lo ancho, sin pasarse de alto.
  let zoom = 1;
  if (box) {
    const byWidth = FILL / box.w;
    const byHeight = (FILL * LENS_RATIO) / (box.h * aspect);
    zoom = clamp(Math.min(byWidth, byHeight) * boost, 1.5, 12);
  }
  const cx = box ? box.x + box.w / 2 : 0.5;
  const cy = box ? box.y + box.h / 2 : 0.5;
  // Imagen dentro de la lupa, en % de la lupa.
  const imgW = zoom * 100;
  const imgLeft = 50 - cx * imgW;
  const imgTop = 50 - (cy * zoom * aspect * 100) / LENS_RATIO;
  const lensOnTop = cy > 0.5;

  return (
    <figure>
      <div className="relative overflow-hidden rounded-2xl border bg-card p-2 shadow-[0_30px_70px_-45px_color-mix(in_oklab,var(--primary)_60%,transparent)]">
        <div className="relative mx-auto w-fit overflow-hidden rounded-xl bg-muted">
          {!ready && <Skeleton className="absolute inset-0 min-h-96 min-w-72 rounded-none" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={src}
            src={src}
            alt={alt}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth) setAspect(img.naturalHeight / img.naturalWidth);
              setReady(true);
            }}
            className={cn(
              "block h-auto max-h-[calc(100dvh-12rem)] w-auto max-w-full transition-opacity duration-500",
              ready ? "opacity-100" : "opacity-0",
            )}
          />

          <AnimatePresence>
            {box && ready && (
              <motion.div
                key="focus"
                initial={still ? false : { opacity: 0, scale: 1.2 }}
                animate={{
                  opacity: 1,
                  scale: 1,
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.w * 100}%`,
                  height: `${box.h * 100}%`,
                }}
                exit={still ? undefined : { opacity: 0 }}
                transition={spring}
                className={cn(
                  "pointer-events-none absolute rounded-[3px] border-2",
                  t.box,
                  // Foco: una sombra enorme oscurece todo menos el recuadro.
                  "shadow-[0_0_0_9999px_color-mix(in_oklab,var(--foreground)_22%,transparent)] dark:shadow-[0_0_0_9999px_rgb(0_0_0/0.45)]",
                )}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {box && ready && lensOn && (
              <motion.div
                key="lens"
                layout={!still}
                initial={still ? false : { opacity: 0, y: lensOnTop ? -12 : 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={still ? undefined : { opacity: 0, scale: 0.96 }}
                transition={spring}
                className={cn(
                  "absolute inset-x-3 z-10 overflow-hidden rounded-xl border bg-card shadow-[0_24px_60px_-20px_rgb(0_0_0/0.45)] ring-2",
                  t.ring,
                  lensOnTop ? "top-3" : "bottom-3",
                )}
              >
                <div className="flex items-center gap-2 border-b bg-card/95 px-3 py-1.5 text-xs">
                  <ZoomIn className="size-3.5 text-muted-foreground" aria-hidden />
                  <span className={cn("rounded-md px-1.5 py-0.5 font-medium", t.chip)}>{label}</span>
                  {value != null && value !== "" && (
                    <span className="min-w-0 truncate text-muted-foreground">
                      {words.read} <span className="figure text-foreground">{value}</span>
                    </span>
                  )}
                  {confidence != null && (
                    <span className="figure ml-auto shrink-0 text-muted-foreground">
                      {Math.round(confidence * 100)}%
                    </span>
                  )}
                  <span className={cn("flex shrink-0 items-center", confidence == null && "ml-auto")}>
                    <LensButton label={words.zoomOut} onClick={() => setBoost((b) => clamp(b / 1.4, 0.5, 3))}>
                      <Minus className="size-3" />
                    </LensButton>
                    <span className="figure w-9 text-center text-[11px] text-muted-foreground">
                      {zoom.toFixed(1)}x
                    </span>
                    <LensButton label={words.zoomIn} onClick={() => setBoost((b) => clamp(b * 1.4, 0.5, 3))}>
                      <Plus className="size-3" />
                    </LensButton>
                  </span>
                </div>
                <div className="relative w-full overflow-hidden bg-white" style={{ aspectRatio: `${1 / LENS_RATIO}` }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <motion.img
                    src={src}
                    alt=""
                    aria-hidden
                    draggable={false}
                    initial={false}
                    animate={{ width: `${imgW}%`, left: `${imgLeft}%`, top: `${imgTop}%` }}
                    transition={spring}
                    className="absolute max-w-none select-none"
                  />
                  {/* El mismo recuadro, en grande y centrado. */}
                  <motion.div
                    aria-hidden
                    initial={false}
                    animate={{
                      width: `${box.w * zoom * 100}%`,
                      height: `${(box.h * zoom * aspect * 100) / LENS_RATIO}%`,
                    }}
                    transition={spring}
                    className={cn(
                      "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md border-2",
                      t.box,
                    )}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {box && ready && (
            <button
              type="button"
              onClick={() => setLensOn((v) => !v)}
              aria-pressed={lensOn}
              className={cn(
                "absolute right-3 z-20 inline-flex items-center gap-1.5 rounded-full border bg-card/90 px-2.5 py-1 text-xs font-medium shadow-sm backdrop-blur transition-colors hover:bg-card",
                lensOn && lensOnTop ? "bottom-3" : lensOn ? "top-3" : "bottom-3",
              )}
            >
              <Search className="size-3.5" />
              {lensOn ? words.hideLens : words.showLens}
            </button>
          )}
        </div>
      </div>
    </figure>
  );
}

function LensButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-90"
    >
      {children}
    </button>
  );
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function pad(b: BBox, px: number, py: number): BBox {
  const x = clamp(b.x - px, 0, 1);
  const y = clamp(b.y - py, 0, 1);
  return { x, y, w: clamp(b.w + 2 * px, 0, 1 - x), h: clamp(b.h + 2 * py, 0, 1 - y) };
}
