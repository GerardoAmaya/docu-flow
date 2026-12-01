/**
 * Captura real de la app dentro de un marco de ventana.
 *
 * Hay una version clara y una oscura de cada captura; las dos estan en el
 * DOM y la clase `dark` del html decide cual se ve. Con `loading="lazy"` el
 * navegador no descarga la que esta oculta (display: none), asi que cada
 * visitante baja solo la de su tema.
 */
import Image from "next/image";

import { cn } from "@/lib/utils";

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
          src={`/landing/${name}.webp`}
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
  const common = { width, height, alt, sizes };
  return (
    <div className={className}>
      <Image src={`/landing/${name}-light.webp`} {...common} className="h-auto w-full dark:hidden" />
      <Image src={`/landing/${name}-dark.webp`} {...common} className="hidden h-auto w-full dark:block" />
    </div>
  );
}
