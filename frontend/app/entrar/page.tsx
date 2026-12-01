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
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { GoogleMark } from "@/components/brand/GoogleMark";
import { Wordmark } from "@/components/brand/Logo";
import { EnterCascade, GlowCard, PopIn } from "@/components/login/Motion";
import { ScanShowcase } from "@/components/login/ScanShowcase";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ApiError, authApi } from "@/lib/api";
import { useSession } from "@/lib/session";

const ERRORS: Record<string, string> = {
  sin_acceso: "Esa cuenta de Google no está autorizada. Pide acceso al administrador.",
  sin_verificar: "Google no confirmó el correo de esa cuenta.",
  cancelado: "Cancelaste la entrada con Google.",
  intercambio: "La entrada con Google expiró. Vuelve a intentarlo.",
  google: "Google no pudo verificar la cuenta. Vuelve a intentarlo.",
};

const STEPS = [
  { icon: FileSearch, text: "Lee PDFs, escaneos y fotos de facturas" },
  { icon: ShieldCheck, text: "Cada dato con su confianza; lo dudoso lo confirma una persona" },
  { icon: MessageSquareQuote, text: "Pregúntale a tus facturas, con cita a la página" },
];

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
  const { profile, loading, setProfile } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);

  const code = params.get("error");
  useEffect(() => {
    if (code) setError(ERRORS[code] ?? "No se pudo entrar. Vuelve a intentarlo.");
  }, [code]);

  // Con sesion ya abierta, esta pantalla sobra.
  useEffect(() => {
    if (!loading && profile) router.replace("/");
  }, [loading, profile, router]);

  async function enterDemo() {
    setEntering(true);
    setError(null);
    try {
      setProfile(await authApi.demo());
      router.push("/");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? "Mucha gente entrando al demo a la vez. Prueba en un minuto."
          : "No se pudo abrir el demo ahora. Vuelve a intentarlo en un momento.",
      );
      setEntering(false);
    }
  }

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
          <Wordmark />
        </PopIn>

        <div className="relative max-w-2xl">
          <EnterCascade delay={0.05}>
            <span className="inline-flex items-center gap-2 rounded-full border bg-card/60 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-resaltador opacity-75 motion-reduce:hidden" />
                <span className="relative inline-flex size-1.5 rounded-full bg-resaltador" />
              </span>
              OCR + IA con la confianza medida
            </span>
          </EnterCascade>
          <EnterCascade delay={0.15}>
            <h1 className="mt-5 text-4xl leading-[1.03] font-semibold tracking-[-0.035em] text-balance lg:text-[3.6rem]">
              Facturas escaneadas,{" "}
              <span className="texto-degradado">datos que puedes verificar.</span>
            </h1>
          </EnterCascade>
          <EnterCascade delay={0.3}>
            <p className="mt-5 max-w-lg text-pretty text-muted-foreground lg:text-lg">
              DocuFlow lee cada factura, extrae los campos y{" "}
              <span className="marcatextos text-foreground">marca los dudosos</span> para que una
              persona los confirme antes de que lleguen a la contabilidad.
            </p>
          </EnterCascade>

          <EnterCascade delay={0.45} className="mt-10 hidden max-w-xl md:block">
            <ScanShowcase />
          </EnterCascade>

          <ol aria-label="Qué hace" className="mt-8 space-y-3 md:hidden">
            {STEPS.map(({ icon: Icon, text }, i) => (
              <EnterCascade key={text} delay={0.45 + i * 0.1}>
                <li className="flex items-center gap-3 text-sm">
                  <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15">
                    <Icon className="size-4" />
                  </span>
                  {text}
                </li>
              </EnterCascade>
            ))}
          </ol>
        </div>

        <EnterCascade delay={0.9} className="relative">
          <p className="text-xs text-muted-foreground">
            Hecho por{" "}
            <a
              href="https://github.com/GerardoAmaya/docu-flow"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Gerardo Amaya
            </a>{" "}
            · FastAPI, pgvector, Claude y Next.js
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
        <div className="absolute top-4 left-6 lg:hidden">
          <Wordmark />
        </div>
        <div className="fixed top-3 right-3 z-10 lg:absolute lg:top-4 lg:right-4">
          <ThemeToggle />
        </div>

        <GlowCard delay={0.2} className="max-w-sm">
          <div className="space-y-7 p-7 sm:p-8">
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold tracking-tight">Entrar a DocuFlow</h2>
              <p className="text-sm text-pretty text-muted-foreground">
                La cola de revisión, las facturas extraídas y el chat con citas.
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
                  Continuar con Google
                </a>
              </Button>
              <p className="text-xs text-muted-foreground">
                Solo cuentas autorizadas. Tener cuenta de Google no da acceso.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-[11px] tracking-wider text-muted-foreground uppercase">
                o explóralo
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
                {entering ? "Abriendo el demo…" : "Probar la demo"}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
              <ul className="space-y-1 text-xs text-muted-foreground">
                <li>· Sin registro. Ves las 12 facturas de ejemplo y la revisión.</li>
                <li>· Las correcciones se simulan y no se guardan.</li>
                <li>· Unas cuantas preguntas al chat por día.</li>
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
