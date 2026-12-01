/**
 * La marca: una hoja con la esquina doblada, tres renglones y el haz de
 * escaneo que la cruza. El renglon del medio va en resaltador: es el dato que
 * el sistema senala. Dibujada para leerse a 16 px.
 */
import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden
      focusable="false"
      className={cn("size-8", className)}
    >
      <rect x="0" y="0" width="32" height="32" rx="9" className="fill-primary" />
      <path
        d="M10 7.5h8.2L23 12.3V23a1.5 1.5 0 0 1-1.5 1.5h-11.5A1.5 1.5 0 0 1 8.5 23V9A1.5 1.5 0 0 1 10 7.5Z"
        className="fill-primary-foreground"
      />
      <path d="M18.2 7.5V11a1.3 1.3 0 0 0 1.3 1.3H23Z" className="fill-primary-foreground/60" />
      <rect x="11.2" y="14.4" width="9.6" height="1.6" rx=".8" className="fill-primary/35" />
      <rect x="10.6" y="17.2" width="10.8" height="2.6" rx="1.1" className="fill-resaltador" />
      <rect x="11.2" y="21" width="6.4" height="1.6" rx=".8" className="fill-primary/35" />
      <rect x="5.5" y="18.1" width="21" height=".9" rx=".45" className="fill-resaltador/70" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className="size-7" />
      <span className="text-[15px] font-semibold tracking-tight">
        Docu<span className="text-primary">Flow</span>
      </span>
    </span>
  );
}
