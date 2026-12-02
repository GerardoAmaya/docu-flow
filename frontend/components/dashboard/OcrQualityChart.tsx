"use client";

/**
 * Calidad de lectura de las paginas y tiempo de proceso.
 *
 * Si la extraccion falla mucho, lo primero es saber si el problema empieza
 * antes: una pagina con OCR malo no se arregla con mejor prompt, se arregla
 * con un mejor escaneo.
 */
import { Clock, ScanLine } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Bar, BarChart, Cell, PolarAngleAxis, RadialBar, RadialBarChart, XAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { DocumentStats, OcrStats } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { duration, integer } from "./format";

const COLORS = {
  ocr: "var(--primary)",
  low: "color-mix(in oklab, var(--resaltador) 72%, var(--atencion-tinta))",
  good: "var(--primary)",
};

export function OcrQualityChart({
  ocr,
  documents,
  index,
}: {
  ocr: OcrStats;
  documents: DocumentStats;
  index: number;
}) {
  const still = useReducedMotion();
  const w = useI18n().t.dashboard.ocr;
  const config = Object.fromEntries(
    (Object.keys(COLORS) as (keyof typeof COLORS)[]).map((k) => [k, { label: w.legend[k], color: COLORS[k] }]),
  ) satisfies ChartConfig;
  const avg = ocr.avg_confidence ?? 0;
  const gaugeLow = avg < ocr.min_confidence;
  const gauge = [{ name: "ocr", value: avg, fill: gaugeLow ? "var(--color-low)" : "var(--color-ocr)" }];
  const buckets = ocr.buckets.map((b) => ({ ...b, low: b.end <= ocr.min_confidence + 1e-6 }));

  return (
    <ChartCard
      title={w.title}
      icon={ScanLine}
      index={index}
      description={
        <>
          {w.description.before}
          <span className="figure">{ocr.min_confidence}</span>
          {w.description.after}
        </>
      }
      footer={
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <Clock className="size-3.5" aria-hidden />
          {w.timing.before}
          <span className="figure text-foreground">{duration(documents.processing_p50_s)}</span>
          {w.timing.middle}
          <span className="figure text-foreground">{duration(documents.processing_p90_s)}</span>
          {w.timing.after}
        </span>
      }
    >
      {ocr.pages_with_ocr === 0 ? (
        <ChartEmpty icon={ScanLine} title={w.empty} />
      ) : (
        <div className="grid items-center gap-4 sm:grid-cols-[auto_1fr]">
          <div className="relative mx-auto size-40">
            <ChartContainer config={config} className="aspect-square size-40">
              <RadialBarChart
                data={gauge}
                startAngle={220}
                endAngle={-40}
                innerRadius={58}
                outerRadius={78}
                barSize={14}
              >
                <PolarAngleAxis type="number" domain={[0, 100]} tick={false} axisLine={false} />
                <RadialBar
                  dataKey="value"
                  background
                  cornerRadius={8}
                  isAnimationActive={!still}
                  animationDuration={900}
                />
              </RadialBarChart>
            </ChartContainer>
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
              <div>
                <p className="figure text-2xl font-semibold tracking-tight">
                  {Math.round(avg)}
                  <span className="text-sm text-muted-foreground">/100</span>
                </p>
                <p className="text-xs text-muted-foreground">{w.avg}</p>
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">{w.pages}</dt>
                <dd className="figure text-lg font-semibold">{integer(ocr.pages_with_ocr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{w.lowQuality}</dt>
                <dd
                  className={
                    ocr.low_quality_pages > 0
                      ? "figure text-lg font-semibold text-atencion-tinta"
                      : "figure text-lg font-semibold text-verificado"
                  }
                >
                  {integer(ocr.low_quality_pages)}
                </dd>
              </div>
            </dl>
            <ChartContainer config={config} className="mt-3 aspect-auto h-24 w-full">
              <BarChart data={buckets} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barCategoryGap={4}>
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={4} fontSize={10} />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                  content={
                    <ChartTooltipContent
                      hideIndicator
                      labelFormatter={(_, p) => w.confidence(p?.[0]?.payload?.label ?? "")}
                      formatter={(value) => (
                        <div className="flex w-full items-center justify-between gap-4">
                          <span className="text-muted-foreground">{w.pagesLabel}</span>
                          <span className="figure font-medium">{integer(Number(value))}</span>
                        </div>
                      )}
                    />
                  }
                />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={!still}>
                  {buckets.map((b) => (
                    <Cell key={b.label} fill={b.low ? "var(--color-low)" : "var(--color-good)"} />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>
        </div>
      )}
    </ChartCard>
  );
}
