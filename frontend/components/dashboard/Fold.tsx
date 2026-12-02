"use client";

/**
 * Seccion plegable del Panel. Lo que sirve para entender el gasto va abierto;
 * lo tecnico (calidad de la lectura, costo del modelo) va plegado, con una
 * linea de resumen para que se sepa que hay adentro sin abrirlo.
 *
 * El contenido se monta al abrir y no antes: las graficas miden su ancho al
 * montarse y dentro de una caja de alto 0 saldrian aplastadas. Lo abierto se
 * recuerda por navegador (localStorage), y si el navegador no deja guardar,
 * simplemente arranca cerrado.
 */
import { ChevronDown, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function Fold({
  id,
  title,
  summary,
  icon: Icon,
  defaultOpen = false,
  className,
  children,
}: {
  id: string;
  title: string;
  summary?: ReactNode;
  icon: LucideIcon;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const still = useReducedMotion();
  const words = useI18n().t.dashboard.fold;
  const panelId = useId();
  const storageKey = `docuflow.panel.${id}`;
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved !== null) setOpen(saved === "1");
    } catch {
      /* sin almacenamiento: queda como venga */
    }
  }, [storageKey]);

  function toggle() {
    setOpen((v) => {
      try {
        window.localStorage.setItem(storageKey, v ? "0" : "1");
      } catch {
        /* sin almacenamiento */
      }
      return !v;
    });
  }

  return (
    <section className={cn("mt-6 rounded-2xl border bg-card/50 backdrop-blur", className)}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="group flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-5"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold tracking-tight">{title}</span>
          {summary && (
            <span className="mt-0.5 block truncate text-xs text-muted-foreground sm:text-sm">{summary}</span>
          )}
        </span>
        <span className="hidden text-xs text-muted-foreground sm:inline">{open ? words.hide : words.show}</span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-300",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            initial={still ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={still ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-4 sm:px-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
