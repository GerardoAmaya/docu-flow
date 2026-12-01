"use client";

/**
 * Marco comun de cada grafica del Panel: titulo que dice que se mira, una
 * linea que dice para que sirve, y la entrada escalonada de la pantalla de
 * Facturas. Con movimiento reducido aparece en su sitio.
 */
import { motion, useReducedMotion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function ChartCard({
  title,
  description,
  icon: Icon,
  action,
  footer,
  index = 0,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  footer?: ReactNode;
  index?: number;
  className?: string;
  children: ReactNode;
}) {
  const still = useReducedMotion();
  const id = `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <motion.section
      aria-labelledby={id}
      initial={still ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ delay: still ? 0 : index * 0.06, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border bg-card/80 p-4 backdrop-blur sm:p-5",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="flex items-center gap-2 font-semibold tracking-tight">
            {Icon && (
              <span className="grid size-6 place-items-center rounded-md bg-primary/10 text-primary">
                <Icon className="size-3.5" aria-hidden />
              </span>
            )}
            {title}
          </h2>
          {description && (
            <p className="mt-1 text-pretty text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {action}
      </header>
      <div className="mt-4 min-w-0 flex-1">{children}</div>
      {footer && <footer className="mt-4 border-t pt-3 text-xs text-muted-foreground">{footer}</footer>}
    </motion.section>
  );
}

/** Pildoras de opcion unica con la pastilla que se desliza (como los filtros). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  layoutId,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  layoutId: string;
}) {
  const still = useReducedMotion();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex shrink-0 gap-0.5 rounded-full bg-muted p-0.5"
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative rounded-full px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 35 }}
                className="absolute inset-0 rounded-full bg-primary"
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Cuando una grafica no tiene nada que mostrar, lo dice y dice por que. */
export function ChartEmpty({
  icon: Icon,
  title,
  hint,
  className,
}: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center",
        className,
      )}
    >
      <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-4" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
