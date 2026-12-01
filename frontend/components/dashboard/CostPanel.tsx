"use client";

/**
 * Cuanto cuesta leer facturas con el modelo. Solo lo ve un admin.
 *
 * La cifra que importa es la proyeccion a mil documentos: es la que se
 * compara contra digitar a mano, y sale de lo medido, no de una tabla de
 * precios.
 */
import { CircleDollarSign, Cpu, ShieldCheck, Timer, TrendingUp } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { CostPanel as CostData } from "@/lib/dashboard-api";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { integer, longMonth, money, shortMonth } from "./format";

const config = {
  cost_usd: { label: "Costo", color: "var(--indigo)" },
} satisfies ChartConfig;

const PURPOSE_LABEL: Record<string, string> = {
  invoice_extraction: "Extracción de facturas",
  rag_answer: "Asistente (chat)",
};

/** Centavos con sentido: $0.0041 no es "$0.00". */
function usd(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return money(value, "USD");
}

export function CostPanel({ cost, index }: { cost: CostData; index: number }) {
  const still = useReducedMotion();
  // Desde el primer mes con gasto: los meses previos a la app no dicen nada.
  const first = cost.monthly.findIndex((m) => m.calls > 0);
  const months = first < 0 ? [] : cost.monthly.slice(Math.min(first, cost.monthly.length - 6));

  const figures = [
    { icon: CircleDollarSign, label: "Gasto total", value: usd(cost.total_cost_usd) },
    {
      icon: Cpu,
      label: "Por documento",
      value: usd(cost.cost_per_document_usd),
      note: `${integer(cost.documents_billed)} documentos`,
    },
    {
      icon: TrendingUp,
      label: "Proyección × 1000 docs",
      value: usd(cost.projected_cost_per_1000_docs_usd),
      highlight: true,
    },
    {
      icon: Timer,
      label: "Latencia media",
      value: `${(cost.avg_latency_ms / 1000).toLocaleString("es-SV", { maximumFractionDigits: 1 })} s`,
      note: `${integer(cost.total_calls)} llamadas`,
    },
  ];

  return (
    <ChartCard
      title="Costo del modelo"
      icon={CircleDollarSign}
      index={index}
      description="Medido llamada por llamada. Incluye a todas las cuentas."
      action={
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          <ShieldCheck className="size-3.5" aria-hidden />
          Solo admins
        </span>
      }
      footer={
        cost.failed_calls > 0 || cost.mocked_calls > 0 ? (
          <>
            {cost.failed_calls > 0 && `${integer(cost.failed_calls)} llamadas con error. `}
            {cost.mocked_calls > 0 &&
              `${integer(cost.mocked_calls)} simuladas (modo sin API), sin costo real.`}
          </>
        ) : undefined
      }
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <dl className="grid grid-cols-2 gap-3">
          {figures.map((f) => (
            <div
              key={f.label}
              className={
                f.highlight
                  ? "rounded-xl border border-primary/25 bg-primary/[0.06] p-3"
                  : "rounded-xl border bg-background/40 p-3"
              }
            >
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <f.icon className="size-3.5" aria-hidden />
                {f.label}
              </dt>
              <dd
                className={
                  f.highlight
                    ? "figure mt-1 text-xl font-semibold tracking-tight text-primary"
                    : "figure mt-1 text-xl font-semibold tracking-tight"
                }
              >
                {f.value}
              </dd>
              {f.note && <dd className="text-xs text-muted-foreground">{f.note}</dd>}
            </div>
          ))}
        </dl>

        <div className="min-w-0">
          {months.length === 0 ? (
            <ChartEmpty icon={CircleDollarSign} title="Sin llamadas al modelo todavía" />
          ) : (
            <ChartContainer config={config} className="aspect-auto h-44 w-full">
              <BarChart data={months} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={6}
                  minTickGap={12}
                  tickFormatter={shortMonth}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={48}
                  tickFormatter={(v: number) => usd(v)}
                />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, p) => {
                        const m = p?.[0]?.payload?.month as string | undefined;
                        return m ? longMonth(m) : "";
                      }}
                      formatter={(value, _n, item) => (
                        <div className="flex w-full flex-col gap-1">
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-muted-foreground">Costo</span>
                            <span className="figure font-medium">{usd(Number(value))}</span>
                          </div>
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-muted-foreground">Llamadas</span>
                            <span className="figure">{integer(item.payload.calls)}</span>
                          </div>
                        </div>
                      )}
                    />
                  }
                />
                <Bar
                  dataKey="cost_usd"
                  fill="var(--color-cost_usd)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive={!still}
                />
              </BarChart>
            </ChartContainer>
          )}

          {cost.by_purpose.length > 0 && (
            <ul className="mt-4 divide-y rounded-xl border text-sm">
              {cost.by_purpose.map((p) => (
                <li key={p.purpose} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="w-full min-w-0 truncate sm:w-auto sm:flex-1">
                    {PURPOSE_LABEL[p.purpose] ?? p.purpose}
                  </span>
                  <span className="figure text-xs text-muted-foreground">
                    {integer(p.calls)} llamadas ·{" "}
                    {(p.avg_latency_ms / 1000).toLocaleString("es-SV", { maximumFractionDigits: 1 })} s
                  </span>
                  <span className="figure w-20 text-right font-medium">{usd(p.cost_usd)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </ChartCard>
  );
}
