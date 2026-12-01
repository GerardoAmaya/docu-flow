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

const SCOPE: Record<DashboardScope, { label: string; icon: typeof Users }> = {
  all: { label: "Todas las cuentas", icon: Users },
  own: { label: "Solo tus facturas", icon: ShieldCheck },
  showcase: { label: "Facturas de muestra", icon: Sparkle },
};

export function Dashboard() {
  const { profile, isDemo, can } = useSession();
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
  const scope = data ? SCOPE[data.scope] : null;

  return (
    <main className="pagina-entra relative isolate mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-6">
      <div
        aria-hidden
        className="renglones pointer-events-none absolute top-0 left-1/2 -z-10 h-72 w-screen -translate-x-1/2 [mask-image:linear-gradient(to_bottom,#000,transparent)]"
      />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {isDemo ? "Modo demo · solo exploración" : "Lo que se ha leído hasta hoy"}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Panel</h1>
          <p className="mt-2 max-w-xl text-pretty text-muted-foreground">
            Cuánto se factura, a quién, y qué tan confiable es cada dato antes de que una persona
            lo confirme.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {scope && (
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-card/70 px-2.5 py-1 text-xs text-muted-foreground">
              <scope.icon className="size-3.5" aria-hidden />
              {scope.label}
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
            Actualizar
          </Button>
        </div>
      </header>

      <Analyst />

      {error && (
        <div
          role="alert"
          className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/8 px-4 py-3 text-sm text-destructive"
        >
          <span>No se pudo cargar el panel. {error}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setRefreshing(true);
              load();
            }}
          >
            Reintentar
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
      monthLabel: prev ? `vs. ${shortMonth(prev.month)}` : undefined,
      lastMonth: last,
      straight,
    };
  }, [data]);

  const d = data.documents;
  const r = data.review;
  const missing = data.fields.reduce((n, f) => n + f.missing, 0);
  const qualitySummary = [
    `${Math.round(kpis.straight * 100)} % pasan sin revisión`,
    data.ocr.avg_confidence != null ? `OCR ${Math.round(data.ocr.avg_confidence)} % de confianza` : null,
    `${r.corrected_fields} ${r.corrected_fields === 1 ? "campo corregido" : "campos corregidos"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <dl className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          icon={Wallet}
          label="Total facturado"
          value={data.invoices.total_sum}
          decimals={2}
          prefix="$"
          delta={kpis.monthDelta}
          deltaLabel={kpis.monthLabel}
          goodWhen="neutral"
          note={
            data.invoices.with_total < data.invoices.count
              ? `Sobre ${data.invoices.with_total} de ${data.invoices.count} facturas con total`
              : kpis.lastMonth
                ? `Último mes: ${longMonth(kpis.lastMonth.month)}`
                : undefined
          }
          spark={kpis.spark}
          index={0}
        />
        <KpiCard
          icon={FileStack}
          label="Documentos"
          value={d.total}
          delta={d.uploaded_prev_30d ? change(d.uploaded_last_30d, d.uploaded_prev_30d) : null}
          deltaLabel={
            d.uploaded_prev_30d
              ? "vs. 30 días previos"
              : d.uploaded_last_30d
                ? `+${d.uploaded_last_30d} en 30 días`
                : "Nada nuevo en 30 días"
          }
          note={`${d.pages} ${d.pages === 1 ? "página" : "páginas"} · ${data.invoices.count} facturas extraídas`}
          index={1}
        />
        <KpiCard
          icon={Zap}
          label="Pasan sin revisión"
          value={Math.round(kpis.straight * 100)}
          suffix="%"
          tone={kpis.straight >= 0.75 ? "ok" : undefined}
          note={`${r.straight_through_documents} de ${r.documents_with_fields} facturas sin tocar ningún campo`}
          index={2}
        />
        <KpiCard
          icon={ScanSearch}
          label="Campos por revisar"
          value={r.pending_fields}
          tone={r.pending_fields > 0 ? "flag" : "ok"}
          note={
            r.pending_fields > 0
              ? `En ${r.documents_pending} ${r.documents_pending === 1 ? "factura" : "facturas"} · esperan confirmación`
              : "Todo verificado"
          }
          index={3}
        />
      </dl>

      {r.pending_fields > 0 && (
        <Link
          href="/"
          className="group mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-atencion-tinta hover:underline"
        >
          Ir a la cola de revisión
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
        title="Calidad de la lectura"
        summary={qualitySummary}
      >
        <p className="px-1 pb-3 text-sm text-muted-foreground">
          Dónde acierta el modelo, dónde duda y dónde se equivoca.
        </p>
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
          title="Costo de la IA"
          summary={`${usd(data.cost.total_cost_usd, 2)} en total · ${usd(data.cost.cost_per_document_usd, 4)} por factura · solo lo ven admins`}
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
  return (
    <div aria-busy="true" aria-label="Cargando el panel">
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
  return (
    <div className="mt-8 flex flex-col items-center gap-3 rounded-2xl border bg-card/70 px-6 py-16 text-center backdrop-blur">
      <span className="flotar grid size-12 place-items-center rounded-2xl bg-primary/10 text-primary">
        <FileUp className="size-5" aria-hidden />
      </span>
      <p className="font-medium">Todavía no hay nada que medir</p>
      <p className="max-w-sm text-sm text-muted-foreground">
        {canUpload
          ? "Sube tu primera factura y aquí verás cuánto se factura, a quién y qué tan bien se leyó."
          : isDemo
            ? "La vitrina del demo todavía no tiene facturas de muestra."
            : "Cuando haya facturas en tu cuenta, sus cifras aparecerán aquí."}
      </p>
      {canUpload && (
        <Button asChild className="destello mt-2">
          <Link href="/">
            <FileUp className="size-4" aria-hidden />
            Subir una factura
          </Link>
        </Button>
      )}
    </div>
  );
}
