"use client";

/**
 * Preguntarle a las facturas.
 *
 * Cada respuesta trae sus citas, y cada cita abre la pagina original con el
 * renglon resaltado. Las citas que el modelo invento no se muestran: el
 * contador de descartadas lo dice en voz alta.
 */
import {
  ArrowRight,
  ArrowUp,
  BadgeCheck,
  FileText,
  Info,
  MessageSquareQuote,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { LogoMark } from "@/components/brand/Logo";
import { UserAvatar } from "@/components/UserAvatar";
import { AnswerProgress } from "@/components/chat/AnswerProgress";
import { ApiError, ChatAnswer, ChatStage, extraApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const EXAMPLES = [
  "¿Qué le compré a Distribuidora Cuscatlán?",
  "¿Cuál es la factura con el total más alto?",
  "¿Cuánto gasté en servicios de mantenimiento?",
];

interface Turn {
  question: string;
  answer: ChatAnswer | null;
  error: string | null;
  stage: ChatStage | null;
}

export default function ChatPage() {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [asking, setAsking] = useState(false);
  const { profile, isDemo, setProfile } = useSession();
  const still = useReducedMotion();
  const endRef = useRef<HTMLDivElement>(null);
  const remaining = profile?.chat_quota.remaining ?? null;
  const exhausted = remaining !== null && remaining <= 0;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "end" });
  }, [turns, still]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || asking || exhausted) return;

    setQuestion("");
    setAsking(true);
    setTurns((prev) => [...prev, { question: trimmed, answer: null, error: null, stage: null }]);

    try {
      const answer = await extraApi.askStream(trimmed, (stage) =>
        setTurns((prev) => prev.map((t, i) => (i === prev.length - 1 ? { ...t, stage } : t))),
      );
      setTurns((prev) => prev.map((t, i) => (i === prev.length - 1 ? { ...t, answer } : t)));
      if (profile && answer.quota_remaining !== null) {
        setProfile({
          ...profile,
          chat_quota: { ...profile.chat_quota, remaining: answer.quota_remaining },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof ApiError && err.status === 429 && profile) {
        setProfile({ ...profile, chat_quota: { ...profile.chat_quota, remaining: 0 } });
      }
      setTurns((prev) => prev.map((t, i) => (i === prev.length - 1 ? { ...t, error: message } : t)));
    } finally {
      setAsking(false);
    }
  }

  return (
    <main className="relative isolate mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl flex-col px-4 sm:px-6">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 opacity-60">
        <div className="aurora">
          <div className="aurora-mancha aurora-cobalto" />
          <div className="aurora-mancha aurora-resaltador" />
        </div>
      </div>

      {/* La entrada va aqui y no en <main>: su transform haria que la aurora
          `fixed` se midiera contra el chat y no contra la ventana. */}
      <div className="pagina-entra flex-1 pt-10 pb-6">
        {turns.length === 0 ? (
          <Intro onPick={ask} disabled={exhausted} />
        ) : (
          <ol className="space-y-8">
            {turns.map((turn, index) => (
              <li key={index} className="space-y-4">
                <motion.div
                  initial={still ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex justify-end gap-3"
                >
                  <p className="max-w-[85%] rounded-2xl rounded-tr-md bg-primary px-4 py-2.5 text-primary-foreground shadow-sm">
                    {turn.question}
                  </p>
                  {profile && (
                    <UserAvatar
                      name={profile.display_name ?? profile.email}
                      src={profile.picture_url}
                      role={profile.role}
                      className="size-8"
                    />
                  )}
                </motion.div>

                <div className="flex gap-3">
                  <LogoMark className="size-8 shrink-0" />
                  <div className="min-w-0 flex-1">
                    {turn.error ? (
                      <p className="rounded-2xl rounded-tl-md border border-destructive/30 bg-destructive/8 px-4 py-3 text-sm text-destructive">
                        No se pudo responder. {turn.error}
                      </p>
                    ) : turn.answer ? (
                      <Answer answer={turn.answer} />
                    ) : (
                      <AnswerProgress stage={turn.stage} />
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div ref={endRef} />
      </div>

      {/* Compositor fijo abajo, en vidrio: la conversacion pasa por detras. */}
      <div className="sticky bottom-0 -mx-4 bg-gradient-to-t from-background via-background/90 to-transparent px-4 pt-6 pb-5 sm:-mx-6 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
          className={cn(
            "flex items-center gap-2 rounded-2xl border bg-card/90 p-1.5 pl-4 shadow-[0_20px_50px_-30px_color-mix(in_oklab,var(--primary)_60%,transparent)] backdrop-blur-xl transition-shadow focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-primary/10",
            exhausted && "opacity-60",
          )}
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={exhausted}
            placeholder={exhausted ? "Sin preguntas disponibles por hoy" : "Pregúntale algo a tus facturas"}
            aria-label="Pregunta"
            className="h-10 w-full bg-transparent outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={asking || !question.trim() || exhausted}
            aria-label="Preguntar"
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-all hover:brightness-110 active:scale-95 disabled:opacity-40"
          >
            <ArrowUp className="size-4" />
          </button>
        </form>
        {remaining !== null && (
          <p
            className={cn(
              "mt-2 text-center text-xs",
              exhausted ? "text-atencion-tinta" : "text-muted-foreground",
            )}
          >
            {exhausted
              ? isDemo
                ? "Llegaste al límite de preguntas del demo por hoy. Vuelve mañana."
                : "Llegaste al límite de preguntas de hoy."
              : `${remaining} ${remaining === 1 ? "pregunta disponible" : "preguntas disponibles"} hoy · cada respuesta trae sus citas`}
          </p>
        )}
      </div>
    </main>
  );
}

function Intro({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  const still = useReducedMotion();
  return (
    <div className="flex flex-col items-center pt-8 text-center sm:pt-16">
      <motion.span
        initial={still ? false : { scale: 0.7, opacity: 0, rotate: -10 }}
        animate={{ scale: 1, opacity: 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 16 }}
        className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15"
      >
        <MessageSquareQuote className="size-6" />
      </motion.span>
      <span className="mt-5 inline-flex items-center gap-1.5 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
        <Sparkles className="size-3.5 text-[var(--indigo)]" aria-hidden />
        Asistente <span className="texto-degradado font-semibold">IA</span> · Claude + búsqueda híbrida
      </span>
      <h1 className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl">
        Pregúntale a tus <span className="texto-degradado">facturas</span>
      </h1>
      <p className="mt-3 max-w-md text-pretty text-muted-foreground">
        Cada afirmación viene con la cita del documento de donde salió. Toca una cita para ver
        el renglón resaltado sobre la página original.
      </p>
      <ul className="mt-8 grid w-full gap-2 sm:grid-cols-3">
        {EXAMPLES.map((example, i) => (
          <motion.li
            key={example}
            initial={still ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: still ? 0 : 0.15 + i * 0.07 }}
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(example)}
              className="group flex h-full w-full flex-col justify-between gap-3 rounded-xl border bg-card/80 p-3.5 text-left text-sm backdrop-blur transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_14px_30px_-22px_color-mix(in_oklab,var(--primary)_70%,transparent)] disabled:pointer-events-none disabled:opacity-50"
            >
              <Sparkles className="size-4 text-primary" />
              <span className="flex items-end justify-between gap-2">
                {example}
                <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </span>
            </button>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

function Answer({ answer }: { answer: ChatAnswer }) {
  const still = useReducedMotion();
  const partialAggregate = answer.is_aggregate_question && !answer.covers_full_corpus;

  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 6, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-2xl rounded-tl-md border bg-card/90 px-4 py-3 shadow-sm backdrop-blur"
    >
      <p className="leading-relaxed whitespace-pre-wrap">{answer.answer}</p>

      {partialAggregate && (
        // El RAG solo ve los fragmentos que recupero la busqueda. Para sumas y
        // conteos eso es responder sobre una muestra, y hay que saberlo antes
        // de usar el numero.
        <p className="mt-3 flex gap-2 rounded-lg border border-atencion-tinta/30 bg-atencion-lavado px-3 py-2 text-sm text-atencion-tinta">
          <Info className="mt-0.5 size-4 shrink-0" />
          <span>
            Cubre solo los {answer.retrieved_chunks} fragmentos recuperados, no todas las
            facturas. Para sumas exactas, mira el total en{" "}
            <Link href="/" className="font-medium underline underline-offset-2">
              Facturas
            </Link>
            .
          </span>
        </p>
      )}

      {answer.citations.length > 0 && (
        <div className="mt-4 border-t pt-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <BadgeCheck className="size-3.5 text-verificado" />
            {answer.citations.length}{" "}
            {answer.citations.length === 1 ? "cita verificada" : "citas verificadas"}
            {answer.discarded_citations > 0 &&
              ` · ${answer.discarded_citations} descartadas por no encontrarse en el original`}
          </p>
          <ul className="mt-2 grid gap-2">
            <AnimatePresence initial>
              {answer.citations.map((citation, index) => (
                <motion.li
                  key={index}
                  initial={still ? false : { opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: still ? 0 : 0.15 + index * 0.06 }}
                >
                  <Link
                    href={citationHref(citation)}
                    className="group block rounded-xl border bg-background/60 px-3 py-2.5 transition-all hover:border-primary/40 hover:bg-primary/[0.04]"
                  >
                    <span className="block text-sm text-pretty">
                      <span className="marcatextos [animation-delay:0.3s]">“{citation.quote}”</span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-1.5 text-xs text-primary">
                      <FileText className="size-3.5" />
                      {citation.filename}
                      {citation.page_number ? ` · página ${citation.page_number}` : ""}
                      {citation.bbox && (
                        <span className="ml-auto inline-flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                          Ver en la factura <ArrowRight className="size-3" />
                        </span>
                      )}
                    </span>
                  </Link>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </div>
      )}

      {!answer.sufficient_context && answer.citations.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Las facturas cargadas no contienen esa información.
        </p>
      )}
    </motion.div>
  );
}

/** Enlaza al documento pasando la zona a resaltar en la URL. */
function citationHref(citation: {
  document_id: string;
  page_number: number | null;
  bbox: { x: number; y: number; w: number; h: number } | null;
}): string {
  const params = new URLSearchParams();
  if (citation.page_number) params.set("page", String(citation.page_number));
  if (citation.bbox) {
    const { x, y, w, h } = citation.bbox;
    params.set("bbox", [x, y, w, h].join(","));
  }
  const query = params.toString();
  return `/documents/${citation.document_id}${query ? `?${query}` : ""}`;
}
