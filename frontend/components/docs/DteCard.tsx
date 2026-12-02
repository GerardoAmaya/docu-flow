"use client";

/**
 * Una factura electronica (DTE de Hacienda) leida de su JSON. No hay imagen
 * que mostrar: en su lugar va el documento tal como lo firmo Hacienda, con
 * sus identificadores, las partes, el detalle y los totales.
 */
import { BadgeCheck, FileJson2 } from "lucide-react";

import type { DteParty, DteView } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function money(value: number | null | undefined, currency: string | null, locale: string) {
  if (value == null) return "—";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currency || "USD",
  }).format(value);
}

function quantity(value: number | null, locale: string) {
  if (value == null) return "—";
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(value);
}

export function DteCard({ dte, highlight }: { dte: DteView; highlight?: string | null }) {
  const { t, locale } = useI18n();
  const d = t.dte;
  const currency = dte.moneda;
  const fecha = dte.fecha_emision
    ? new Date(`${dte.fecha_emision}T00:00:00`).toLocaleDateString(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;
  // El total a pagar o, en la nota de credito, el monto de la operacion.
  const grand =
    dte.totales.find((t) => t.path === "resumen.totalPagar") ??
    dte.totales.find((t) => t.path === "resumen.montoTotalOperacion");

  return (
    <article className="overflow-hidden rounded-2xl border bg-card shadow-[0_20px_50px_-40px_rgba(0,0,0,0.5)]">
      <header className="border-b bg-verificado/[0.06] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-verificado/12 px-2.5 py-1 text-xs font-medium text-verificado">
            <BadgeCheck className="size-3.5" aria-hidden />
            {d.badge}
          </span>
          {dte.ambiente && dte.ambiente !== "Producción" && (
            <span className="rounded-full bg-resaltador/35 px-2 py-0.5 text-xs font-medium text-atencion-tinta">
              {d.environment(d.environments[dte.ambiente] ?? dte.ambiente)}
            </span>
          )}
        </div>
        <h2 className="mt-3 flex items-center gap-2 text-lg font-semibold tracking-[-0.01em]">
          <FileJson2 className="size-5 shrink-0 text-verificado" aria-hidden />
          {d.types[dte.tipo_dte] ?? d.typeFallback(dte.tipo_label)}
          <span className="figure text-sm font-normal text-muted-foreground">DTE {dte.tipo_dte}</span>
        </h2>
        {fecha && (
          <p className="mt-0.5 text-sm text-muted-foreground">
            {d.issued(fecha)}
            {dte.hora_emision && d.at(dte.hora_emision.slice(0, 5))}
            {dte.condicion_operacion && ` · ${d.conditions[dte.condicion_operacion] ?? dte.condicion_operacion}`}
          </p>
        )}

        <dl className="mt-4 grid gap-x-4 gap-y-2.5 text-sm sm:grid-cols-2">
          <Ident
            label={d.controlNumber}
            value={dte.numero_control}
            active={highlight === "invoice_number"}
          />
          <Ident label={d.generationCode} value={dte.codigo_generacion} />
          {dte.sello_recibido && (
            <Ident label={d.receptionSeal} value={dte.sello_recibido} className="sm:col-span-2" />
          )}
        </dl>
      </header>

      <div className="grid gap-px bg-border sm:grid-cols-2">
        <Party
          title={dte.tipo_dte === "14" ? d.buyerIssuer : d.issuer}
          party={dte.emisor}
          active={
            dte.tipo_dte === "14"
              ? highlight === "buyer_name" || highlight === "buyer_tax_id"
              : highlight === "vendor_name" || highlight === "vendor_tax_id"
          }
        />
        {dte.receptor ? (
          <Party
            title={dte.tipo_dte === "14" ? d.excludedSubject : d.receiver}
            party={dte.receptor}
            active={
              dte.tipo_dte === "14"
                ? highlight === "vendor_name" || highlight === "vendor_tax_id"
                : highlight === "buyer_name" || highlight === "buyer_tax_id"
            }
          />
        ) : (
          <div className="bg-card px-4 py-3.5 text-sm text-muted-foreground sm:px-5">
            <p className="text-xs font-medium tracking-wide uppercase">{d.receiver}</p>
            <p className="mt-1">{d.finalConsumer}</p>
          </div>
        )}
      </div>

      <div className="border-t">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <caption className="sr-only">{d.detail}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 text-left font-medium sm:pl-5">
                  {d.description}
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  {d.qty}
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  {d.price}
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium sm:pr-5">
                  {d.amount}
                </th>
              </tr>
            </thead>
            <tbody>
              {dte.items.map((item, i) => (
                <tr key={i} className="border-b border-dashed last:border-solid">
                  <td className="px-4 py-2 sm:pl-5">
                    {item.descripcion}
                    {item.descuento > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {d.discount} <span className="figure">{money(item.descuento, currency, locale)}</span>
                      </span>
                    )}
                  </td>
                  <td className="figure px-2 py-2 text-right">{quantity(item.cantidad, locale)}</td>
                  <td className="figure px-2 py-2 text-right">
                    {money(item.precio_unitario, currency, locale)}
                  </td>
                  <td className="figure px-4 py-2 text-right sm:pr-5">{money(item.monto, currency, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="ml-auto max-w-sm space-y-1 px-4 py-3 text-sm sm:px-5">
          {dte.totales
            .filter((row) => row !== grand)
            .map((row) => (
              <div
                key={row.path}
                className={cn(
                  "flex justify-between gap-4 rounded px-1",
                  ((highlight === "tax_amount" && /totalIva|tributos\[20\]/.test(row.path)) ||
                    (highlight === "subtotal" && row.path === "resumen.subTotal")) &&
                    "bg-verificado/10",
                )}
              >
                <dt className="text-muted-foreground">{d.totals[row.path] ?? row.label}</dt>
                <dd className="figure">{money(row.amount, currency, locale)}</dd>
              </div>
            ))}
          {grand && (
            <div
              className={cn(
                "mt-2 flex items-baseline justify-between gap-4 rounded border-t px-1 pt-2",
                highlight === "total" && "bg-verificado/10",
              )}
            >
              <dt className="font-medium">{d.totals[grand.path] ?? grand.label}</dt>
              <dd className="figure text-lg font-semibold">{money(grand.amount, currency, locale)}</dd>
            </div>
          )}
          {dte.total_letras && (
            <p className="pt-1 text-right text-xs text-muted-foreground">{dte.total_letras}</p>
          )}
        </dl>
      </div>
    </article>
  );
}

function Ident({
  label,
  value,
  active,
  className,
}: {
  label: string;
  value: string | null;
  active?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded px-1 -mx-1", active && "bg-verificado/10", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="figure break-all text-[13px]">{value ?? "—"}</dd>
    </div>
  );
}

function Party({ title, party, active }: { title: string; party: DteParty; active?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={cn("bg-card px-4 py-3.5 text-sm sm:px-5", active && "bg-verificado/[0.07]")}>
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
      <p className="mt-1 font-medium">{party.nombre ?? "—"}</p>
      {party.nombre_comercial && party.nombre_comercial !== party.nombre && (
        <p className="text-muted-foreground">{party.nombre_comercial}</p>
      )}
      <p className="figure mt-1 text-xs text-muted-foreground">
        {[party.documento && `NIT/Doc. ${party.documento}`, party.nrc && `NRC ${party.nrc}`]
          .filter(Boolean)
          .join(" · ") || t.dte.noDocument}
      </p>
      {party.actividad && <p className="mt-0.5 text-xs text-muted-foreground">{party.actividad}</p>}
    </div>
  );
}
