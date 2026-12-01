"use client";

/**
 * Que tan seguro estuvo el modelo en cada campo que extrajo.
 *
 * Las barras bajo el umbral van en resaltador: son las que terminan en la
 * cola de una persona. Mover el umbral es mover esa frontera, y aqui se ve
 * cuantos campos cruzarian si se moviera un poco.
 */
import { Gauge } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { ConfidenceBucket } from "@/lib/dashboard-api";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { integer, percent } from "./format";

const config = {
  flagged: {
    label: "Va a revisión",
    color: "color-mix(in oklab, var(--resaltador) 72%, var(--atencion-tinta))",
  },
  passed: { label: "Pasa directo", color: "var(--primary)" },
} satisfies ChartConfig;

export function ConfidenceChart({
  buckets,
  threshold,
  missing,
  index,
}: {
  buckets: ConfidenceBucket[];
  threshold: number;
  missing: number;
  index: number;
}) {
  const still = useReducedMotion();
  const rows = buckets.map((b) => ({
    ...b,
    label: `${Math.round(b.start * 100)}`,
    flagged: b.end <= threshold + 1e-9,
  }));
  const total = rows.reduce((n, r) => n + r.count, 0);
  const below = rows.filter((r) => r.flagged).reduce((n, r) => n + r.count, 0);
  const cut = rows.find((r) => !r.flagged)?.label;

  return (
    <ChartCard
      title="Confianza de la extracción"
      icon={Gauge}
      index={index}
      description={
        <>
          Cada campo leído, según qué tan seguro estuvo el modelo. Bajo{" "}
          <span className="figure">{percent(threshold)}</span> lo confirma una persona.
        </>
      }
      footer={
        total > 0 ? (
          <>
            <span className="figure text-foreground">{percent(below / total)}</span> de los campos
            quedó bajo el umbral.
            {missing > 0 && (
              <>
                {" "}
                Los <span className="figure text-foreground">{integer(missing)}</span> en 0 % son
                datos que no venían en el documento.
              </>
            )}
          </>
        ) : undefined
      }
    >
      {total === 0 ? (
        <ChartEmpty icon={Gauge} title="Todavía no hay campos extraídos" />
      ) : (
        <>
          <ChartContainer config={config} className="aspect-auto h-52 w-full">
            <BarChart data={rows} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={6}
                interval={3}
                tickFormatter={(v: string) => `${v}%`}
              />
              <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
              {cut && (
                <ReferenceLine
                  x={cut}
                  position="start"
                  stroke="var(--atencion-tinta)"
                  strokeDasharray="4 3"
                  label={{
                    value: "umbral",
                    position: "top",
                    fill: "var(--atencion-tinta)",
                    fontSize: 10,
                  }}
                />
              )}
              <ChartTooltip
                cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                content={
                  <ChartTooltipContent
                    hideIndicator
                    labelFormatter={(_, payload) => {
                      const b = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                      return b
                        ? `${Math.round(b.start * 100)}–${Math.round(b.end * 100)} % de confianza`
                        : "";
                    }}
                    formatter={(value, _n, item) => {
                      const b = item.payload as (typeof rows)[number];
                      return (
                        <div className="flex w-full items-center justify-between gap-4">
                          <span className="text-muted-foreground">
                            {b.flagged ? "Campos a revisión" : "Campos que pasan"}
                          </span>
                          <span className="figure font-medium">{integer(Number(value))}</span>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={!still} animationDuration={700}>
                {rows.map((r) => (
                  <Cell
                    key={r.label}
                    fill={r.flagged ? "var(--color-flagged)" : "var(--color-passed)"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
            {(["flagged", "passed"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2.5 rounded-[3px]"
                  style={{ background: config[k].color }}
                />
                {config[k].label}
              </span>
            ))}
          </div>
        </>
      )}
    </ChartCard>
  );
}
