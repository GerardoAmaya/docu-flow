"use client";

/**
 * Panel: como va la lectura de facturas, de un vistazo.
 *
 * Arriba cuatro cifras con su cambio; despues el dinero (por mes, por
 * categoria, por dia y por proveedor). Lo tecnico va al final y plegado: la
 * calidad de la lectura y el costo del modelo, este solo para admins.
 *
 * Todo sale de una sola llamada ya filtrada por el servidor segun quien
 * mira: aqui no se decide que datos ve cada rol, solo como se muestran.
 */
import {
  ArrowRight,
  CircleDollarSign,
  FileStack,
  FileUp,
  Gauge,
  RotateCw,
  ScanSearch,
  ShieldCheck,
  Sparkle,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ExportButton } from "@/components/ExportButton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { dashboardApi, type DashboardOverview, type DashboardScope } from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

import { Analyst } from "./Analyst";
import { CategoryChart } from "./CategoryChart";
import { ConfidenceChart } from "./ConfidenceChart";
import { CostPanel } from "./CostPanel";
import { FieldReviewChart } from "./FieldReviewChart";
import { Fold } from "./Fold";
import { change, longMonth, shortMonth } from "./format";
import { KpiCard } from "./KpiCard";
import { MonthlyChart } from "./MonthlyChart";
import { OcrQualityChart } from "./OcrQualityChart";
import { StatusDonut } from "./StatusDonut";
import { SpendCalendar } from "./SpendCalendar";
import { VendorTreemap } from "./VendorTreemap";

const SCOPE_ICON: Record<DashboardScope, typeof Users> = {
  all: Users,
  own: ShieldCheck,
  showcase: Sparkle,
};

export function Dashboard() {
  const { profile, isDemo, can } = useSession();
  const tx = useI18n().t.dashboard;
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await dashboardApi.overview(36, signal);
      setData(next);
      setError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const isAdmin = profile?.role === "admin";
  const ScopeIcon = data ? SCOPE_ICON[data.scope] : null;

  return (
    <main className="pagina-entra relative isolate mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-6">
      <div
        aria-hidden
        className="renglones pointer-events-none absolute top-0 left-1/2 -z-10 h-72 w-screen -translate-x-1/2 [mask-image:linear-gradient(to_bottom,#000,transparent)]"
      />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {isDemo ? tx.eyebrowDemo : tx.eyebrow}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">{tx.title}</h1>
          <p className="mt-2 max-w-xl text-pretty text-muted-foreground">{tx.lead}</p>
        </div>
        <div className="flex items-center gap-2">
          {data && ScopeIcon && (
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-card/70 px-2.5 py-1 text-xs text-muted-foreground">
              <ScopeIcon className="size-3.5" aria-hidden />
              {tx.scope[data.scope]}
            </span>
          )}
          <ExportButton disabled={loading} />
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            disabled={loading || refreshing}
            onClick={() => {
              setRefreshing(true);
              load();
            }}
          >
            <RotateCw className={cn("size-3.5", refreshing && "animate-spin")} aria-hidden />
            {tx.refresh}
          </Button>
        </div>
      </header>

      <Analyst />

      {error && (
        <div
          role="alert"
          className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/8 px-4 py-3 text-sm text-destructive"
        >
          <span>{tx.loadError(error)}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRefreshing(true);
              load();
            }}
          >
            {tx.retry}
          </Button>
        </div>
      )}

      {loading ? (
        <PanelSkeleton showCost={isAdmin} />
      ) : data && data.documents.total === 0 ? (
        <EmptyPanel canUpload={can("upload")} isDemo={isDemo} />
      ) : data ? (
        <Content data={data} showCost={isAdmin} />
      ) : null}
    </main>
  );
}

function Content({ data, showCost }: { data: DashboardOverview; showCost: boolean }) {
  const currency = data.invoices.currency ?? "USD";
  const { locale, t } = useI18n();
  const tx = t.dashboard;
  const k = tx.kpi;

  const kpis = useMemo(() => {
    // El cambio se mide entre el ultimo mes de la serie y el anterior: la
    // serie se ancla en la factura mas reciente, no en hoy.
    const months = data.monthly;
    const last = months.at(-1);
    const prev = months.at(-2);
    const firstWithData = months.findIndex((m) => m.invoice_count > 0);
    const spark = months.slice(Math.max(0, Math.min(firstWithData, months.length - 6))).map((m) => m.total_sum);

    const r = data.review;
    const straight = r.documents_with_fields ? r.straight_through_documents / r.documents_with_fields : 0;

    return {
      spark,
      monthDelta: last && prev ? change(last.total_sum, prev.total_sum) : null,
      monthLabel: prev ? k.vsMonth(shortMonth(prev.month, locale)) : undefined,
      lastMonth: last,
      straight,
    };
  }, [data, k, locale]);

  const d = data.documents;
  const r = data.review;
  const missing = data.fields.reduce((n, f) => n + f.missing, 0);
  const qualitySummary = [
    tx.quality.straight(Math.round(kpis.straight * 100)),
    data.ocr.avg_confidence != null ? tx.quality.ocr(Math.round(data.ocr.avg_confidence)) : null,
    tx.quality.corrected(r.corrected_fields),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <dl className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          icon={Wallet}
          label={k.billed}
          value={data.invoices.total_sum}
          decimals={2}
          prefix="$"
          delta={kpis.monthDelta}
          deltaLabel={kpis.monthLabel}
          goodWhen="neutral"
          note={
            data.invoices.with_total < data.invoices.count
              ? k.overInvoices(data.invoices.with_total, data.invoices.count)
              : kpis.lastMonth
                ? k.lastMonth(longMonth(kpis.lastMonth.month, locale))
                : undefined
          }
          spark={kpis.spark}
          index={0}
        />
        <KpiCard
          icon={FileStack}
          label={k.documents}
          value={d.total}
          delta={d.uploaded_prev_30d ? change(d.uploaded_last_30d, d.uploaded_prev_30d) : null}
          deltaLabel={
            d.uploaded_prev_30d
              ? k.vs30
              : d.uploaded_last_30d
                ? k.plus30(d.uploaded_last_30d)
                : k.nothing30
          }
          note={k.documentsNote(d.pages, data.invoices.count)}
          index={1}
        />
        <KpiCard
          icon={Zap}
          label={k.straight}
          value={Math.round(kpis.straight * 100)}
          suffix="%"
          tone={kpis.straight >= 0.75 ? "ok" : undefined}
          note={k.straightNote(r.straight_through_documents, r.documents_with_fields)}
          index={2}
        />
        <KpiCard
          icon={ScanSearch}
          label={k.pending}
          value={r.pending_fields}
          tone={r.pending_fields > 0 ? "flag" : "ok"}
          note={
            r.pending_fields > 0
              ? k.pendingNote(r.documents_pending)
              : k.allVerified
          }
          index={3}
        />
      </dl>

      {r.pending_fields > 0 && (
        <Link
          href="/"
          className="group mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-atencion-tinta hover:underline"
        >
          {k.toQueue}
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      )}

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <MonthlyChart data={data.monthly} currency={currency} index={0} className="lg:col-span-2" />
        <StatusDonut data={d.by_status} index={1} />
      </div>

      <div className="mt-4 grid gap-4">
        <CategoryChart data={data.categories} currency={currency} index={0} />
        <SpendCalendar days={data.daily} end={data.daily_end} currency={currency} index={1} />
        <VendorTreemap tiles={data.vendor_map} rest={data.vendor_rest} currency={currency} index={2} />
      </div>

      {/* Lo tecnico va plegado: a quien mira su gasto no le hace falta, y a
          quien evalua el sistema le basta un clic. */}
      <Fold
        id="calidad"
        icon={Gauge}
        className="mt-10"
        title={tx.quality.title}
        summary={qualitySummary}
      >
        <p className="px-1 pb-3 text-sm text-muted-foreground">{tx.quality.lead}</p>
        <div className="grid gap-4 lg:grid-cols-2">
          <FieldReviewChart fields={data.fields} index={0} />
          <div className="grid gap-4">
            <ConfidenceChart
              buckets={r.confidence_histogram}
              threshold={r.threshold}
              missing={missing}
              index={1}
            />
            <OcrQualityChart ocr={data.ocr} documents={d} index={2} />
          </div>
        </div>
      </Fold>

      {showCost && data.cost && (
        <Fold
          id="costo"
          icon={CircleDollarSign}
          title={tx.costFold.title}
          summary={tx.costFold.summary(usd(data.cost.total_cost_usd, 2), usd(data.cost.cost_per_document_usd, 4))}
        >
          <CostPanel cost={data.cost} index={0} />
        </Fold>
      )}
    </>
  );
}

function usd(value: number, decimals: number): string {
  return `US$${value.toFixed(decimals)}`;
}

function PanelSkeleton({ showCost }: { showCost: boolean }) {
  const { t } = useI18n();
  return (
    <div aria-busy="true" aria-label={t.dashboard.loadingAria}>
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-2xl lg:col-span-2" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
      <Skeleton className="mt-12 h-72 rounded-2xl" />
      <div className="mt-12 grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-[28rem] rounded-2xl" />
        <div className="grid gap-4">
          <Skeleton className="h-52 rounded-2xl" />
          <Skeleton className="h-52 rounded-2xl" />
        </div>
      </div>
      {showCost && <Skeleton className="mt-12 h-64 rounded-2xl" />}
    </div>
  );
}

function EmptyPanel({ canUpload, isDemo }: { canUpload: boolean; isDemo: boolean }) {
  const e = useI18n().t.dashboard.empty;
  return (
    <div className="mt-8 flex flex-col items-center gap-3 rounded-2xl border bg-card/70 px-6 py-16 text-center backdrop-blur">
      <span className="flotar grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
        <FileUp className="size-5" aria-hidden />
      </span>
      <p className="font-medium">{e.title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        {canUpload
          ? e.upload
          : isDemo
            ? e.demo
            : e.none}
      </p>
      {canUpload && (
        <Button asChild className="destello mt-2">
          <Link href="/">
            <FileUp className="size-4" aria-hidden />
            {e.cta}
          </Link>
        </Button>
      )}
    </div>
  );
}
