"use client";

/**
 * Mapa de proveedores: un rectángulo por proveedor, del tamaño de lo que se
 * le paga. Al tocarlo se abren sus facturas.
 *
 * Las barras comparan bien a los primeros; el mapa además muestra la forma
 * del gasto completo, si un proveedor se lleva la mitad o si está repartido
 * entre muchos, y "Otros" cuenta lo que no cabe.
 *
 * El acomodo es "squarified" (Bruls, Huizing y van Wijk): rectángulos lo más
 * cuadrados posible, porque un área se compara mal cuando es una tira. Es
 * propio y no de Recharts para que cada rectángulo sea un botón de verdad,
 * con foco, teclado y su propia animación.
 */
import { ArrowUpRight, LayoutGrid, Merge, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { VendorRest, VendorTile } from "@/lib/dashboard-api";
import { cn } from "@/lib/utils";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { compactMoney, money, percent, shortVendor } from "./format";

const GAP = 3;

interface Item {
  key: string;
  label: string;
  value: number;
  tile: VendorTile | null; // null = "Otros"
  rank: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function VendorTreemap({
  tiles,
  rest,
  currency,
  index,
  className,
}: {
  tiles: VendorTile[];
  rest: VendorRest | null;
  currency: string;
  index: number;
  className?: string;
}) {
  const still = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const height = width < 520 ? 380 : 340;
  const items: Item[] = useMemo(() => {
    const out: Item[] = tiles.map((t, i) => ({
      key: t.vendor_name,
      label: t.vendor_name,
      value: t.total_sum,
      tile: t,
      rank: i,
    }));
    if (rest && rest.total_sum > 0) {
      out.push({
        key: "__otros",
        label: `Otros ${rest.vendors}`,
        value: rest.total_sum,
        tile: null,
        rank: out.length,
      });
    }
    return out;
  }, [tiles, rest]);

  const total = items.reduce((n, i) => n + i.value, 0);
  const rects = useMemo(
    () => (width > 0 ? squarify(items, { x: 0, y: 0, w: width, h: height }) : []),
    [items, width, height],
  );
  const current = tiles.find((t) => t.vendor_name === selected) ?? null;
  const top = items[0];

  return (
    <ChartCard
      title="Mapa de proveedores"
      icon={LayoutGrid}
      index={index}
      className={className}
      description="Cada rectángulo mide lo que se le paga. Toca uno para ver sus facturas."
      footer={
        top && total > 0 ? (
          <>
            Los tres primeros suman el{" "}
            <span className="figure text-foreground">
              {percent(items.slice(0, 3).reduce((n, i) => n + i.value, 0) / total)}
            </span>{" "}
            del gasto
            {rest ? `; ${rest.vendors} proveedores más van en "Otros".` : "."}
          </>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <ChartEmpty
          icon={LayoutGrid}
          title="Todavía no hay proveedores"
          hint="Aparecen cuando una factura trae quién la emite y su total."
        />
      ) : (
        <>
          <div ref={box} className="relative w-full" style={{ height }}>
            {rects.map(({ item, rect }) => {
              const share = item.value / total;
              const roomy = rect.w > 96 && rect.h > 58;
              const tiny = rect.w < 46 || rect.h < 30;
              const active = selected === item.key;
              const dim = selected !== null && !active;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={!item.tile}
                  onClick={() => setSelected(active ? null : item.key)}
                  aria-pressed={item.tile ? active : undefined}
                  aria-label={`${item.label}: ${money(item.value, currency)}, ${percent(share)} del gasto`}
                  title={`${item.label} · ${money(item.value, currency)}${
                    (item.tile?.variants ?? 0) > 1 ? ` · une ${item.tile!.variants} variantes del nombre` : ""
                  }`}
                  className={cn(
                    "mosaico-entra group absolute flex origin-top-left flex-col justify-between overflow-hidden rounded-lg p-2 text-left",
                    "transition-[opacity,filter,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none",
                    item.tile ? "cursor-pointer hover:brightness-110" : "cursor-default",
                    active && "ring-[3px] ring-resaltador ring-offset-2 ring-offset-card",
                    dim && "opacity-45",
                  )}
                  style={{
                    left: rect.x,
                    top: rect.y,
                    width: Math.max(0, rect.w - GAP),
                    height: Math.max(0, rect.h - GAP),
                    background: item.tile ? shade(item.rank, items.length) : undefined,
                    backgroundImage: item.tile
                      ? undefined
                      : "repeating-linear-gradient(135deg, color-mix(in oklab, var(--foreground) 7%, transparent) 0 6px, color-mix(in oklab, var(--foreground) 3%, transparent) 6px 12px)",
                    color: item.tile ? (item.rank < 5 ? "var(--primary-foreground)" : "var(--foreground)") : "var(--muted-foreground)",
                    animationDelay: still ? undefined : `${item.rank * 45}ms`,
                  }}
                >
                  {!tiny && (
                    <span className={cn("leading-tight font-medium", roomy ? "text-sm" : "text-[11px]")}>
                      {shortVendor(item.label, roomy ? Math.max(12, Math.floor(rect.w / 8)) : Math.max(6, Math.floor(rect.w / 7)))}
                    </span>
                  )}
                  {roomy && (
                    <span className="figure flex items-end justify-between gap-2 text-xs">
                      <span className="text-base font-semibold">{compactMoney(item.value)}</span>
                      <span className="opacity-75">{percent(share)}</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <AnimatePresence initial={false}>
            {current && (
              <motion.div
                key={current.vendor_name}
                initial={still ? false : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={still ? undefined : { opacity: 0, height: 0 }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden"
              >
                <div className="mt-4 rounded-xl border bg-background/60 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{current.vendor_name}</span>
                        {(current.variants ?? 0) > 1 && (
                          <span
                            title="Las facturas traían el nombre escrito de distintas formas; aquí se cuentan como un solo proveedor."
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--indigo)]/10 px-1.5 py-px text-[11px] text-[var(--indigo)]"
                          >
                            <Merge className="size-3" aria-hidden />
                            {current.variants} variantes unificadas
                          </span>
                        )}
                      </p>
                      <p className="figure text-xs text-muted-foreground">
                        {money(current.total_sum, currency)} · {current.invoice_count}{" "}
                        {current.invoice_count === 1 ? "factura" : "facturas"} ·{" "}
                        {percent(current.total_sum / total)} del gasto
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelected(null)}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label="Cerrar"
                    >
                      <X className="size-4" aria-hidden />
                    </button>
                  </div>
                  <ul className="mt-2 divide-y">
                    {current.invoices.map((inv) => (
                      <li key={inv.document_id}>
                        <Link
                          href={`/documents/${inv.document_id}`}
                          className="group flex items-center gap-3 rounded-md px-1 py-2 text-sm hover:bg-muted/60"
                        >
                          <span className="figure w-24 shrink-0 text-xs text-muted-foreground">
                            {inv.issue_date
                              ? new Date(inv.issue_date + "T00:00").toLocaleDateString("es-SV", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })
                              : "Sin fecha"}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {inv.invoice_number ? `N.º ${inv.invoice_number}` : "Sin número"}
                          </span>
                          <span className="figure font-medium">
                            {inv.total != null ? money(inv.total, currency) : "—"}
                          </span>
                          <ArrowUpRight
                            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                            aria-hidden
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {current.invoice_count > current.invoices.length && (
                    <p className="mt-1 px-1 text-xs text-muted-foreground">
                      Las {current.invoices.length} más altas de {current.invoice_count}.
                    </p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </ChartCard>
  );
}

/** Del cobalto pleno al lavado, según el puesto: el más grande, el más intenso. */
function shade(rank: number, count: number): string {
  const t = count <= 1 ? 0 : rank / (count - 1);
  const pct = Math.round(100 - t * 78);
  return `color-mix(in oklab, var(--primary) ${pct}%, var(--card))`;
}

/** Squarified treemap: llena el lado corto con una fila mientras la peor
 * proporción de esa fila mejore; cuando empeora, cierra la fila y sigue. */
function squarify(items: Item[], area: Rect): { item: Item; rect: Rect }[] {
  const total = items.reduce((n, i) => n + i.value, 0);
  if (total <= 0) return [];
  const scale = (area.w * area.h) / total;
  // "Otros" va siempre al final, en la esquina: no es un proveedor.
  const queue = [...items]
    .sort((a, b) => Number(!a.tile) - Number(!b.tile) || b.value - a.value)
    .map((item) => ({ item, a: item.value * scale }));
  const out: { item: Item; rect: Rect }[] = [];
  let free = { ...area };

  const worst = (row: number[], side: number) => {
    const s = row.reduce((a, b) => a + b, 0);
    const max = Math.max(...row);
    const min = Math.min(...row);
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };

  while (queue.length) {
    const side = Math.min(free.w, free.h);
    const row: typeof queue = [queue.shift()!];
    while (queue.length) {
      const next = queue[0];
      const before = worst(row.map((r) => r.a), side);
      const after = worst([...row, next].map((r) => r.a), side);
      if (after > before) break;
      row.push(queue.shift()!);
    }
    const sum = row.reduce((n, r) => n + r.a, 0);
    if (free.w >= free.h) {
      // Columna a la izquierda.
      const w = sum / free.h;
      let y = free.y;
      for (const r of row) {
        const h = r.a / w;
        out.push({ item: r.item, rect: { x: free.x, y, w, h } });
        y += h;
      }
      free = { x: free.x + w, y: free.y, w: free.w - w, h: free.h };
    } else {
      // Fila arriba.
      const h = sum / free.w;
      let x = free.x;
      for (const r of row) {
        const w = r.a / h;
        out.push({ item: r.item, rect: { x, y: free.y, w, h } });
        x += w;
      }
      free = { x: free.x, y: free.y + h, w: free.w, h: free.h - h };
    }
  }
  return out;
}
