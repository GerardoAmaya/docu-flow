"use client";

/**
 * Lo facturado por mes, por fecha de emision.
 *
 * Responde "en que mes se gasto mas" y deja ver los huecos: un mes en cero
 * en medio de la serie suele ser un lote de facturas que no se subio.
 */
import { CalendarRange } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useId, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { MonthPoint } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";

import { ChartCard, ChartEmpty, Segmented } from "./ChartCard";
import { compactMoney, integer, longMonth, money, shortMonth } from "./format";

type Measure = "total" | "count";
type Range = "6" | "12" | "all";

export function MonthlyChart({
  data,
  currency,
  index,
  className,
}: {
  data: MonthPoint[];
  currency: string;
  index: number;
  className?: string;
}) {
  const still = useReducedMotion();
  const { locale, t } = useI18n();
  const tx = t.dashboard;
  const m = tx.monthly;
  const config = {
    total_sum: { label: tx.billed, color: "var(--primary)" },
    invoice_count: { label: tx.invoicesLabel, color: "var(--indigo)" },
  } satisfies ChartConfig;
  const gradient = `monthly-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [measure, setMeasure] = useState<Measure>("total");
  const [range, setRange] = useState<Range>("12");

  const points = useMemo(() => {
    if (range !== "all") return data.slice(-Number(range));
    // "Todo" empieza en el primer mes con datos, no 36 meses atras.
    const first = data.findIndex((p) => p.invoice_count > 0);
    return first < 0 ? data.slice(-6) : data.slice(Math.min(first, data.length - 6));
  }, [data, range]);

  const key = measure === "total" ? "total_sum" : "invoice_count";
  const hasData = points.some((p) => p.invoice_count > 0);
  const best = hasData
    ? points.reduce((a, b) => (b.total_sum > a.total_sum ? b : a), points[0])
    : null;

  return (
    <ChartCard
      title={m.title}
      icon={CalendarRange}
      index={index}
      className={className}
      description={m.description}
      action={
        <div className="flex flex-wrap gap-2">
          <Segmented
            label={tx.measure}
            layoutId="monthly-measure"
            value={measure}
            onChange={setMeasure}
            options={[
              { value: "total", label: tx.amount },
              { value: "count", label: tx.invoicesLabel },
            ]}
          />
          <Segmented
            label={m.range}
            layoutId="monthly-range"
            value={range}
            onChange={setRange}
            options={[
              { value: "6", label: m.months(6) },
              { value: "12", label: m.months(12) },
              { value: "all", label: m.all },
            ]}
          />
        </div>
      }
      footer={
        best && best.total_sum > 0 ? (
          <>
            {m.best.before}
            <span className="font-medium text-foreground">{longMonth(best.month, locale)}</span>
            {m.best.with}
            <span className="figure text-foreground">{money(best.total_sum, currency)}</span>
            {m.best.in}
            {best.invoice_count} {tx.invoices(best.invoice_count)}.
          </>
        ) : undefined
      }
    >
      {!hasData ? (
        <ChartEmpty
          icon={CalendarRange}
          title={m.emptyTitle}
          hint={m.emptyHint}
        />
      ) : (
        <ChartContainer config={config} className="aspect-auto h-64 w-full">
          <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={`var(--color-${key})`} stopOpacity={0.35} />
                <stop offset="100%" stopColor={`var(--color-${key})`} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis
              dataKey="month"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={16}
              tickFormatter={(v: string) => shortMonth(v, locale)}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={52}
              allowDecimals={false}
              tickFormatter={(v: number) => (measure === "total" ? compactMoney(v, locale) : integer(v))}
            />
            <ChartTooltip
              cursor={{ strokeDasharray: "4 4" }}
              content={
                <ChartTooltipContent
                  indicator="line"
                  labelFormatter={(_, payload) => {
                    const month = payload?.[0]?.payload?.month as string | undefined;
                    return month ? longMonth(month, locale) : "";
                  }}
                  formatter={(value, _name, item) => {
                    const p = item.payload as MonthPoint;
                    return (
                      <div className="flex w-full flex-col gap-1">
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">{tx.billed}</span>
                          <span className="figure font-medium">{money(p.total_sum, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">{tx.vat}</span>
                          <span className="figure">{money(p.tax_sum, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">{tx.invoicesLabel}</span>
                          <span className="figure">{integer(Number(p.invoice_count ?? value))}</span>
                        </div>
                      </div>
                    );
                  }}
                />
              }
            />
            <Area
              key={key}
              dataKey={key}
              type="monotone"
              stroke={`var(--color-${key})`}
              strokeWidth={2}
              fill={`url(#${gradient})`}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
              isAnimationActive={!still}
              animationDuration={700}
            />
          </AreaChart>
        </ChartContainer>
      )}
    </ChartCard>
  );
}
