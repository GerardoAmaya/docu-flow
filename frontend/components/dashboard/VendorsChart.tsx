"use client";

/**
 * A quien se le paga mas. Barras horizontales porque los nombres de
 * proveedor son largos y asi se leen sin girar la cabeza.
 */
import { Store } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useSyncExternalStore } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { VendorPoint } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { compactMoney, money, percent, shortVendor } from "./format";

export function VendorsChart({
  data,
  grandTotal,
  currency,
  index,
}: {
  data: VendorPoint[];
  grandTotal: number;
  currency: string;
  index: number;
}) {
  const still = useReducedMotion();
  const { locale, t } = useI18n();
  const tx = t.dashboard;
  const v = tx.vendors;
  const config = { total_sum: { label: tx.billed, color: "var(--primary)" } } satisfies ChartConfig;
  const wide = useWide();
  const rows = data.map((v) => ({ ...v, label: shortVendor(v.vendor_name, wide ? 30 : 16) }));
  const top = data[0];
  const topShare = top && grandTotal > 0 ? top.total_sum / grandTotal : 0;

  return (
    <ChartCard
      title={v.title}
      icon={Store}
      index={index}
      description={v.description}
      footer={
        top && topShare > 0 ? (
          <>
            <span className="font-medium text-foreground">{shortVendor(top.vendor_name, 40)}</span>
            {v.concentrates.before}
            <span className="figure text-foreground">{percent(topShare)}</span>
            {v.concentrates.after}
          </>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <ChartEmpty
          icon={Store}
          title={v.emptyTitle}
          hint={v.emptyHint}
        />
      ) : (
        <ChartContainer
          config={config}
          className="aspect-auto w-full"
          style={{ height: Math.max(160, rows.length * 38 + 16) }}
        >
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 64, left: 0, bottom: 0 }}>
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <XAxis type="number" dataKey="total_sum" hide />
            <YAxis
              type="category"
              dataKey="label"
              tickLine={false}
              axisLine={false}
              width={wide ? 196 : 112}
              tick={{ fontSize: 11 }}
            />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  indicator="line"
                  labelFormatter={(_, payload) =>
                    (payload?.[0]?.payload?.vendor_name as string | undefined) ?? ""
                  }
                  formatter={(_value, _name, item) => {
                    const p = item.payload as VendorPoint;
                    return (
                      <div className="flex w-full flex-col gap-1">
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">{tx.billed}</span>
                          <span className="figure font-medium">{money(p.total_sum, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-muted-foreground">{tx.invoicesLabel}</span>
                          <span className="figure">{p.invoice_count}</span>
                        </div>
                      </div>
                    );
                  }}
                />
              }
            />
            <Bar
              dataKey="total_sum"
              fill="var(--color-total_sum)"
              radius={4}
              barSize={22}
              isAnimationActive={!still}
              animationDuration={700}
            >
              <LabelList
                dataKey="total_sum"
                position="right"
                offset={8}
                className="figure fill-foreground"
                fontSize={11}
                formatter={(v: unknown) => compactMoney(Number(v), locale)}
              />
            </Bar>
          </BarChart>
        </ChartContainer>
      )}
    </ChartCard>
  );
}

// En telefono el eje de nombres se angosta para dejarle espacio a las barras.
const WIDE = "(min-width: 640px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}
