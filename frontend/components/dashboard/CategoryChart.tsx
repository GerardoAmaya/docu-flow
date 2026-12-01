"use client";

/**
 * En que se gasta: el total repartido por categoria.
 *
 * La dona da la forma (una categoria que se lleva la mitad se ve de lejos) y
 * la lista ordenada da las cifras: monto, parte del total y cuantas facturas.
 * Al pasar por un tramo o un renglon, el centro de la dona cuenta esa
 * categoria; al tocarlo queda fijo. Cada tramo lleva icono y nombre en la
 * lista, nunca solo color.
 */
import { Tags } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { Cell, Pie, PieChart } from "recharts";

import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { categoryMeta, UNCATEGORIZED, type CategoryMeta } from "@/lib/categories";
import type { CategoryPoint } from "@/lib/dashboard-api";
import { cn } from "@/lib/utils";

import { ChartCard, ChartEmpty, Segmented } from "./ChartCard";
import { compactMoney, integer, money, percent } from "./format";

type Measure = "total" | "count";

interface Row {
  key: string;
  meta: CategoryMeta;
  label: string;
  total: number;
  count: number;
  value: number;
  share: number;
}

// La dona no lee configuracion de colores: cada tramo trae el suyo.
const config = {} satisfies ChartConfig;

export function CategoryChart({
  data,
  currency,
  index,
  className,
}: {
  data: CategoryPoint[] | undefined;
  currency: string;
  index: number;
  className?: string;
}) {
  const still = useReducedMotion();
  const [measure, setMeasure] = useState<Measure>("total");
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);

  const rows: Row[] = useMemo(() => {
    const list = (data ?? []).filter((c) => (measure === "total" ? c.total_sum > 0 : c.invoice_count > 0));
    const sum = list.reduce((n, c) => n + (measure === "total" ? c.total_sum : c.invoice_count), 0);
    return list
      .map((c) => {
        const value = measure === "total" ? c.total_sum : c.invoice_count;
        const meta = categoryMeta(c.category, c.label);
        return {
          key: c.category,
          meta,
          // La etiqueta propia manda: asi un cambio de nombre en el servidor
          // no exige tocar el cliente.
          label: c.label || meta.label,
          total: c.total_sum,
          count: c.invoice_count,
          value,
          share: sum ? value / sum : 0,
        };
      })
      // "Sin clasificar" va al final aunque pese mas: no es una categoria.
      .sort((a, b) => Number(a.key === UNCATEGORIZED) - Number(b.key === UNCATEGORIZED) || b.value - a.value);
  }, [data, measure]);

  const grandTotal = rows.reduce((n, r) => n + r.total, 0);
  const grandCount = rows.reduce((n, r) => n + r.count, 0);
  const focusKey = hover ?? pinned;
  const focus = rows.find((r) => r.key === focusKey) ?? null;
  const classified = rows.filter((r) => r.key !== UNCATEGORIZED);
  const top = classified[0];
  const unsorted = rows.find((r) => r.key === UNCATEGORIZED);

  return (
    <ChartCard
      title="Gasto por categoría"
      icon={Tags}
      index={index}
      className={className}
      description="En qué se va el dinero. Toca una categoría para fijarla."
      action={
        rows.length > 0 ? (
          <Segmented
            label="Medida"
            layoutId="category-measure"
            value={measure}
            onChange={setMeasure}
            options={[
              { value: "total", label: "Monto" },
              { value: "count", label: "Facturas" },
            ]}
          />
        ) : undefined
      }
      footer={
        top ? (
          <>
            <span className="text-foreground">{top.label}</span> se lleva el{" "}
            <span className="figure text-foreground">{percent(top.share)}</span>{" "}
            {measure === "total" ? "del gasto" : "de las facturas"}
            {unsorted
              ? `; ${integer(unsorted.count)} ${unsorted.count === 1 ? "factura sigue" : "facturas siguen"} sin clasificar.`
              : "."}
          </>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <ChartEmpty
          icon={Tags}
          title="Todavía no hay categorías"
          hint="Cada factura se clasifica al extraerla: aquí aparecen en cuanto haya alguna clasificada."
        />
      ) : (
        <div className="grid items-center gap-6 md:grid-cols-[minmax(0,14rem)_1fr] md:gap-8">
          <div className="relative mx-auto aspect-square w-full max-w-48 md:max-w-56">
            <ChartContainer config={config} className="aspect-square size-full">
              <PieChart>
                <Pie
                  data={rows}
                  dataKey="value"
                  nameKey="label"
                  innerRadius="68%"
                  outerRadius="98%"
                  paddingAngle={rows.length > 1 ? 1.5 : 0}
                  cornerRadius={4}
                  stroke="var(--card)"
                  strokeWidth={2}
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={!still}
                  animationDuration={800}
                  onMouseLeave={() => setHover(null)}
                >
                  {rows.map((r) => (
                    <Cell
                      key={r.key}
                      fill={r.meta.color}
                      className="cursor-pointer transition-opacity duration-200"
                      opacity={focusKey && focusKey !== r.key ? 0.28 : 1}
                      onMouseEnter={() => setHover(r.key)}
                      onClick={() => setPinned((p) => (p === r.key ? null : r.key))}
                    />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>

            {/* El centro dice el total, o la categoria que se esta mirando. */}
            <div
              aria-live="polite"
              className="pointer-events-none absolute inset-[20%] flex flex-col items-center justify-center text-center"
            >
              {focus ? (
                <motion.div
                  key={focus.key}
                  initial={still ? false : { opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2 }}
                  className="flex flex-col items-center"
                >
                  <span
                    className="grid size-7 place-items-center rounded-lg"
                    style={{
                      color: focus.meta.color,
                      background: `color-mix(in oklab, ${focus.meta.color} 14%, transparent)`,
                    }}
                  >
                    <focus.meta.icon className="size-4" aria-hidden />
                  </span>
                  <span className="figure mt-1 text-xl font-semibold tracking-tight">
                    {measure === "total" ? compactMoney(focus.total) : integer(focus.count)}
                  </span>
                  <span className="line-clamp-2 max-w-full text-[11px] leading-tight text-muted-foreground">
                    {focus.label}
                  </span>
                </motion.div>
              ) : (
                <>
                  <span className="figure text-2xl font-semibold tracking-tight">
                    {measure === "total" ? compactMoney(grandTotal) : integer(grandCount)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {measure === "total" ? "en total" : grandCount === 1 ? "factura" : "facturas"}
                  </span>
                </>
              )}
            </div>
          </div>

          <ul
            className={cn("min-w-0 space-y-0.5", rows.length > 5 && "gap-x-4 lg:columns-2 lg:[&>li]:mb-0.5 lg:space-y-0")}
            onMouseLeave={() => setHover(null)}>
            {rows.map((r, i) => {
              const Icon = r.meta.icon;
              const active = focusKey === r.key;
              const dim = focusKey !== null && !active;
              return (
                <li key={r.key} className="break-inside-avoid">
                  <button
                    type="button"
                    aria-pressed={pinned === r.key}
                    onMouseEnter={() => setHover(r.key)}
                    onFocus={() => setHover(r.key)}
                    onBlur={() => setHover(null)}
                    onClick={() => setPinned((p) => (p === r.key ? null : r.key))}
                    className={cn(
                      "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg px-2 py-1.5 text-left transition-[background-color,opacity] duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      active ? "bg-muted" : "hover:bg-muted/60",
                      dim && "opacity-55",
                    )}
                  >
                    <span
                      className="grid size-7 place-items-center rounded-lg"
                      style={{
                        color: r.meta.color,
                        background: `color-mix(in oklab, ${r.meta.color} 14%, transparent)`,
                      }}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-medium">{r.label}</span>
                        <span className="figure shrink-0 text-sm font-medium">
                          {measure === "total" ? money(r.total, currency) : integer(r.count)}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.06]">
                          <motion.span
                            className="block h-full rounded-full"
                            style={{
                              background: r.meta.color,
                              ...(r.key === UNCATEGORIZED && {
                                backgroundImage:
                                  "repeating-linear-gradient(135deg, transparent 0 3px, color-mix(in oklab, var(--card) 45%, transparent) 3px 6px)",
                              }),
                            }}
                            initial={still ? false : { width: 0 }}
                            animate={{ width: `${Math.max(r.share * 100, 1.5)}%` }}
                            transition={{ delay: still ? 0 : 0.15 + i * 0.04, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </span>
                        <span className="figure w-10 shrink-0 text-right text-xs text-muted-foreground">
                          {r.share > 0 && r.share < 0.01 ? "<1\u202F%" : percent(r.share)}
                        </span>
                      </span>
                    </span>
                    <span className="figure hidden w-16 text-right text-xs text-muted-foreground sm:block">
                      {measure === "total"
                        ? `${integer(r.count)} ${r.count === 1 ? "fact." : "facts."}`
                        : compactMoney(r.total)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}
