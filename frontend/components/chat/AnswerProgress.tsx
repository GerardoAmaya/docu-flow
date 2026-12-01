"use client";

/**
 * Progreso de una respuesta del chat, con las etapas reales del backend.
 *
 * Las etapas son ciertas (las manda /chat/stream cuando ocurren). Lo unico
 * estimado es el avance dentro de "redactando": el modelo no avisa cuanto le
 * falta, asi que la barra se acerca al 90 % con una curva que frena y nunca
 * llega sola al final. El 100 % solo lo pone la respuesta.
 */
import { Check, Clock3, LoaderCircle } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

import type { ChatStage } from "@/lib/api";
import { cn } from "@/lib/utils";

// Lo que tarda Sonnet en promedio, medido en llm_calls (~5 s). La curva usa
// esto para que la barra llegue cerca del 80 % en el tiempo tipico.
const TYPICAL_ANSWER_MS = 5500;

type Step = "search" | "answer" | "verify";

const STEPS: { key: Step; label: string }[] = [
  { key: "search", label: "Buscar en las facturas" },
  { key: "answer", label: "Redactar la respuesta" },
  { key: "verify", label: "Verificar las citas" },
];

function stepOf(stage: ChatStage | null): Step {
  if (!stage) return "search";
  if (stage.stage === "answering") return "answer";
  if (stage.stage === "verifying") return "verify";
  return "search";
}

export function AnswerProgress({ stage }: { stage: ChatStage | null }) {
  const still = useReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  const startedAt = useRef(Date.now());
  const stageAt = useRef(Date.now());
  const lastStage = useRef<string | null>(null);

  const key = stage ? stage.stage : "none";
  if (lastStage.current !== key) {
    lastStage.current = key;
    stageAt.current = Date.now();
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, []);

  const inStage = now - stageAt.current;
  let pct = 5;
  let detail = "Preparando la búsqueda";
  if (stage?.stage === "searching") {
    pct = 15;
    detail = "Buscando los renglones que responden la pregunta";
  } else if (stage?.stage === "waiting") {
    const total = stage.seconds * 1000;
    const left = Math.max(0, Math.ceil((total - inStage) / 1000));
    pct = 15 + 15 * Math.min(1, inStage / total);
    detail = `Esperando turno con el buscador · ${left} s`;
  } else if (stage?.stage === "answering") {
    // 35 → 90 con una curva que frena: rapido al principio, nunca llega sola.
    pct = 35 + 55 * (1 - Math.exp(-inStage / (TYPICAL_ANSWER_MS / 1.6)));
    detail = `Leyendo ${stage.excerpts} ${stage.excerpts === 1 ? "fragmento" : "fragmentos"} y redactando`;
  } else if (stage?.stage === "verifying") {
    pct = 95;
    detail = "Comprobando cada cita contra el texto original";
  }

  const current = stepOf(stage);
  const currentIndex = STEPS.findIndex((s) => s.key === current);
  const elapsed = Math.floor((now - startedAt.current) / 1000);

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-2xl rounded-tl-md border bg-card/90 px-4 py-3 shadow-sm backdrop-blur"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{detail}</p>
        <span className="figure shrink-0 text-xs text-muted-foreground">
          {Math.round(pct)}% · {elapsed}s
        </span>
      </div>

      <div className="relative mt-2.5 h-1.5 overflow-hidden rounded-full bg-foreground/8">
        <motion.div
          animate={{ width: `${pct}%` }}
          transition={still ? { duration: 0 } : { type: "spring", stiffness: 90, damping: 22 }}
          className={cn(
            "relative h-full overflow-hidden rounded-full",
            stage?.stage === "waiting" ? "bg-resaltador" : "bg-primary",
          )}
        >
          <span aria-hidden className="escaneando absolute inset-0 text-white" />
        </motion.div>
      </div>

      <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {STEPS.map((step, i) => {
          const done = i < currentIndex;
          const active = i === currentIndex;
          return (
            <li
              key={step.key}
              className={cn(
                "inline-flex items-center gap-1.5 transition-colors",
                done ? "text-verificado" : active ? "text-foreground" : "text-muted-foreground/70",
              )}
            >
              {done ? (
                <Check className="size-3.5" />
              ) : active ? (
                stage?.stage === "waiting" ? (
                  <Clock3 className="size-3.5 text-atencion-tinta" />
                ) : (
                  <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                )
              ) : (
                <span className="size-3.5 rounded-full border border-current" />
              )}
              {step.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
