"use client";

/**
 * Bitacora: quien hizo que, lo mas reciente arriba.
 *
 * Idea del feed de Smart Report, con lo propio de DocuFlow: subidas,
 * lecturas que terminaron o fallaron, correcciones con el antes y el despues,
 * preguntas al asistente con su costo. Todo sale de los datos (ver
 * /admin/activity): la bitacora no puede decir nada que la base no diga.
 *
 * Se refresca sola cada 20 s mientras la pestaña esta a la vista. Lo nuevo
 * entra deslizandose con un destello; en la primera carga nada destella,
 * porque si todo es nuevo el destello no dice nada.
 */
import {
  CircleCheck,
  FileUp,
  KeyRound,
  LogIn,
  type LucideIcon,
  PencilLine,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  UserPlus,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { UserAvatar } from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { adminApi, type ActivityEvent } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Kind = ActivityEvent["kind"];
type Filter = "all" | "documents" | "review" | "assistant" | "access";

const LOOK: Record<Kind, { icon: LucideIcon; tone: string }> = {
  login: { icon: LogIn, tone: "bg-muted text-muted-foreground" },
  authorized: { icon: UserPlus, tone: "bg-primary/10 text-primary" },
  upload: { icon: FileUp, tone: "bg-primary/10 text-primary" },
  processed: { icon: CircleCheck, tone: "bg-verificado/12 text-verificado" },
  failed: { icon: TriangleAlert, tone: "bg-destructive/10 text-destructive" },
  corrected: { icon: PencilLine, tone: "bg-resaltador/40 text-atencion-tinta" },
  confirmed: { icon: CircleCheck, tone: "bg-verificado/12 text-verificado" },
  question: { icon: Sparkles, tone: "bg-[var(--indigo)]/12 text-[var(--indigo)]" },
};

const GROUPS: Record<Filter, Kind[] | null> = {
  all: null,
  documents: ["upload", "processed", "failed"],
  review: ["corrected", "confirmed"],
  assistant: ["question"],
  access: ["login", "authorized"],
};

const FILTERS: Filter[] = ["all", "documents", "review", "assistant", "access"];

const time = (iso: string, locale: string) =>
  new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

function dayLabel(iso: string, locale: string, words: { today: string; yesterday: string }): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return words.today;
  if (d.toDateString() === yesterday.toDateString()) return words.yesterday;
  return d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
}

export function ActivityFeed() {
  const still = useReducedMotion();
  const { locale, t } = useI18n();
  const words = t.admin.activity;
  const [items, setItems] = useState<ActivityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(false);
  // Ids ya vistos: solo lo que llega despues de la primera carga destella.
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { items: next } = await adminApi.activity(60);
      if (seen.current) {
        const known = seen.current;
        setFresh(new Set(next.filter((e) => !known.has(e.id)).map((e) => e.id)));
      }
      seen.current = new Set(next.map((e) => e.id));
      setItems(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 20_000);
    return () => clearInterval(timer);
  }, [load]);

  const visible = useMemo(() => {
    const kinds = GROUPS[filter];
    return (items ?? []).filter((e) => !kinds || kinds.includes(e.kind));
  }, [items, filter]);

  // Agrupado por dia: "Hoy", "Ayer", "martes 2 de diciembre".
  const days = useMemo(() => {
    const out: { label: string; events: ActivityEvent[] }[] = [];
    for (const e of visible) {
      const label = dayLabel(e.at, locale, words);
      const last = out.at(-1);
      if (last?.label === label) last.events.push(e);
      else out.push({ label, events: [e] });
    }
    return out;
  }, [visible, locale, words]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={words.filterAria} className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const active = filter === f;
            return (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f)}
                className={cn(
                  "relative rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="activity-filter"
                    className="absolute inset-0 rounded-full bg-primary"
                    transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 35 }}
                  />
                )}
                <span className="relative">{words.filters[f]}</span>
              </button>
            );
          })}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-8 gap-1.5 text-xs text-muted-foreground"
          onClick={load}
          disabled={loading}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          {t.admin.refresh}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {!items && !error && (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      )}

      {items && visible.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-12 text-center">
          <span className="flotar grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <p className="text-sm font-medium">{words.emptyTitle}</p>
          <p className="text-xs text-muted-foreground">{words.emptyHint}</p>
        </div>
      )}

      {days.map((day) => (
        <section key={day.label} aria-label={day.label}>
          <h3 className="sticky top-14 z-10 -mx-1 mb-2 bg-background/80 px-1 py-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur first-letter:uppercase">
            {day.label}
          </h3>
          <ol className="relative space-y-1.5 border-l border-border/70 pl-4">
            <AnimatePresence initial={false}>
              {day.events.map((event) => (
                <Row key={event.id} event={event} fresh={fresh.has(event.id)} still={Boolean(still)} />
              ))}
            </AnimatePresence>
          </ol>
        </section>
      ))}
    </div>
  );
}

function Row({ event, fresh, still }: { event: ActivityEvent; fresh: boolean; still: boolean }) {
  const { locale, t } = useI18n();
  const words = t.admin.activity;
  const fieldNames: Record<string, string> = t.fields;
  const look = LOOK[event.kind];
  const Icon = look.icon;
  const name = event.actor.name ?? words.someone;
  const doc = event.filename ? (
    event.document_id ? (
      <Link
        href={`/documents/${event.document_id}`}
        className="font-medium text-foreground underline-offset-2 hover:underline"
      >
        {event.filename}
      </Link>
    ) : (
      <span className="font-medium text-foreground">{event.filename}</span>
    )
  ) : null;

  let text: React.ReactNode;
  let detail: React.ReactNode = null;
  switch (event.kind) {
    case "login":
      text = event.actor.role === "demo" ? <>{words.visitor}</> : <><b>{name}</b>{words.loggedIn}</>;
      break;
    case "authorized":
      text = <><b>{name}</b>{words.authorized}</>;
      break;
    case "upload":
      text = <><b>{name}</b>{words.uploaded}{doc}</>;
      break;
    case "processed":
      text =
        event.status === "needs_review" ? (
          <>{doc}{words.readyReview}</>
        ) : (
          <>{doc}{words.ready}</>
        );
      break;
    case "failed":
      text = <>{doc}{words.failed}</>;
      detail = event.detail;
      break;
    case "corrected":
      text = (
        <>
          <b>{name}</b>
          {words.corrected}
          <i className="not-italic text-foreground">{fieldNames[event.field_name ?? ""] ?? event.field}</i>
          {words.in}
          {doc}
        </>
      );
      detail = (
        <span className="figure">
          <span className="line-through decoration-destructive/60">{event.before ?? words.empty}</span>
          {" → "}
          <span className="marcatextos font-medium text-foreground">{event.after}</span>
        </span>
      );
      break;
    case "confirmed":
      text = (
        <>
          <b>{name}</b>
          {words.confirmed}
          <i className="not-italic text-foreground">{fieldNames[event.field_name ?? ""] ?? event.field}</i>
          {words.in}
          {doc}
        </>
      );
      break;
    case "question":
      text = <><b>{name}</b>{words.asked}</>;
      detail = event.failed ? words.notAnswered : event.cost_usd > 0 ? `$${event.cost_usd.toFixed(4)}` : null;
      break;
  }

  return (
    <motion.li
      layout={!still}
      initial={still ? false : { opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      exit={still ? undefined : { opacity: 0 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "relative flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted/50",
        fresh && "destello bg-primary/[0.05]",
      )}
    >
      {/* Punto sobre la linea de tiempo. */}
      <span aria-hidden className="absolute top-4 -left-[21px] size-2 rounded-full border-2 border-background bg-border" />
      <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", look.tone)}>
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-sm text-muted-foreground">
        <p className="leading-snug [&_b]:font-medium [&_b]:text-foreground">{text}</p>
        {detail && <p className="mt-0.5 truncate text-xs">{detail}</p>}
      </div>
      {event.actor.role && event.actor.role !== "demo" && event.kind !== "processed" && event.kind !== "failed" && (
        <UserAvatar
          name={event.actor.name ?? event.actor.email ?? "?"}
          src={event.actor.picture_url}
          role={event.actor.role}
          className="hidden size-6 sm:grid"
        />
      )}
      <time dateTime={event.at} className="figure shrink-0 pt-0.5 text-xs text-muted-foreground">
        {time(event.at, locale)}
      </time>
    </motion.li>
  );
}
