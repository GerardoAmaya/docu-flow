"use client";

/**
 * Que campos necesitan a una persona, y cuando la persona interviene, si el
 * modelo tenia razon.
 *
 * Es la grafica que dice donde mejorar el prompt o el OCR: un campo con mucha
 * correccion es un campo que el modelo lee mal, no uno que tiene mala suerte.
 */
import { ListChecks } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { FieldStats } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { integer, percent } from "./format";

const COLORS = {
  auto: "color-mix(in oklab, var(--primary) 30%, var(--card))",
  confirmed: "var(--verificado)",
  corrected: "var(--destructive)",
  pending: "color-mix(in oklab, var(--resaltador) 72%, var(--atencion-tinta))",
};

type Row = {
  field: string;
  label: string;
  auto: number;
  confirmed: number;
  corrected: number;
  pending: number;
  extracted: number;
  missing: number;
  avg_confidence: number | null;
  touched: number;
};

export function FieldReviewChart({ fields, index }: { fields: FieldStats[]; index: number }) {
  const still = useReducedMotion();
  const { t } = useI18n();
  const w = t.dashboard.fieldReview;
  const config = Object.fromEntries(
    (Object.keys(COLORS) as (keyof typeof COLORS)[]).map((k) => [k, { label: w.legend[k], color: COLORS[k] }]),
  ) satisfies ChartConfig;
  const fieldNames: Record<string, string> = t.fields;
  const rows: Row[] = fields
    .map((f) => {
      const confirmed = Math.max(0, f.reviewed - f.corrected);
      const auto = Math.max(0, f.extracted - f.reviewed - f.pending);
      return {
        field: f.field_name,
        label: fieldNames[f.field_name] ?? f.field_name,
        auto,
        confirmed,
        corrected: f.corrected,
        pending: f.pending,
        extracted: f.extracted,
        missing: f.missing,
        avg_confidence: f.avg_confidence,
        touched: f.extracted ? (f.reviewed + f.pending) / f.extracted : 0,
      };
    })
    .sort((a, b) => b.touched - a.touched || a.label.localeCompare(b.label));

  const reviewed = fields.reduce((n, f) => n + f.reviewed, 0);
  const corrected = fields.reduce((n, f) => n + f.corrected, 0);
  const worst = rows.find((r) => r.touched > 0);

  return (
    <ChartCard
      title={w.title}
      icon={ListChecks}
      index={index}
      description={w.description}
      action={
        reviewed > 0 ? (
          <div className="text-right">
            <p className="figure text-xl font-semibold tracking-tight">
              {percent(1 - corrected / reviewed)}
            </p>
            <p className="text-xs text-muted-foreground">{w.accuracy}</p>
          </div>
        ) : undefined
      }
      footer={
        worst ? (
          <>
            <span className="font-medium text-foreground">{worst.label}</span>
            {w.worst.before}
            <span className="figure text-foreground">{percent(worst.touched)}</span>
            {w.worst.after}
            {reviewed > 0 && (
              <>
                {w.reviewed.before}
                <span className="figure text-foreground">{integer(reviewed)}</span>
                {w.reviewed.middle}
                <span className="figure text-foreground">{integer(corrected)}</span>
                {w.reviewed.after}
              </>
            )}
          </>
        ) : rows.length > 0 ? (
          w.none
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <ChartEmpty icon={ListChecks} title={t.dashboard.noData} />
      ) : (
        <ChartContainer
          config={config}
          className="aspect-auto w-full"
          style={{ height: rows.length * 30 + 56 }}
        >
          <BarChart
            data={rows}
            layout="vertical"
            stackOffset="expand"
            margin={{ top: 0, right: 8, left: 0, bottom: 0 }}
            barCategoryGap={6}
          >
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <XAxis type="number" hide domain={[0, 1]} />
            <YAxis
              type="category"
              dataKey="label"
              tickLine={false}
              axisLine={false}
              width={144}
              tick={{ fontSize: 11 }}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => {
                    const r = payload?.[0]?.payload as Row | undefined;
                    if (!r) return "";
                    return (
                      <span className="flex flex-col">
                        {r.label}
                        <span className="font-normal text-muted-foreground">
                          {r.avg_confidence != null
                            ? w.avg(percent(r.avg_confidence))
                            : w.noConfidence}
                          {r.missing > 0 ? w.missing(r.missing) : ""}
                        </span>
                      </span>
                    );
                  }}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent className="flex-wrap gap-x-4 gap-y-1" />} />
            {(["auto", "confirmed", "corrected", "pending"] as const).map((k, i, all) => (
              <Bar
                key={k}
                dataKey={k}
                stackId="f"
                fill={`var(--color-${k})`}
                stroke="var(--card)"
                strokeWidth={1}
                radius={i === 0 ? [4, 0, 0, 4] : i === all.length - 1 ? [0, 4, 4, 0] : 0}
                isAnimationActive={!still}
                animationDuration={700}
              />
            ))}
          </BarChart>
        </ChartContainer>
      )}
    </ChartCard>
  );
}
