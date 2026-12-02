"use client";

/**
 * Calendario de gasto: un mes como en un calendario de pared, con lo que se
 * gastó escrito en cada día. Las flechas cambian de mes.
 *
 * Antes era la grilla de un año al estilo GitHub (un cuadrito por día): se ve
 * bien, pero solo la entiende quien ya la conoce. Un calendario normal lo lee
 * cualquiera sin explicación.
 *
 * La gráfica mensual dice cuánto se gastó en el mes; esta dice qué días. El
 * azul de fondo sube con el monto (relativo al mes que se mira) y el día más
 * alto lleva el marcatextos. Arranca en el mes de la factura más reciente,
 * igual que la serie mensual, y deja ir hacia atrás hasta un año.
 */
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";

import type { DayPoint } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { ChartCard, ChartEmpty } from "./ChartCard";
import { money } from "./format";

/** Nombres de los dias, de lunes a domingo, en el idioma de la pagina. El
 * 5 de enero de 2026 fue lunes. */
function weekdayNames(locale: string, weekday: "short" | "long"): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const name = new Date(2026, 0, 5 + i).toLocaleDateString(locale, { weekday });
    return weekday === "short" ? name.charAt(0).toUpperCase() + name.slice(1).replace(/\.$/, "") : name;
  });
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Lunes = 0 ... domingo = 6. */
function weekday(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/** Meses desde el año 0: para comparar y moverse sin pelear con Date. */
function monthIndex(d: Date): number {
  return d.getFullYear() * 12 + d.getMonth();
}

function monthName(index: number, locale: string): string {
  return new Date(Math.floor(index / 12), index % 12, 1).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
  });
}

export function SpendCalendar({
  days,
  end,
  currency,
  index,
  className,
}: {
  days: DayPoint[];
  end: string;
  currency: string;
  index: number;
  className?: string;
}) {
  const still = useReducedMotion();
  const { locale, t } = useI18n();
  const words = t.dashboard.calendar;
  const weekdays = useMemo(() => weekdayNames(locale, "short"), [locale]);
  const weekdayLong = useMemo(() => weekdayNames(locale, "long"), [locale]);
  const byDay = useMemo(() => new Map(days.map((d) => [d.day, d])), [days]);
  const last = monthIndex(parseDay(end));
  const first = Math.max(
    last - 12,
    days.length ? monthIndex(parseDay(days[0].day)) : last,
  );
  const [month, setMonth] = useState(last);
  const [direction, setDirection] = useState(0);

  const view = useMemo(() => buildMonth(month, byDay), [month, byDay]);
  const year = useMemo(() => yearStats(days), [days]);

  function go(step: number) {
    setDirection(step);
    setMonth((m) => Math.min(last, Math.max(first, m + step)));
  }

  const name = monthName(month, locale);

  return (
    <ChartCard
      title={words.title}
      icon={CalendarDays}
      index={index}
      className={className}
      description={words.description}
      action={
        days.length > 0 ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => go(-1)}
              disabled={month <= first}
              aria-label={words.prev}
              className="grid size-8 place-items-center rounded-full border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft className="size-4" aria-hidden />
            </button>
            <span className="min-w-36 text-center text-sm font-medium first-letter:uppercase" aria-live="polite">
              {name}
            </span>
            <button
              type="button"
              onClick={() => go(1)}
              disabled={month >= last}
              aria-label={words.next}
              className="grid size-8 place-items-center rounded-full border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronRight className="size-4" aria-hidden />
            </button>
          </div>
        ) : undefined
      }
      footer={
        year.activeDays > 0 ? (
          <dl className="grid grid-cols-3 gap-x-6 gap-y-2">
            <Stat label={words.activeDays} value={String(year.activeDays)} />
            <Stat label={words.avgPerDay} value={money(year.avgPerDay, currency)} />
            <Stat
              label={words.topWeekday}
              value={year.topWeekday != null ? weekdayLong[year.topWeekday] : "—"}
              hint={year.topWeekdayShare ? words.share(Math.round(year.topWeekdayShare * 100)) : undefined}
            />
          </dl>
        ) : undefined
      }
    >
      {days.length === 0 ? (
        <ChartEmpty
          icon={CalendarDays}
          title={words.emptyTitle}
          hint={words.emptyHint}
        />
      ) : (
        <div className="overflow-hidden">
          <p className="mb-4 rounded-xl bg-primary/[0.06] px-3 py-2.5 text-sm text-pretty text-muted-foreground">
            {view.activeDays === 0 ? (
              <>
                {words.noneIn.before}
                <span className="text-foreground">{name}</span>
                {words.noneIn.after}
              </>
            ) : (
              <>
                {words.summary.before}
                <span className="text-foreground">{name}</span>
                {words.summary.had}
                <b className="figure font-semibold text-foreground">{view.activeDays}</b>
                {words.summary.days(view.activeDays)}
                <b className="figure font-semibold text-foreground">{money(view.total, currency)}</b>.
                {view.peak && view.activeDays > 1 && (
                  <>
                    {words.summary.peak}
                    <span className="marcatextos px-0.5 text-foreground">
                      {words.peakDay(weekdayLong[weekday(view.peak.date)], view.peak.date.getDate())}
                    </span>
                    : <b className="figure font-semibold text-foreground">{money(view.peak.total, currency)}</b>.
                  </>
                )}
              </>
            )}
          </p>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5" aria-hidden>
            {weekdays.map((d) => (
              <span key={d} className="pb-1 text-center text-[11px] font-medium text-muted-foreground">
                {d}
              </span>
            ))}
          </div>

          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={month}
              custom={direction}
              initial={still ? false : { opacity: 0, x: direction * 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={still ? undefined : { opacity: 0, x: direction * -40 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-7 gap-1 sm:gap-1.5"
              role="grid"
              aria-label={words.gridAria(name)}
            >
              {view.cells.map((c, i) =>
                c ? (
                  <div
                    key={c.key}
                    role="gridcell"
                    title={
                      c.count
                        ? words.cellTitle(c.count, money(c.total, currency))
                        : words.none
                    }
                    aria-label={`${c.date.getDate()}: ${c.count ? words.cellAria(money(c.total, currency), c.count) : words.noneLower}`}
                    className={cn(
                      "flex h-14 flex-col justify-between rounded-lg border p-1.5 sm:h-16 sm:p-2",
                      c.count ? "border-transparent" : "border-border/60 bg-card",
                      c.peak && "ring-2 ring-resaltador ring-offset-1 ring-offset-card",
                    )}
                    style={
                      c.count
                        ? {
                            background: `color-mix(in oklab, var(--primary) ${c.strength}%, var(--card))`,
                            color: c.strength >= 55 ? "var(--primary-foreground)" : undefined,
                          }
                        : undefined
                    }
                  >
                    <span
                      className={cn(
                        "figure text-[11px] leading-none sm:text-xs",
                        c.count ? "font-semibold" : "text-muted-foreground",
                      )}
                    >
                      {c.date.getDate()}
                    </span>
                    {c.count > 0 && (
                      <span className="figure -mx-0.5 text-right text-[9.5px] leading-tight font-semibold tracking-tighter whitespace-nowrap sm:mx-0 sm:truncate sm:text-xs sm:tracking-normal">
                        <span className="sm:hidden">{tiny(c.total)}</span>
                        <span className="hidden sm:inline">{money(c.total, currency, 0)}</span>
                        {c.count > 1 && (
                          <span className="hidden font-normal opacity-75 lg:block">{words.many(c.count)}</span>
                        )}
                      </span>
                    )}
                  </div>
                ) : (
                  <span key={`blank-${i}`} />
                ),
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </ChartCard>
  );
}

/** Para la celda del telefono: "$63", "$1.1k". */
function tiny(v: number): string {
  if (v < 1000) return `$${Math.round(v)}`;
  return `$${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="figure truncate text-sm font-medium text-foreground first-letter:uppercase">{value}</dd>
      {hint && <dd className="truncate text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

interface DayCell {
  key: string;
  date: Date;
  total: number;
  count: number;
  strength: number; // % de azul de fondo
  peak: boolean;
}

function buildMonth(month: number, byDay: Map<string, DayPoint>) {
  const y = Math.floor(month / 12);
  const m = month % 12;
  const firstDay = new Date(y, m, 1);
  const length = new Date(y, m + 1, 0).getDate();
  const cells: (DayCell | null)[] = Array(weekday(firstDay)).fill(null);
  for (let d = 1; d <= length; d++) {
    const date = new Date(y, m, d);
    const p = byDay.get(iso(date));
    cells.push({
      key: iso(date),
      date,
      total: p?.total_sum ?? 0,
      count: p?.invoice_count ?? 0,
      strength: 0,
      peak: false,
    });
  }
  const active = cells.filter((c): c is DayCell => !!c && c.count > 0);
  const max = Math.max(0, ...active.map((c) => c.total));
  let peak: DayCell | null = null;
  for (const c of active) {
    // Raiz cuadrada: un dia enorme no deja a los demas casi blancos.
    c.strength = Math.round(18 + 82 * (max > 0 ? Math.sqrt(c.total / max) : 1));
    if (!peak || c.total > peak.total) peak = c;
  }
  if (peak && active.length > 1) peak.peak = true;
  return {
    cells,
    activeDays: active.length,
    total: active.reduce((n, c) => n + c.total, 0),
    peak,
  };
}

function yearStats(days: DayPoint[]) {
  const active = days.filter((d) => d.invoice_count > 0);
  const byWeekday = Array(7).fill(0) as number[];
  for (const d of active) byWeekday[weekday(parseDay(d.day))] += d.total_sum;
  const spent = byWeekday.reduce((a, b) => a + b, 0);
  const top = spent > 0 ? byWeekday.indexOf(Math.max(...byWeekday)) : -1;
  return {
    activeDays: active.length,
    avgPerDay: active.length ? spent / active.length : 0,
    topWeekday: top >= 0 ? top : null,
    topWeekdayShare: top >= 0 ? byWeekday[top] / spent : 0,
  };
}
