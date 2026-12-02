/**
 * Captura real de la app dentro de un marco de ventana.
 *
 * Hay una version clara y una oscura de cada captura; las dos estan en el
 * DOM y la clase `dark` del html decide cual se ve. Con `loading="lazy"` el
 * navegador no descarga la que esta oculta (display: none), asi que cada
 * visitante baja solo la de su tema.
 *
 * Las capturas en ingles viven en /public/landing/en con los mismos nombres.
 */
"use client";

import Image from "next/image";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Carpeta de las capturas en el idioma de la pagina. */
function useShotDir() {
  const { lang } = useI18n();
  return lang === "en" ? "/landing/en" : "/landing";
}

interface ShotProps {
  /** Nombre base en /public/landing: `${name}-light.webp` y `${name}-dark.webp`. */
  name: string;
  width: number;
  height: number;
  alt: string;
  sizes: string;
  /** Texto de la barra de la ventana, como si fuera la ruta. */
  label: string;
  /** Una sola captura para los dos temas (la del Excel, que es papel). */
  single?: boolean;
  /**
   * Captura hecha en el telefono, para pantallas chicas: la de escritorio
   * reducida a 360 px no se lee. Mismo nombre base con `-movil`.
   */
  mobile?: { width: number; height: number };
  className?: string;
}

export function Shot({ name, width, height, alt, sizes, label, single, mobile, className }: ShotProps) {
  const dir = useShotDir();
  return (
    <figure
      className={cn(
        "overflow-hidden rounded-2xl border bg-card shadow-[0_40px_90px_-50px_color-mix(in_oklab,var(--primary)_55%,transparent)] ring-1 ring-foreground/[0.03]",
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b bg-muted/60 px-3.5 py-2">
        <span aria-hidden className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
          <span className="size-2.5 rounded-full bg-foreground/15" />
        </span>
        <span className="figure truncate text-[11px] text-muted-foreground">{label}</span>
      </div>
      {mobile ? (
        <>
          <Themed
            name={`${name}-movil`}
            width={mobile.width}
            height={mobile.height}
            alt={alt}
            sizes="100vw"
            className="md:hidden"
          />
          <Themed name={name} width={width} height={height} alt={alt} sizes={sizes} className="hidden md:block" />
        </>
      ) : single ? (
        <Image
          src={`${dir}/${name}.webp`}
          width={width}
          height={height}
          alt={alt}
          sizes={sizes}
          className="h-auto w-full dark:brightness-[0.92]"
        />
      ) : (
        <Themed name={name} width={width} height={height} alt={alt} sizes={sizes} />
      )}
    </figure>
  );
}

/** Clara u oscura segun la clase `dark`; la oculta no se descarga. */
function Themed({
  name,
  width,
  height,
  alt,
  sizes,
  className,
}: {
  name: string;
  width: number;
  height: number;
  alt: string;
  sizes: string;
  className?: string;
}) {
  const dir = useShotDir();
  const common = { width, height, alt, sizes };
  return (
    <div className={className}>
      <Image src={`${dir}/${name}-light.webp`} {...common} className="h-auto w-full dark:hidden" />
      <Image src={`${dir}/${name}-dark.webp`} {...common} className="hidden h-auto w-full dark:block" />
    </div>
  );
}

/**
 * Captura de telefono (390 x 844, a 2x) dentro de un marco de celular.
 * Mismo par claro/oscuro que `Shot`: `${name}-light.webp` y `${name}-dark.webp`.
 */
export function Phone({ name, alt, className }: { name: string; alt: string; className?: string }) {
  return (
    <figure className={cn("relative", className)}>
      {/* Botones laterales: solo forma, para que se lea como un telefono. */}
      <span aria-hidden className="absolute top-[18%] -left-[3px] h-[7%] w-[3px] rounded-l-sm bg-neutral-700" />
      <span aria-hidden className="absolute top-[28%] -left-[3px] h-[11%] w-[3px] rounded-l-sm bg-neutral-700" />
      <span aria-hidden className="absolute top-[24%] -right-[3px] h-[14%] w-[3px] rounded-r-sm bg-neutral-700" />
      <div className="rounded-[2.4rem] bg-neutral-900 p-[7px] shadow-[0_40px_80px_-40px_color-mix(in_oklab,var(--primary)_60%,transparent)] ring-1 ring-neutral-700 dark:ring-white/15">
        <div className="overflow-hidden rounded-[1.95rem] bg-background">
          <Themed name={name} width={780} height={1688} alt={alt} sizes="(min-width: 1024px) 290px, 72vw" />
        </div>
      </div>
    </figure>
  );
}
