"use client";

/**
 * Cifra principal con su cambio y, si hay serie, una linea de tendencia.
 *
 * Misma piel que las cifras de Facturas. El cambio se pinta por lo que
 * significa y no por el signo: que suban los campos por revisar es malo.
 */
import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { Area, AreaChart, YAxis } from "recharts";

import { CountUp } from "@/components/CountUp";
import { ChartContainer, type ChartConfig } from "@/components/ui/chart";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { percent } from "./format";

export type KpiTone = "flag" | "ok" | undefined;

export function KpiCard({
  icon: Icon,
  label,
  value,
  decimals = 0,
  prefix = "",
  suffix,
  delta,
  deltaLabel,
  goodWhen = "up",
  note,
  tone,
  spark,
  index,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  delta?: number | null;
  deltaLabel?: string;
  goodWhen?: "up" | "down" | "neutral";
  note?: string;
  tone?: KpiTone;
  spark?: number[];
  index: number;
}) {
  const still = useReducedMotion();
  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: still ? 0 : index * 0.06, duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border bg-card/80 p-4 backdrop-blur transition-shadow hover:shadow-[0_18px_40px_-28px_color-mix(in_oklab,var(--primary)_60%,transparent)]",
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
      <dd className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="whitespace-nowrap">
          <CountUp
            value={value}
            decimals={decimals}
            prefix={prefix}
            className={cn(
              "figure text-2xl font-semibold tracking-tight",
              tone === "flag" && "text-atencion-tinta",
            )}
          />
          {suffix && <span className="figure ml-0.5 text-lg text-muted-foreground">{suffix}</span>}
        </span>
        {delta !== undefined && <Delta value={delta} goodWhen={goodWhen} label={deltaLabel} />}
      </dd>
      {note && <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>}
      {spark && spark.length > 1 && <Sparkline values={spark} still={!!still} />}
    </motion.div>
  );
}

function Delta({
  value,
  goodWhen,
  label,
}: {
  value: number | null;
  goodWhen: "up" | "down" | "neutral";
  label?: string;
}) {
  const k = useI18n().t.dashboard.kpi;
  if (value === null) {
    return label ? <span className="text-xs text-muted-foreground">{label}</span> : null;
  }
  const flat = Math.abs(value) < 0.005;
  const up = value > 0;
  // Que suba lo facturado no es ni bueno ni malo: solo se informa.
  const good = flat || goodWhen === "neutral" ? null : up === (goodWhen === "up");
  const Arrow = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <span
        className={cn(
          "figure inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium",
          good === null
            ? "bg-muted text-muted-foreground"
            : good
              ? "bg-verificado/12 text-verificado"
              : "bg-destructive/10 text-destructive",
        )}
      >
        <Arrow className="size-3" aria-hidden />
        <span className="sr-only">{flat ? k.flat : up ? k.up : k.down}</span>
        {flat ? "0\u202F%" : percent(Math.abs(value), Math.abs(value) < 0.1 ? 1 : 0)}
      </span>
      {label && <span className="text-muted-foreground">{label}</span>}
    </span>
  );
}

function Sparkline({ values, still }: { values: number[]; still: boolean }) {
  const label = useI18n().t.dashboard.kpi.value;
  const sparkConfig = { v: { label, color: "var(--primary)" } } satisfies ChartConfig;
  const data = values.map((v, i) => ({ i, v }));
  const gradient = `spark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <div aria-hidden className="-mx-4 -mb-4 mt-3">
      <ChartContainer config={sparkConfig} className="aspect-auto h-12 w-full">
        <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-v)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--color-v)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={[0, "dataMax"]} />
          <Area
            dataKey="v"
            type="monotone"
            stroke="var(--color-v)"
            strokeWidth={2}
            fill={`url(#${gradient})`}
            isAnimationActive={!still}
          />
        </AreaChart>
      </ChartContainer>
    </div>
  );
}
