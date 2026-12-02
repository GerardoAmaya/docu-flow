"use client";

/**
 * Bienvenida publica: que es DocuFlow, antes de pedir que entres.
 *
 * Corta a proposito. Arriba la promesa y la puerta al demo; despues el flujo
 * en cuatro pasos, capturas reales de la app (nada de maquetas), los numeros
 * medidos del README y quien lo hizo. El amarillo sigue reservado a lo que
 * pide una persona: aqui solo senala el paso de revision y el dato dudoso.
 *
 * Con sesion abierta la pagina se sigue viendo (alguien puede querer
 * compartirla), pero los botones de entrar se cambian por "Ir a mis facturas".
 */
import {
  ArrowRight,
  ArrowUpRight,
  ChartColumn,
  Eye,
  FileSpreadsheet,
  Highlighter,
  MessageSquareQuote,
  ScanText,
  Smartphone,
  Sparkles,
  Upload,
  UserCheck,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { toast } from "sonner";

import { GithubMark } from "@/components/brand/GithubMark";
import { GoogleMark } from "@/components/brand/GoogleMark";
import { Wordmark } from "@/components/brand/Logo";
import { EnterCascade } from "@/components/login/Motion";
import { ScanShowcase } from "@/components/login/ScanShowcase";
import { useDemoEntry } from "@/components/login/useDemoEntry";
import { Phone, Shot } from "@/components/landing/Shot";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const REPO_URL = "https://github.com/GerardoAmaya/docu-flow";

const NAV = [
  { href: "#como-funciona", label: "Cómo funciona" },
  { href: "#que-hace", label: "Qué hace" },
  { href: "#como-esta-hecho", label: "Cómo está hecho" },
];

const STEPS = [
  {
    icon: Upload,
    title: "Subes la factura",
    text: "PDF, escaneo o foto del celular. Se procesa en segundo plano: no esperas con la pantalla congelada.",
  },
  {
    icon: ScanText,
    title: "Se lee y se marca lo dudoso",
    text: "OCR y un modelo de lenguaje sacan proveedor, NIT, fechas, IVA y total. Cada dato lleva su confianza; lo que no pasa el umbral se resalta.",
    flag: true,
  },
  {
    icon: UserCheck,
    title: "Confirmas solo eso",
    text: "Revisas lo marcado con una lupa sobre la zona exacta de la imagen. Tu corrección se guarda aparte del valor original.",
  },
  {
    icon: Sparkles,
    title: "Lo usas",
    text: "Pregúntale al chat con citas a la página, mira el panel de gasto o bájalo todo a Excel.",
  },
];

// Numeros del README, medidos sobre 12 facturas sinteticas con etiquetas.
const NUMBERS = [
  {
    value: "1.7 %",
    label: "Fallos silenciosos",
    detail: "Errores dichos con confianza alta: 2 de 120 campos. Lo demás lo agarra la cola de revisión.",
  },
  {
    value: "93.3 %",
    label: "Exactitud cuando responde",
    detail: "Si no puede leer un dato, se abstiene y lo manda a revisión en vez de inventarlo.",
  },
  {
    value: "$0.0045",
    label: "Costo por factura",
    detail: "Medido llamada por llamada: unos $4.51 por cada mil documentos.",
  },
];

const STACK = [
  "Python · FastAPI",
  "Celery + Redis",
  "PostgreSQL + pgvector",
  "Tesseract + OpenCV",
  "Claude Haiku y Sonnet",
  "Embeddings de Voyage",
  "Next.js · TypeScript",
  "Tailwind · shadcn/ui",
  "Docker · GCP · Vercel",
];

export function Landing() {
  const { profile } = useSession();
  const demo = useDemoEntry();

  // Un aviso flotante y no un recuadro: el boton del demo aparece dos veces
  // en la pagina y el error tiene que verse desde cualquiera de los dos.
  useEffect(() => {
    if (demo.error) toast.error(demo.error);
  }, [demo.error]);

  return (
    <div className="relative overflow-x-clip">
      <TopBar signedIn={Boolean(profile)} />

      <main id="contenido">
        <Hero signedIn={Boolean(profile)} demo={demo} />
        <HowItWorks />
        <Features />
        <Credibility />
        <FinalCta signedIn={Boolean(profile)} demo={demo} />
      </main>

      <Footer />
    </div>
  );
}

type Demo = ReturnType<typeof useDemoEntry>;

/* --- Cabecera --- */

function TopBar({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/75 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-7xl 2xl:max-w-[90rem] items-center gap-4 px-4 sm:px-6">
        <Link
          href="/bienvenida"
          aria-label="DocuFlow, inicio"
          className="shrink-0 rounded-md"
          onClick={(e) => {
            // Ya estamos en la bienvenida: volver arriba en vez de navegar
            // (Next no hace nada si la ruta es la misma, y deja el #seccion).
            e.preventDefault();
            const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
            history.replaceState(null, "", "/bienvenida");
          }}
        >
          <Wordmark />
        </Link>
        <nav aria-label="Secciones" className="ml-4 hidden items-center gap-1 text-sm md:flex">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          {signedIn ? (
            <Button asChild size="sm" className="h-8 px-3">
              <Link href="/">Mis facturas</Link>
            </Button>
          ) : (
            <Button asChild size="sm" variant="outline" className="h-8 bg-background/60 px-3">
              <Link href="/entrar">Entrar</Link>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

/* --- Portada --- */

function Hero({ signedIn, demo }: { signedIn: boolean; demo: Demo }) {
  return (
    <section
      aria-labelledby="titulo"
      className="relative overflow-hidden border-b"
    >
      <div aria-hidden className="aurora">
        <div className="aurora-mancha aurora-cobalto" />
        <div className="aurora-mancha aurora-resaltador" />
        <div className="aurora-mancha aurora-mezcla" />
      </div>
      <div
        aria-hidden
        className="renglones pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_30%_35%,#000_10%,transparent_72%)]"
      />

      <div className="relative mx-auto grid max-w-7xl 2xl:max-w-[90rem] items-center gap-12 px-4 pt-12 pb-14 sm:px-6 lg:min-h-[calc(100svh-7rem)] lg:grid-cols-[0.95fr_1.15fr] lg:gap-12 lg:px-8 lg:py-10">
        <div>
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
            <h1
              id="titulo"
              className="mt-5 text-[2.6rem] leading-[1.03] font-semibold tracking-[-0.035em] text-balance sm:text-5xl lg:text-[3.6rem] xl:text-[4rem] 2xl:text-[4.6rem]"
            >
              Facturas escaneadas, <span className="texto-degradado">datos que puedes verificar.</span>
            </h1>
          </EnterCascade>
          <EnterCascade delay={0.28}>
            <p className="mt-5 max-w-xl text-pretty text-muted-foreground sm:text-lg">
              Sube un PDF, un escaneo o la foto de un recibo. DocuFlow lo lee, extrae los campos y{" "}
              <span className="marcatextos text-foreground">marca los dudosos</span> para que una persona los
              confirme antes de que lleguen a la contabilidad.
            </p>
          </EnterCascade>
          <EnterCascade delay={0.4}>
            <CtaButtons signedIn={signedIn} demo={demo} className="mt-8" />
          </EnterCascade>
        </div>

        <EnterCascade delay={0.5} className="hidden md:block">
          <ScanShowcase size="lg" />
          <p className="mt-4 text-center text-xs text-muted-foreground">
            Ejemplo animado · abajo, capturas de la app de verdad
          </p>
        </EnterCascade>
      </div>
    </section>
  );
}

function CtaButtons({
  signedIn,
  demo,
  className,
}: {
  signedIn: boolean;
  demo: Demo;
  className?: string;
}) {
  if (signedIn) {
    return (
      <div className={className}>
        <Button asChild className="group h-11 px-5 text-sm">
          <Link href="/">
            Ir a mis facturas
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <div className={className}>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button
          onClick={demo.enterDemo}
          disabled={demo.entering}
          className="destello group h-11 px-5 text-sm"
        >
          <Eye className="size-4" />
          {demo.entering ? "Abriendo el demo…" : "Probar la demo"}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
        </Button>
        <Button asChild variant="outline" className="h-11 bg-background/60 px-5 text-sm">
          <Link href="/entrar">
            <GoogleMark className="size-4" />
            Entrar con Google
          </Link>
        </Button>
      </div>
      <p className="mt-3 text-xs text-pretty text-muted-foreground">
        El demo es sin registro: facturas de ejemplo, la revisión y el panel. Las correcciones se simulan y no
        se guardan. Google es para cuentas invitadas.
      </p>
    </div>
  );
}

/* --- Como funciona --- */

function HowItWorks() {
  return (
    <section id="como-funciona" aria-labelledby="como-funciona-titulo" className="scroll-mt-16 border-b">
      <div className="mx-auto max-w-7xl 2xl:max-w-[90rem] px-4 py-20 sm:px-6 lg:py-24">
        <SectionHead
          eyebrow="Cómo funciona"
          id="como-funciona-titulo"
          title="De la foto al dato confirmado, en cuatro pasos."
        />
        <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ icon: Icon, title, text, flag }, i) => (
            <Reveal key={title} delay={i * 0.08} as="li">
              <div
                className={cn(
                  "relative h-full overflow-hidden rounded-2xl border bg-card/80 p-5",
                  flag && "border-atencion-tinta/25 bg-atencion-lavado",
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "grid size-9 place-items-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15",
                      flag && "bg-resaltador/30 text-atencion-tinta ring-atencion-tinta/20",
                    )}
                  >
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="figure text-xs text-muted-foreground">0{i + 1}</span>
                </div>
                <h3 className="mt-5 font-semibold tracking-tight">{title}</h3>
                <p className="mt-2 text-sm text-pretty text-muted-foreground">{text}</p>
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* --- Que hace, con capturas reales --- */

function Features() {
  return (
    <section id="que-hace" aria-labelledby="que-hace-titulo" className="scroll-mt-16 border-b">
      <div className="mx-auto max-w-7xl 2xl:max-w-[90rem] px-4 py-20 sm:px-6 lg:py-24">
        <SectionHead
          eyebrow="Qué hace"
          id="que-hace-titulo"
          title="La app, tal como se ve."
          lead="Capturas de la app real, con un año de facturas de ejemplo."
        />

        <div className="mt-14 space-y-24 lg:mt-16">
          <FeatureRow
            wide
            icon={Highlighter}
            flag
            eyebrow="Revisión"
            title="Lo dudoso, resaltado en amarillo."
            text="El NIT de esta foto salió con 45 % de confianza: por debajo del umbral, así que no pasa solo. La lupa muestra de dónde salió el dato y tú lo confirmas o lo corriges."
            points={[
              "Confianza por campo, cruzando lo que dice el modelo, el texto del OCR y las sumas de la factura",
              "Lupa sobre la zona exacta de la página",
              "Una cola de revisión con lo peor primero",
            ]}
          >
            <Shot
              name="revision"
              width={1600}
              height={885}
              mobile={{ width: 780, height: 1432 }}
              label="docuflow · revisión de photo_02.jpg"
              alt="Pantalla de revisión de una factura fotografiada: a la izquierda la imagen con una lupa sobre el NIT del proveedor, a la derecha los campos extraídos con su confianza; el NIT aparece resaltado en amarillo con 45 % y un botón Confirmar."
              sizes="(min-width: 1200px) 1104px, 100vw"
            />
          </FeatureRow>

          <FeatureRow
            reverse
            icon={ChartColumn}
            eyebrow="Panel"
            title="El gasto, de un vistazo."
            text="Total facturado, cuánto pasa sin tocar y cuánto espera revisión; el gasto por mes, por categoría y por proveedor. Las variantes de un mismo nombre se unifican antes de sumar."
            points={[
              "Cada factura se clasifica en una categoría de gasto en la misma llamada que la lee",
              "“Ferretería El Constructor” y “Ferreteria El Constructor, S.A. de C.V.” cuentan como uno",
            ]}
          >
            <Shot
              name="panel"
              width={1600}
              height={977}
              mobile={{ width: 780, height: 1172 }}
              label="docuflow · panel"
              alt="Panel con los indicadores de las facturas de ejemplo: total facturado, documentos, porcentaje que pasa sin revisión y campos por revisar resaltados en amarillo; debajo, lo facturado por mes y el estado de los documentos."
              sizes="(min-width: 1024px) 720px, 100vw"
            />
          </FeatureRow>

          <div className="hidden gap-5 md:grid md:grid-cols-2">
            <Reveal>
              <Shot
                name="categorias"
                width={1400}
                height={556}
                label="docuflow · gasto por categoría"
                alt="Gráfico de gasto por categoría: ferretería y mantenimiento lleva el 31 %, seguida de tecnología, restaurantes y alimentos."
                sizes="(min-width: 768px) 560px, 100vw"
              />
            </Reveal>
            <Reveal delay={0.08}>
              <Shot
                name="proveedores"
                width={1400}
                height={642}
                label="docuflow · mapa de proveedores"
                alt="Mapa de proveedores en rectángulos proporcionales al gasto: los tres primeros suman el 47 % del total."
                sizes="(min-width: 768px) 560px, 100vw"
              />
            </Reveal>
          </div>

          <PhoneRow />

          <FeatureRow
            icon={MessageSquareQuote}
            eyebrow="Preguntas"
            title="Pregúntale a tus facturas."
            text="Dos formas, según la pregunta. Para buscar, el chat responde con citas a la página exacta. Para cifras, el Analista IA del panel elige entre consultas SQL fijas: los números salen de Postgres, no del modelo."
          >
            <Questions />
          </FeatureRow>

          <FeatureRow
            reverse
            icon={FileSpreadsheet}
            eyebrow="Excel"
            title="Un Excel listo para el contador."
            text="Resumen con indicadores y gráficos nativos, las facturas en una tabla con filtros, totales por mes y por proveedor, y el detalle de cada línea. Los resúmenes son fórmulas: si corriges un total, los gráficos se actualizan."
          >
            <Shot
              single
              name="excel"
              width={1180}
              height={715}
              label="Reporte de facturas.xlsx · Resumen"
              alt="Hoja de resumen del Excel exportado: gasto total, IVA pagado, promedio por factura, facturas por revisar y un gráfico de barras del gasto por mes con el mes más alto en amarillo."
              sizes="(min-width: 1024px) 720px, 100vw"
            />
          </FeatureRow>
        </div>
      </div>
    </section>
  );
}

/** La misma app en el telefono: tres pantallas en abanico (en movil, deslizables). */
function PhoneRow() {
  const phones = [
    {
      name: "telefono-calendario",
      alt: "El calendario de gasto en el teléfono: noviembre con el monto de cada día y el jueves 5 resaltado como el día de más gasto.",
      side: "md:-mr-8 md:translate-y-10 md:-rotate-6 md:scale-[0.9]",
    },
    {
      name: "telefono-revision",
      alt: "La revisión de una factura fotografiada en el teléfono: la lupa sobre el NIT del proveedor, leído con 45 % de confianza.",
      // En el movil va primero: es la pantalla que mas dice.
      side: "z-10 order-first md:order-none",
    },
    {
      name: "telefono-categorias",
      alt: "El gasto por categoría en el teléfono: una dona con el total y la lista de categorías, ferretería y mantenimiento primero con el 31 %.",
      side: "md:-ml-8 md:translate-y-10 md:rotate-6 md:scale-[0.9]",
    },
  ];
  return (
    <div>
      <Reveal className="mx-auto max-w-2xl text-center">
        <Eyebrow icon={Smartphone}>En el teléfono</Eyebrow>
        <h3 className="mt-3 text-2xl font-semibold tracking-tight text-balance lg:text-[1.75rem]">
          La misma app, en el bolsillo.
        </h3>
        <p className="mt-3 text-pretty text-muted-foreground">
          Toma la foto del recibo, confirma el dato dudoso con la lupa y mira en qué se fue el dinero del mes. Desde
          el navegador del celular, sin instalar nada.
        </p>
      </Reveal>
      <Reveal delay={0.1}>
        <div className="-mx-4 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-[14vw] pt-2 pb-6 [scrollbar-width:none] md:mx-0 md:mt-12 md:justify-center md:gap-0 md:overflow-visible md:px-0 md:pb-12">
          {phones.map((p) => (
            <Phone
              key={p.name}
              name={p.name}
              alt={p.alt}
              className={cn("w-[72vw] max-w-[300px] shrink-0 snap-center md:w-[250px] lg:w-[290px]", p.side)}
            />
          ))}
        </div>
      </Reveal>
    </div>
  );
}

function FeatureRow({
  icon: Icon,
  eyebrow,
  title,
  text,
  points,
  reverse,
  flag,
  wide,
  children,
}: {
  icon: typeof Highlighter;
  eyebrow: string;
  title: string;
  text: string;
  points?: string[];
  reverse?: boolean;
  flag?: boolean;
  /** Texto arriba y la captura a todo lo ancho: para la que mas importa. */
  wide?: boolean;
  children: ReactNode;
}) {
  if (wide) {
    return (
      <div>
        <Reveal className="grid gap-6 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-6">
            <Eyebrow icon={Icon} flag={flag}>
              {eyebrow}
            </Eyebrow>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight text-balance lg:text-[1.75rem]">{title}</h3>
            <p className="mt-3 text-pretty text-muted-foreground">{text}</p>
          </div>
          {points && <Points points={points} flag={flag} className="lg:col-span-5 lg:col-start-8 lg:self-end" />}
        </Reveal>
        <Reveal delay={0.1} className="mt-8 lg:mt-10">
          {children}
        </Reveal>
      </div>
    );
  }
  return (
    <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
      <Reveal className={cn("lg:col-span-4", reverse && "lg:order-2")}>
        <Eyebrow icon={Icon} flag={flag}>
          {eyebrow}
        </Eyebrow>
        <h3 className="mt-3 text-2xl font-semibold tracking-tight text-balance lg:text-[1.75rem]">{title}</h3>
        <p className="mt-3 text-pretty text-muted-foreground">{text}</p>
        {points && <Points points={points} flag={flag} className="mt-5" />}
      </Reveal>
      <Reveal delay={0.1} className={cn("lg:col-span-8", reverse && "lg:order-1")}>
        {children}
      </Reveal>
    </div>
  );
}

function Eyebrow({ icon: Icon, flag, children }: { icon: typeof Highlighter; flag?: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-xs font-medium tracking-wide text-primary uppercase",
        flag && "text-atencion-tinta",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  );
}

function Points({ points, flag, className }: { points: string[]; flag?: boolean; className?: string }) {
  return (
    <ul className={cn("space-y-2.5 text-sm", className)}>
      {points.map((p) => (
        <li key={p} className="flex gap-2.5">
          <span
            aria-hidden
            className={cn("mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-primary", flag && "bg-resaltador")}
          />
          <span className="text-pretty">{p}</span>
        </li>
      ))}
    </ul>
  );
}

/** Las dos puertas de las preguntas, con preguntas de ejemplo del README. */
function Questions() {
  const cards = [
    {
      name: "Chat de facturas",
      question: "¿Qué le compré a Cuscatlán?",
      how: "Búsqueda híbrida (vectores + texto) y una respuesta con cada cita verificada contra el original.",
      tag: "Cita la página",
    },
    {
      name: "Analista IA",
      question: "¿Cuál fue el mes más alto?",
      how: "El modelo escoge una consulta SQL escrita a mano y redacta con lo que devuelve. No ve la base entera.",
      tag: "Cifras exactas",
    },
  ];
  return (
    <div className="relative grid gap-4 sm:grid-cols-2">
      {cards.map((c) => (
        <div key={c.name} className="relative flex flex-col rounded-2xl border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold">
              {c.name === "Analista IA" ? (
                <>
                  Analista <span className="texto-degradado">IA</span>
                </>
              ) : (
                c.name
              )}
            </span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              {c.tag}
            </span>
          </div>
          <p className="mt-6 self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
            {c.question}
          </p>
          <p className="mt-6 text-sm text-pretty text-muted-foreground">{c.how}</p>
        </div>
      ))}
      <p className="relative text-sm text-pretty text-muted-foreground sm:col-span-2">
        Por qué dos: medido sobre las facturas de ejemplo, el chat sumó{" "}
        <span className="figure text-foreground">$1,298.96</span> de IVA con las 7 facturas que alcanzó a ver; el
        total real es <span className="figure text-foreground">$1,881.06</span>, y es lo que contesta el analista.
      </p>
    </div>
  );
}

/* --- Como esta hecho --- */

function Credibility() {
  return (
    <section id="como-esta-hecho" aria-labelledby="hecho-titulo" className="scroll-mt-16 border-b">
      <div className="mx-auto max-w-7xl 2xl:max-w-[90rem] px-4 py-20 sm:px-6 lg:py-24">
        <SectionHead
          eyebrow="Cómo está hecho"
          id="hecho-titulo"
          title="Hecho para equivocarse a la vista, no en silencio."
          lead="El modelo se equivoca y el OCR también. Por eso cada dato lleva su confianza medida, y lo dudoso espera a una persona."
        />

        <dl className="mt-12 grid gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-3">
          {NUMBERS.map((n, i) => (
            <Reveal key={n.label} delay={i * 0.08} className="bg-card p-6">
              <dt className="text-sm text-muted-foreground">{n.label}</dt>
              <dd className="mt-2">
                <span className="figure text-4xl font-semibold tracking-tight">{n.value}</span>
                <p className="mt-3 text-sm text-pretty text-muted-foreground">{n.detail}</p>
              </dd>
            </Reveal>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          Medido sobre 12 facturas sintéticas con etiquetas de referencia: 120 campos comparados.
        </p>

        <Reveal className="mt-12">
          <h3 className="text-sm font-medium">Con qué está hecho</h3>
          <ul className="mt-4 flex flex-wrap gap-2">
            {STACK.map((s) => (
              <li key={s} className="rounded-full border bg-card/70 px-3 py-1 text-sm text-muted-foreground">
                {s}
              </li>
            ))}
          </ul>
          <a
            href={`${REPO_URL}#decisiones-técnicas`}
            target="_blank"
            rel="noreferrer"
            className="mt-6 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Lee las decisiones técnicas en el README
            <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        </Reveal>
      </div>
    </section>
  );
}

/* --- Cierre --- */

function FinalCta({ signedIn, demo }: { signedIn: boolean; demo: Demo }) {
  return (
    <section aria-labelledby="cierre-titulo" className="relative overflow-hidden">
      <div
        aria-hidden
        className="renglones pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,#000_5%,transparent_65%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--halo)] blur-3xl"
      />
      <Reveal className="relative mx-auto max-w-2xl px-4 py-24 text-center sm:px-6">
        <h2 id="cierre-titulo" className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          Míralo funcionando.
        </h2>
        <p className="mx-auto mt-4 max-w-md text-pretty text-muted-foreground">
          Entra con un clic. Empieza por una factura{" "}
          <span className="marcatextos text-foreground">por revisar</span> y mira qué hace con lo que no pudo leer.
        </p>
        <div className="mt-8 flex justify-center">
          <CtaButtons signedIn={signedIn} demo={demo} className="flex flex-col items-center [&>p]:max-w-md" />
        </div>
      </Reveal>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-7xl 2xl:max-w-[90rem] flex-col gap-4 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-3">
          <Wordmark />
          <span className="text-muted-foreground">· proyecto de portafolio</span>
        </div>
        <p className="text-muted-foreground">
          Hecho por <span className="font-medium text-foreground">Gerardo Amaya</span>
        </p>
        <a
          href={REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-md font-medium text-foreground underline-offset-4 hover:underline"
        >
          <GithubMark className="size-4" />
          Código en GitHub
          <span className="sr-only">(se abre en otra pestaña)</span>
        </a>
      </div>
    </footer>
  );
}

/* --- Piezas --- */

function SectionHead({
  eyebrow,
  id,
  title,
  lead,
}: {
  eyebrow: string;
  id: string;
  title: string;
  lead?: string;
}) {
  return (
    <Reveal className="max-w-2xl">
      <p className="figure text-xs tracking-wide text-primary uppercase">{eyebrow}</p>
      <h2 id={id} className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        {title}
      </h2>
      {lead && <p className="mt-4 text-pretty text-muted-foreground sm:text-lg">{lead}</p>}
    </Reveal>
  );
}

/**
 * Aparece al entrar en pantalla, una sola vez. Con movimiento reducido,
 * duracion cero (y MotionConfig ya quita el desplazamiento).
 */
function Reveal({
  children,
  className,
  delay = 0,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "li";
}) {
  const still = useReducedMotion();
  const Tag = as === "li" ? motion.li : motion.div;
  return (
    <Tag
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={still ? { duration: 0 } : { duration: 0.55, ease: [0.22, 1, 0.36, 1], delay }}
      className={className}
    >
      {children}
    </Tag>
  );
}
