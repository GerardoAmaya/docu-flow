"use client";

/**
 * En que punto del camino esta cada documento.
 *
 * Los colores son los de las pastillas de estado de toda la app: verde
 * verificado, resaltador por revisar, cobalto trabajando, rojo fallo. Cada
 * tramo lleva ademas su nombre y su numero en la leyenda, nunca solo color.
 */
import { CircleCheck, CircleDashed, Loader, PieChart as PieIcon, TriangleAlert, XCircle } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { Cell, Label, Pie, PieChart } from "recharts";

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { DocumentStatus } from "@/lib/api";
import type { StatusCount } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { integer, percent } from "./format";

type Group = "completed" | "review" | "working" | "failed";

const GROUP_OF: Record<DocumentStatus, Group> = {
  completed: "completed",
  needs_review: "review",
  pending: "working",
  ocr_running: "working",
  extracting: "working",
  embedding: "working",
  failed: "failed",
};

const COLORS = {
  completed: "var(--verificado)",
  // En claro el amarillo puro casi no se ve sobre el papel: se tuesta un
  // poco hacia su tinta. En oscuro las dos son la misma, no cambia nada.
  review: "color-mix(in oklab, var(--resaltador) 72%, var(--atencion-tinta))",
  working: "var(--primary)",
  failed: "var(--destructive)",
};

const ICON = {
  completed: CircleCheck,
  review: TriangleAlert,
  working: Loader,
  failed: XCircle,
};

export function StatusDonut({ data, index }: { data: StatusCount[]; index: number }) {
  const still = useReducedMotion();
  const s = useI18n().t.dashboard.status;
  const config = Object.fromEntries(
    (Object.keys(COLORS) as Group[]).map((g) => [g, { label: s.groups[g], color: COLORS[g] }]),
  ) as Record<Group, { label: string; color: string }> satisfies ChartConfig;
  const counts = new Map<Group, number>();
  for (const s of data) {
    const g = GROUP_OF[s.status] ?? "working";
    counts.set(g, (counts.get(g) ?? 0) + s.count);
  }
  const order: Group[] = ["completed", "review", "working", "failed"];
  const rows = order
    .map((g) => ({ group: g, count: counts.get(g) ?? 0, fill: `var(--color-${g})` }))
    .filter((r) => r.count > 0);
  const total = rows.reduce((n, r) => n + r.count, 0);

  return (
    <ChartCard
      title={s.title}
      icon={PieIcon}
      index={index}
      description={s.description}
    >
      {total === 0 ? (
        <ChartEmpty icon={CircleDashed} title={s.empty} />
      ) : (
        <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col">
          <ChartContainer config={config} className="aspect-square h-48 shrink-0">
            <PieChart>
              <ChartTooltip
                cursor={false}
                content={<ChartTooltipContent hideLabel nameKey="group" />}
              />
              <Pie
                data={rows}
                dataKey="count"
                nameKey="group"
                innerRadius={58}
                outerRadius={84}
                paddingAngle={rows.length > 1 ? 2 : 0}
                cornerRadius={4}
                stroke="var(--card)"
                strokeWidth={2}
                isAnimationActive={!still}
                animationDuration={700}
              >
                {rows.map((r) => (
                  <Cell key={r.group} fill={r.fill} />
                ))}
                <Label
                  content={({ viewBox }) => {
                    if (!viewBox || !("cx" in viewBox)) return null;
                    const { cx, cy } = viewBox as { cx: number; cy: number };
                    return (
                      <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle">
                        <tspan x={cx} y={cy - 6} className="figure fill-foreground text-2xl font-semibold">
                          {integer(total)}
                        </tspan>
                        <tspan x={cx} y={cy + 16} className="fill-muted-foreground text-xs">
                          {s.documents}
                        </tspan>
                      </text>
                    );
                  }}
                />
              </Pie>
            </PieChart>
          </ChartContainer>

          <ul className="grid w-full gap-1.5 text-sm">
            {rows.map((r) => {
              const Icon = ICON[r.group];
              return (
                <li key={r.group} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-[3px]"
                    style={{ background: config[r.group].color }}
                  />
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex-1">{config[r.group].label}</span>
                  <span className="figure font-medium">{integer(r.count)}</span>
                  <span className="figure w-12 text-right text-xs text-muted-foreground">
                    {percent(r.count / total)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}
