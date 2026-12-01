"use client";

/**
 * Movimiento de la entrada (adaptado de Smart Report).
 *
 * Nada bloquea el formulario: todo entra en menos de un segundo y los botones
 * responden desde el primer cuadro. Con movimiento reducido, duracion cero en
 * vez de `initial={false}`, para no desacompasar la hidratacion.
 */
import { motion, useReducedMotion, type Transition } from "motion/react";
import { type ReactNode } from "react";

import { MagicCard } from "@/components/ui/magic-card";
import { cn } from "@/lib/utils";

function useSoft(t: Transition): Transition {
  return useReducedMotion() ? { duration: 0 } : t;
}

export function EnterCascade({
  delay,
  className,
  children,
}: {
  delay: number;
  className?: string;
  children: ReactNode;
}) {
  const transition = useSoft({ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay });
  return (
    <motion.div
      initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={transition}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** La marca entra con un rebote corto. */
export function PopIn({ className, children }: { className?: string; children: ReactNode }) {
  const transition = useSoft({ type: "spring", stiffness: 420, damping: 14, mass: 0.8 });
  return (
    <motion.div
      initial={{ y: -18, opacity: 0, scale: 0.85, rotate: -8 }}
      animate={{ y: 0, opacity: 1, scale: 1, rotate: 0 }}
      transition={transition}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Tarjeta con un borde que se ilumina dando la vuelta y un foco que sigue al
 * cursor. Muy tenue: marca donde se entra sin pedir atencion.
 */
export function GlowCard({
  delay,
  className,
  children,
}: {
  delay: number;
  className?: string;
  children: ReactNode;
}) {
  const transition = useSoft({ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay });
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={transition}
      className={cn(
        "relative w-full overflow-hidden rounded-2xl bg-border p-px shadow-[0_30px_80px_-40px_color-mix(in_oklab,var(--primary)_55%,transparent)]",
        className,
      )}
    >
      <motion.div
        aria-hidden
        animate={{ rotate: 360 }}
        transition={{ duration: 9, ease: "linear", repeat: Infinity }}
        className="absolute top-1/2 left-1/2 aspect-square w-[160%] -translate-x-1/2 -translate-y-1/2 bg-[conic-gradient(from_0deg,transparent_0deg,transparent_245deg,var(--primary)_305deg,var(--resaltador)_340deg,transparent_360deg)] opacity-75 motion-reduce:hidden"
      />
      <MagicCard
        gradientSize={280}
        gradientFrom="var(--primary)"
        gradientTo="var(--resaltador)"
        gradientColor="color-mix(in oklab, var(--primary) 12%, transparent)"
        gradientOpacity={1}
        className="relative rounded-[calc(var(--radius-xl)+3px)] [--color-background:var(--card)]"
      >
        {children}
      </MagicCard>
    </motion.div>
  );
}
