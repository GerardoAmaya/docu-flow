"use client";

/**
 * Un numero que cuenta hasta su valor (de Smart Report).
 *
 * Lo animado es aria-hidden: el valor exacto va aparte para lectores de
 * pantalla, que no deben leer cada paso de la cuenta.
 */
import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

export function CountUp({
  value,
  decimals = 0,
  prefix = "",
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  className?: string;
}) {
  const visible = useRef<HTMLSpanElement>(null);
  const previous = useRef(0);
  const still = useReducedMotion();
  const format = (v: number) =>
    prefix +
    v.toLocaleString("es-SV", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

  useEffect(() => {
    const el = visible.current;
    if (!el) return;
    const from = previous.current;
    previous.current = value;
    if (still || from === value) {
      el.textContent = format(value);
      return;
    }
    const control = animate(from, value, {
      duration: 0.8,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        el.textContent = format(v);
      },
    });
    return () => control.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, still]);

  return (
    <span className={className}>
      <span className="sr-only">{format(value)}</span>
      <span ref={visible} aria-hidden>
        {format(still ? value : 0)}
      </span>
    </span>
  );
}
