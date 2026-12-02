"use client";

/**
 * Entrar a DocuFlow.
 *
 * Dos mitades. La izquierda cuenta que hace el producto con la animacion del
 * escaneo; la derecha es para entrar. Es la unica pantalla donde lo vistoso
 * manda: dentro, la revision de facturas pide calma.
 *
 * Dos puertas, y la diferencia se dice: Google para cuentas autorizadas, un
 * clic para quien viene a mirar. Esconder que el demo es limitado haria que
 * alguien se topara con un boton bloqueado sin saber por que.
 */
import { ArrowRight, Eye, FileSearch, MessageSquareQuote, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { GoogleMark } from "@/components/brand/GoogleMark";
import { Wordmark } from "@/components/brand/Logo";
import { EnterCascade, GlowCard, PopIn } from "@/components/login/Motion";
import { ScanShowcase } from "@/components/login/ScanShowcase";
import { useDemoEntry } from "@/components/login/useDemoEntry";
import { LangToggle } from "@/components/LangToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { authApi } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";

const STEP_ICONS = [FileSearch, ShieldCheck, MessageSquareQuote];

export default function EntrarPage() {
  return (
    <Suspense>
      <Entrar />
    </Suspense>
  );
}

function Entrar() {
  const router = useRouter();
  const params = useSearchParams();
  const { profile, loading } = useSession();
  const { enterDemo, entering, error, setError } = useDemoEntry();
  const { t } = useI18n();

  const code = params.get("error");
  useEffect(() => {
    if (code) setError(t.entrar.errors[code] ?? t.entrar.errorFallback);
  }, [code, setError, t]);

  // Con sesion ya abierta, esta pantalla sobra.
  useEffect(() => {
    if (!loading && profile) router.replace("/");
  }, [loading, profile, router]);

  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.2fr_1fr]">
      {/* --- La historia --- */}
      <section className="relative flex flex-col justify-between gap-12 overflow-hidden border-b px-6 py-8 lg:border-r lg:border-b-0 lg:px-14 lg:py-12">
        <div aria-hidden className="aurora">
          <div className="aurora-mancha aurora-cobalto" />
          <div className="aurora-mancha aurora-resaltador" />
          <div className="aurora-mancha aurora-mezcla" />
        </div>
        <div
          aria-hidden
          className="renglones pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_30%_40%,#000_10%,transparent_70%)]"
        />

        <PopIn className="relative">
          <Link href="/bienvenida" aria-label={t.common.aboutAria} className="inline-flex rounded-md">
            <Wordmark />
          </Link>
        </PopIn>

        <div className="relative max-w-2xl">
          <EnterCascade delay={0.05}>
            <span className="inline-flex items-center gap-2 rounded-full border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-resaltador opacity-75 motion-reduce:hidden" />
                <span className="relative inline-flex size-1.5 rounded-full bg-resaltador" />
              </span>
              {t.pitch.badge}
            </span>
          </EnterCascade>
          <EnterCascade delay={0.15}>
            <h1 className="mt-5 text-4xl leading-[1.03] font-semibold tracking-[-0.035em] text-balance lg:text-[3.6rem]">
              {t.pitch.title} <span className="texto-degradado">{t.pitch.titleAccent}</span>
            </h1>
          </EnterCascade>
          <EnterCascade delay={0.3}>
            <p className="mt-5 max-w-lg text-pretty text-muted-foreground lg:text-lg">
              {t.entrar.lead.before}
              <span className="marcatextos text-foreground">{t.entrar.lead.mark}</span>
              {t.entrar.lead.after}
            </p>
          </EnterCascade>

          <EnterCascade delay={0.45} className="mt-10 hidden max-w-xl md:block">
            <ScanShowcase />
          </EnterCascade>

          <ol aria-label={t.entrar.stepsAria} className="mt-8 space-y-3 md:hidden">
            {t.entrar.steps.map((text, i) => {
              const Icon = STEP_ICONS[i];
              return (
                <EnterCascade key={i} delay={0.45 + i * 0.1}>
                  <li className="flex items-center gap-3 text-sm">
                    <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15">
                      <Icon className="size-4" />
                    </span>
                    {text}
                  </li>
                </EnterCascade>
              );
            })}
          </ol>
        </div>

        <EnterCascade delay={0.9} className="relative">
          <p className="text-xs text-muted-foreground">
            {t.entrar.madeBy}{" "}
            <a
              href="https://github.com/GerardoAmaya/docu-flow"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Gerardo Amaya
            </a>{" "}
            {t.entrar.stackLine}
          </p>
        </EnterCascade>
      </section>

      {/* --- Entrar --- */}
      {/* En el telefono va primero: quien abre el enlace viene a entrar, y la
          historia queda justo debajo para quien quiera leerla. */}
      <section className="relative order-first flex items-center justify-center overflow-hidden px-6 pt-16 pb-10 lg:order-none lg:px-12 lg:py-14">
        <div
          aria-hidden
          className="trama-puntos pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,#000_15%,transparent_70%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-1/2 size-[30rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--halo)] blur-3xl"
        />
        <Link
          href="/bienvenida"
          aria-label={t.common.aboutAria}
          className="absolute top-4 left-6 rounded-md lg:hidden"
        >
          <Wordmark />
        </Link>
        <div className="fixed top-3 right-3 z-10 flex items-center gap-1.5 lg:absolute lg:top-4 lg:right-4">
          <LangToggle />
          <ThemeToggle />
        </div>

        <GlowCard delay={0.2} className="max-w-sm">
          <div className="space-y-7 p-7 sm:p-8">
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold tracking-tight">{t.entrar.cardTitle}</h2>
              <p className="text-sm text-pretty text-muted-foreground">
                {t.entrar.cardLead}
              </p>
            </div>

            <div className="space-y-2">
              <Button
                asChild
                variant="outline"
                className="h-11 w-full bg-background/60 text-sm active:scale-[0.98]"
              >
                <a href={authApi.googleStartUrl}>
                  <GoogleMark className="size-4" />
                  {t.entrar.google}
                </a>
              </Button>
              <p className="text-xs text-muted-foreground">
                {t.entrar.googleNote}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-[11px] tracking-wider text-muted-foreground uppercase">
                {t.entrar.or}
              </span>
              <Separator className="flex-1" />
            </div>

            <div className="space-y-3">
              <Button
                onClick={enterDemo}
                disabled={entering}
                className="destello group h-11 w-full text-sm active:scale-[0.98]"
              >
                <Eye className="size-4" />
                {entering ? t.demo.opening : t.demo.open}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {t.entrar.demoPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
        </GlowCard>
      </section>
    </main>
  );
}
