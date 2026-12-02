"use client";

/**
 * Analista IA del Panel: preguntas sobre las cifras, con numeros exactos.
 *
 * El modelo no lee facturas aqui: elige consultas fijas sobre los datos ya
 * extraidos (ver backend/app/services/analyst.py) y redacta con lo que
 * devuelven. Por eso se muestra cada consulta mientras corre: se ve de donde
 * sale el numero, igual que en la revision se ve de que renglon sale un dato.
 *
 * Tres puertas a la misma conversacion: la barra destacada arriba del Panel,
 * las sugerencias y un boton flotante para preguntar desde cualquier altura.
 */
import {
  ArrowUp,
  Check,
  FileText,
  LoaderCircle,
  MessageSquareText,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { BorderBeam } from "@/components/ui/border-beam";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ApiError } from "@/lib/api";
import {
  askAnalyst,
  type AnalystAnswer,
  type AnalystChart,
  type AnalystEvent,
} from "@/lib/dashboard-api";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

import { longMonth, money, percent, shortMonth, shortVendor } from "./format";

type Step = { key: string; label: string; done: boolean };

type Turn = {
  id: number;
  question: string;
  steps: Step[];
  result?: AnalystAnswer;
  error?: string;
};

// --- Estado compartido por la barra, el boton y el panel ---

function useAnalyst() {
  const { refresh } = useSession();
  const words = useI18n().t.dashboard.analyst;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const counter = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (q.length < 2 || busy) return;
      const id = ++counter.current;
      const history = turns
        .filter((t) => t.result)
        .map((t) => ({ question: t.question, answer: t.result!.answer }));
      setTurns((all) => [
        ...all,
        { id, question: q, steps: [{ key: "thinking", label: words.thinking, done: false }] },
      ]);
      setBusy(true);
      controller.current = new AbortController();

      const update = (fn: (t: Turn) => Turn) =>
        setTurns((all) => all.map((t) => (t.id === id ? fn(t) : t)));

      const onEvent = (event: AnalystEvent) => {
        if (event.stage === "tool") {
          update((t) => ({
            ...t,
            steps: [
              ...t.steps.map((s) => ({ ...s, done: true })),
              { key: `${event.name}-${t.steps.length}`, label: event.label, done: false },
            ],
          }));
        } else if (event.stage === "answering") {
          update((t) => ({
            ...t,
            steps: t.steps.some((s) => s.key === "answering")
              ? t.steps
              : [...t.steps.map((s) => ({ ...s, done: true })), { key: "answering", label: words.answering, done: false }],
          }));
        }
      };

      try {
        const result = await askAnalyst(q, history, onEvent, controller.current.signal);
        update((t) => ({ ...t, result, steps: t.steps.map((s) => ({ ...s, done: true })) }));
      } catch (err) {
        const message =
          err instanceof ApiError && err.status === 429
            ? err.message
            : words.failed;
        update((t) => ({ ...t, error: message }));
      } finally {
        setBusy(false);
        refresh(); // el cupo de preguntas cambio
      }
    },
    [busy, turns, refresh, words],
  );

  const reset = useCallback(() => {
    controller.current?.abort();
    setTurns([]);
    setBusy(false);
  }, []);

  return { turns, busy, ask, reset };
}

export function Analyst() {
  const { profile, can } = useSession();
  const [open, setOpen] = useState(false);
  const analyst = useAnalyst();

  if (!profile || !can("chat")) return null;

  const start = (question: string) => {
    setOpen(true);
    analyst.ask(question);
  };

  return (
    <>
      <AskBar onAsk={start} onOpen={() => setOpen(true)} />
      <Fab onClick={() => setOpen(true)} active={analyst.turns.length > 0} />
      <Conversation open={open} onOpenChange={setOpen} {...analyst} />
    </>
  );
}

// --- La barra destacada del Panel ---

function AskBar({ onAsk, onOpen }: { onAsk: (q: string) => void; onOpen: () => void }) {
  const still = useReducedMotion();
  const [value, setValue] = useState("");
  const { profile } = useSession();
  const { t } = useI18n();
  const words = t.dashboard.analyst;
  const remaining = profile?.chat_quota.remaining;

  return (
    <motion.section
      initial={still ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      aria-label={words.aria}
      className="relative mt-8 overflow-hidden rounded-2xl border border-[var(--indigo)]/25 bg-gradient-to-br from-primary/[0.07] via-card to-[color-mix(in_oklab,var(--indigo)_10%,var(--card))] p-4 sm:p-5"
    >
      {!still && (
        <BorderBeam size={90} duration={9} borderWidth={1.5} colorFrom="var(--primary)" colorTo="var(--indigo)" />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SparkBadge />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">
            <AiName name={words.name} />
          </h2>
          <p className="text-xs text-muted-foreground">{words.lead}</p>
        </div>
        {remaining != null && (
          <span className="figure hidden shrink-0 text-xs text-muted-foreground sm:inline">
            {words.left(remaining)}
          </span>
        )}
      </div>

      <form
        className="mt-4 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim().length < 2) return onOpen();
          onAsk(value);
          setValue("");
        }}
      >
        <div className="relative flex-1">
          <MessageSquareText
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={words.placeholder}
            aria-label={words.inputAria}
            maxLength={1000}
            className="h-11 w-full rounded-xl border bg-background/80 pr-3 pl-9 text-sm shadow-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:border-[var(--indigo)]/60 focus-visible:ring-3 focus-visible:ring-[var(--indigo)]/20"
          />
        </div>
        <Button type="submit" className="destello h-11 gap-1.5 px-4 active:scale-[0.98]">
          <Sparkles className="size-4" aria-hidden />
          <span className="hidden sm:inline">{words.ask}</span>
        </Button>
      </form>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {words.suggestions.slice(0, 4).map((s, i) => (
          <motion.button
            key={s}
            type="button"
            initial={still ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: still ? 0 : 0.15 + i * 0.05 }}
            onClick={() => onAsk(s)}
            className="rounded-full border bg-card/80 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-[var(--indigo)]/40 hover:text-foreground"
          >
            {s}
          </motion.button>
        ))}
      </div>
    </motion.section>
  );
}

/** "Analista IA" / "AI Analyst": la palabra IA va con degradado, antes o despues segun el idioma. */
function AiName({ name }: { name: string }) {
  const { ai, aiFirst } = useI18n().t.common;
  const mark = <span className="texto-degradado">{ai}</span>;
  return aiFirst ? (
    <>
      {mark} {name}
    </>
  ) : (
    <>
      {name} {mark}
    </>
  );
}

function SparkBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary to-[var(--indigo)] text-white shadow-[0_8px_24px_-10px_var(--indigo)]",
        className,
      )}
    >
      <Sparkles className="size-5" aria-hidden />
    </span>
  );
}

const noop = () => () => {};

function Fab({ onClick, active }: { onClick: () => void; active: boolean }) {
  const still = useReducedMotion();
  const label = useI18n().t.dashboard.analyst.open;
  // Portal al body: la entrada de la pagina anima con transform, y un
  // `fixed` dentro de un ancestro con transform se queda pegado a el.
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (!mounted) return null;
  return createPortal(
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={label}
      initial={still ? false : { scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      whileHover={still ? undefined : { scale: 1.06 }}
      whileTap={still ? undefined : { scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 24, delay: still ? 0 : 0.4 }}
      className="fixed right-4 bottom-4 z-30 grid size-13 place-items-center rounded-full bg-gradient-to-br from-primary to-[var(--indigo)] text-white shadow-[0_14px_36px_-12px_var(--indigo)] sm:right-6 sm:bottom-6"
    >
      <Sparkles className="size-5.5" aria-hidden />
      {active && (
        <span className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-background bg-resaltador" />
      )}
    </motion.button>,
    document.body,
  );
}

// --- La conversacion ---

function Conversation({
  open,
  onOpenChange,
  turns,
  busy,
  ask,
  reset,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
} & ReturnType<typeof useAnalyst>) {
  const [value, setValue] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const { profile } = useSession();
  const { t } = useI18n();
  const words = t.dashboard.analyst;
  const remaining = profile?.chat_quota.remaining;
  const scope =
    profile?.role === "admin" ? words.scope.admin : profile?.role === "demo" ? words.scope.demo : words.scope.own;

  // Lo ultimo siempre a la vista: la respuesta crece mientras llegan etapas.
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="relative overflow-hidden border-b px-5 py-4">
          <span
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--primary)_14%,transparent),transparent_60%),radial-gradient(100%_120%_at_100%_100%,color-mix(in_oklab,var(--indigo)_16%,transparent),transparent_60%)]"
          />
          <div className="relative flex items-center gap-3">
            <SparkBadge className="size-9" />
            <div className="min-w-0 flex-1">
              <SheetTitle>
                <AiName name={words.name} />
              </SheetTitle>
              <SheetDescription className="text-xs">
                {words.exact(scope)}
                {remaining != null && words.remaining(remaining)}
              </SheetDescription>
            </div>
            {turns.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="mr-8 size-8 text-muted-foreground"
                onClick={reset}
                aria-label={words.newChat}
                title={words.newChat}
              >
                <RotateCcw className="size-4" />
              </Button>
            )}
          </div>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {turns.length === 0 ? (
            <Welcome onAsk={ask} />
          ) : (
            turns.map((turn) => <TurnView key={turn.id} turn={turn} onAsk={ask} />)
          )}
          <div ref={end} />
        </div>

        <form
          className="border-t bg-card/80 p-3 backdrop-blur"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || value.trim().length < 2) return;
            ask(value);
            setValue("");
          }}
        >
          <div className="flex items-end gap-2 rounded-xl border bg-background p-1.5 pl-3 shadow-sm focus-within:border-[var(--indigo)]/60 focus-within:ring-3 focus-within:ring-[var(--indigo)]/15">
            <textarea
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              rows={1}
              maxLength={1000}
              placeholder={turns.length ? words.more : words.write}
              aria-label={words.inputAria}
              className="max-h-32 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground"
            />
            <Button
              type="submit"
              size="icon"
              disabled={busy || value.trim().length < 2}
              className="size-9 shrink-0 rounded-lg"
              aria-label={words.send}
            >
              {busy ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Welcome({ onAsk }: { onAsk: (q: string) => void }) {
  const still = useReducedMotion();
  const words = useI18n().t.dashboard.analyst;
  return (
    <div className="flex flex-col items-center px-2 pt-6 text-center">
      <span className="flotar">
        <SparkBadge className="size-12 rounded-2xl" />
      </span>
      <p className="mt-4 font-medium">{words.welcomeTitle}</p>
      <p className="mt-1 max-w-xs text-sm text-muted-foreground">{words.welcomeLead}</p>
      <div className="mt-5 flex w-full flex-col gap-2">
        {words.suggestions.map((s, i) => (
          <motion.button
            key={s}
            type="button"
            initial={still ? false : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: still ? 0 : 0.1 + i * 0.05 }}
            onClick={() => onAsk(s)}
            className="group flex items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-left text-sm transition-colors hover:border-[var(--indigo)]/40 hover:bg-[var(--indigo)]/[0.04]"
          >
            <Sparkles className="size-3.5 shrink-0 text-[var(--indigo)] opacity-60 transition-opacity group-hover:opacity-100" aria-hidden />
            {s}
          </motion.button>
        ))}
      </div>
    </div>
  );
}

function TurnView({ turn, onAsk }: { turn: Turn; onAsk: (q: string) => void }) {
  const still = useReducedMotion();
  const words = useI18n().t.dashboard.analyst;
  const pending = !turn.result && !turn.error;
  return (
    <div className="space-y-3">
      <motion.p
        initial={still ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground"
      >
        {turn.question}
      </motion.p>

      <motion.div
        initial={still ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: still ? 0 : 0.08 }}
        className="flex gap-2.5"
      >
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-primary to-[var(--indigo)] text-white">
          <Sparkles className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <Steps steps={turn.steps} pending={pending} />

          {turn.error && (
            <p className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {turn.error}
            </p>
          )}

          <AnimatePresence>
            {turn.result && (
              <motion.div
                initial={still ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-3"
              >
                <RichText text={turn.result.answer} />
                {turn.result.chart && <MiniChart chart={turn.result.chart} />}
                {turn.result.documents.length > 0 && <Invoices items={turn.result.documents} />}
              </motion.div>
            )}
          </AnimatePresence>

          {turn.error && (
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => onAsk(turn.question)}>
              <RotateCcw className="size-3.5" aria-hidden /> {words.retry}
            </Button>
          )}
        </div>
      </motion.div>
    </div>
  );
}

/** Lo que hace el analista, paso a paso: se ve de donde sale cada cifra. */
function Steps({ steps, pending }: { steps: Step[]; pending: boolean }) {
  const still = useReducedMotion();
  const words = useI18n().t.dashboard.analyst;
  const [open, setOpen] = useState(true);
  // Al terminar se pliega a una linea: lo importante pasa a ser la respuesta.
  useEffect(() => {
    if (!pending) setOpen(false);
  }, [pending]);
  const queries = steps.filter((s) => s.key !== "thinking" && s.key !== "answering").length;

  if (!open && !pending) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <Check className="size-3.5 text-verificado" aria-hidden />
        {queries === 0 ? words.answered : words.queries(queries)}
      </button>
    );
  }

  return (
    <ol className="space-y-1.5 rounded-xl border bg-muted/40 px-3 py-2.5">
      <AnimatePresence initial={false}>
        {steps.map((step) => (
          <motion.li
            key={step.key}
            initial={still ? false : { opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            className="flex items-center gap-2 text-xs"
          >
            {step.done ? (
              <Check className="size-3.5 text-verificado" aria-hidden />
            ) : (
              <LoaderCircle className="size-3.5 animate-spin text-[var(--indigo)]" aria-hidden />
            )}
            <span className={step.done ? "text-muted-foreground" : "font-medium text-foreground"}>
              {step.label}
            </span>
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}

/** Negritas y listas cortas, sin traer una libreria de markdown. */
function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={`l${blocks.length}`} className="list-disc space-y-1 pl-5 marker:text-[var(--indigo)]">
          {list.map((item, i) => (
            <li key={i}>{inline(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (item) {
      list.push(item[1]);
      continue;
    }
    flush();
    if (line) blocks.push(<p key={`p${blocks.length}`}>{inline(line)}</p>);
  }
  flush();
  return <div className="space-y-2 text-sm leading-relaxed text-foreground">{blocks}</div>;
}

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-foreground">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    ),
  );
}

/** El grafico de la consulta que respondio: barras simples, el maximo resaltado. */
function MiniChart({ chart }: { chart: AnalystChart }) {
  const still = useReducedMotion();
  const { locale, t } = useI18n();
  const words = t.dashboard.analyst;
  const rows =
    chart.kind === "monthly"
      ? chart.data.map((m) => ({
          key: m.month,
          label: shortMonth(m.month, locale),
          title: longMonth(m.month, locale),
          value: m.total_sum,
          share: null as number | null,
        }))
      : chart.data.map((v) => ({ key: v.vendor_name, label: shortVendor(v.vendor_name, 18), title: v.vendor_name, value: v.total_sum, share: v.share_of_total }));
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!rows.length || max <= 0) return null;

  if (chart.kind === "monthly") {
    return (
      <figure className="rounded-xl border bg-card p-3">
        <figcaption className="mb-2 text-xs text-muted-foreground">{words.byMonth}</figcaption>
        <div className="flex h-28 items-end gap-1">
          {rows.map((r, i) => {
            const top = r.value === max;
            return (
              <div key={r.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${r.title}: ${money(r.value)}`}>
                <motion.div
                  initial={still ? false : { height: 0 }}
                  animate={{ height: `${Math.max(2, (r.value / max) * 100)}%` }}
                  transition={{ duration: 0.6, delay: still ? 0 : i * 0.04, ease: [0.16, 1, 0.3, 1] }}
                  className={cn("w-full rounded-t-md", top ? "bg-[color-mix(in_oklab,var(--resaltador)_80%,var(--atencion-tinta))]" : "bg-primary/70")}
                />
                <span className={cn("w-full truncate text-center text-[10px]", top ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {r.label}
                </span>
              </div>
            );
          })}
        </div>
      </figure>
    );
  }

  return (
    <figure className="space-y-2 rounded-xl border bg-card p-3">
      <figcaption className="text-xs text-muted-foreground">{words.byVendor}</figcaption>
      {rows.map((r, i) => (
        <div key={r.key} className="space-y-1" title={r.title}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="truncate">{r.label}</span>
            <span className="figure shrink-0 text-muted-foreground">
              {money(r.value)}
              {r.share != null && ` · ${percent(r.share)}`}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
            <motion.div
              initial={still ? false : { width: 0 }}
              animate={{ width: `${(r.value / max) * 100}%` }}
              transition={{ duration: 0.6, delay: still ? 0 : i * 0.05, ease: [0.16, 1, 0.3, 1] }}
              className={cn("h-full rounded-full", i === 0 ? "bg-[var(--indigo)]" : "bg-primary/60")}
            />
          </div>
        </div>
      ))}
    </figure>
  );
}

/** Las facturas que menciona la respuesta, para abrirlas en la revision. */
function Invoices({ items }: { items: AnalystAnswer["documents"] }) {
  const words = useI18n().t.dashboard.analyst;
  return (
    <ul className="space-y-1.5">
      {items.map((doc) => (
        <li key={doc.document_id}>
          <Link
            href={`/documents/${doc.document_id}`}
            className="group flex items-center gap-2.5 rounded-xl border bg-card px-3 py-2 text-xs transition-colors hover:border-primary/40 hover:bg-primary/[0.03]"
          >
            <FileText className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground">
                {doc.vendor_name ?? doc.filename}
              </span>
              <span className="block truncate text-muted-foreground">
                {[doc.invoice_number && words.number(doc.invoice_number), doc.issue_date, doc.filename]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            {doc.total != null && (
              <span className="figure shrink-0 font-medium text-foreground">{money(doc.total, doc.currency)}</span>
            )}
            {doc.needs_review && (
              <span className="shrink-0 rounded-full bg-resaltador/40 px-1.5 py-px text-[10px] font-medium text-atencion-tinta">
                {words.toReview}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
