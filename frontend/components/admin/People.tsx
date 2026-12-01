"use client";

/**
 * Quien puede entrar y cuanto consume. Solo administracion lo ve.
 *
 * Autorizar no crea cuentas: Google dice quien es, esta lista dice si entra.
 * Las reglas que evitan dejar el sistema sin dueno las decide la API; aqui
 * solo se evita ofrecer lo que va a fallar, y si falla se muestra su mensaje.
 *
 * Adaptado del panel de usuarios de Smart Report, con lo propio de DocuFlow
 * arriba: el cupo del demo de hoy y el gasto del mes en tokens.
 */
import {
  Clock,
  Eye,
  FileStack,
  Gauge,
  HardDrive,
  Trash2,
  LoaderCircle,
  MailPlus,
  MessageSquareText,
  Search,
  Send,
  ShieldCheck,
  SquarePen,
  UserCheck,
  UserX,
  Wallet,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { CountUp } from "@/components/CountUp";
import { UserAvatar } from "@/components/UserAvatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { BorderBeam } from "@/components/ui/border-beam";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { adminApi, bytes, type AdminOverview, type AdminUser, type QuotaChanges } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

type AssignableRole = AdminUser["role"];
type Filter = "all" | "admin" | "reviewer" | "inactive";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "admin", label: "Administración" },
  { value: "reviewer", label: "Revisión" },
  { value: "inactive", label: "Sin acceso" },
];

const ROLE_TEXT: Record<AssignableRole, string> = {
  admin: "Administración",
  reviewer: "Revisión",
};

function ago(iso: string): string {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
  if (seconds < 60) return "hace un momento";
  if (seconds < 3600) return rtf.format(-Math.round(seconds / 60), "minute");
  if (seconds < 86400) return rtf.format(-Math.round(seconds / 3600), "hour");
  return rtf.format(-Math.round(seconds / 86400), "day");
}

const usd = (v: number) =>
  `$${v.toLocaleString("es-SV", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

/** Personas con acceso, sus roles y sus cupos. Va en la pestaña de /admin. */
export function PeopleSection() {
  const { profile, can } = useSession();
  if (!profile || !can("manage_users")) return null;
  return <Content myEmail={profile.email} />;
}

function Content({ myEmail }: { myEmail: string }) {
  const still = useReducedMotion();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [list, stats] = await Promise.all([adminApi.users(), adminApi.overview()]);
      setUsers(list.items);
      setOverview(stats);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const all = useMemo(() => users ?? [], [users]);
  const active = all.filter((u) => u.is_active).length;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((u) => {
      if (filter === "inactive" && u.is_active) return false;
      if ((filter === "admin" || filter === "reviewer") && (u.role !== filter || !u.is_active))
        return false;
      return !q || `${u.display_name ?? ""} ${u.email}`.toLowerCase().includes(q);
    });
  }, [all, filter, query]);

  const count = (f: Filter) =>
    f === "all"
      ? all.length
      : f === "inactive"
        ? all.length - active
        : all.filter((u) => u.is_active && u.role === f).length;

  return (
    <div className="space-y-5">
      {overview ? <Overview data={overview} /> : <Skeleton className="h-28 w-full rounded-2xl" />}

      <Authorize onDone={refresh} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="flex items-baseline gap-2">
            <CountUp value={active} className="figure text-3xl font-semibold tracking-tight" />
            <span className="text-sm text-muted-foreground">
              {active === 1 ? "persona con acceso" : "personas con acceso"}
            </span>
          </span>
          <StackedAvatars users={all.filter((u) => u.is_active)} className="ml-auto" />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div role="tablist" aria-label="Filtrar por rol" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => {
              const isActive = filter === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    "relative rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    isActive
                      ? "text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="admin-filter"
                      className="absolute inset-0 rounded-full bg-primary"
                      transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 35 }}
                    />
                  )}
                  <span className="relative">
                    {f.label} <span className="opacity-70">{count(f.value)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="relative sm:ml-auto sm:w-48">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label="Buscar por nombre o correo"
              placeholder="Buscar persona"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 pl-8 text-sm"
            />
          </div>
        </div>
      </div>

      <section aria-label="Usuarios autorizados">
        {!users && !error && (
          <div className="grid gap-3 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-40 w-full rounded-2xl" />
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {users && visible.length === 0 && (
          <Empty searching={query.trim().length > 0 || filter !== "all"} />
        )}
        <motion.ul layout={!still} className="grid gap-3 md:grid-cols-2">
          <AnimatePresence initial={!still}>
            {visible.map((u, i) => (
              <UserCard key={u.id} user={u} index={i} isMe={u.email === myEmail} onChange={refresh} />
            ))}
          </AnimatePresence>
        </motion.ul>
      </section>
    </div>
  );
}

/** Lo propio de DocuFlow: el demo de hoy y el gasto del mes. */
function Overview({ data }: { data: AdminOverview }) {
  const still = useReducedMotion();
  const { demo } = data;
  const pct = demo.chat_limit_per_day
    ? Math.min(100, (demo.chat_today / demo.chat_limit_per_day) * 100)
    : 0;
  const hot = pct >= 80;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div className="relative overflow-hidden rounded-2xl border bg-card p-4">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Eye className="size-3.5" aria-hidden />
          Demo · preguntas hoy
          <span
            className={cn(
              "ml-auto rounded-full px-1.5 py-px text-[10px]",
              demo.enabled ? "bg-verificado/15 text-verificado" : "bg-muted text-muted-foreground",
            )}
          >
            {demo.enabled ? "Activo" : "Apagado"}
          </span>
        </div>
        <p className="mt-2 flex items-baseline gap-1.5">
          <CountUp value={demo.chat_today} className="figure text-2xl font-semibold" />
          <span className="figure text-sm text-muted-foreground">/ {demo.chat_limit_per_day}</span>
        </p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/8">
          <motion.div
            initial={still ? false : { width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            className={cn("h-full rounded-full", hot ? "bg-resaltador" : "bg-primary")}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Máximo {demo.chat_limit_per_visitor} por visitante.{" "}
          {demo.last_login_at ? `Última visita ${ago(demo.last_login_at)}.` : "Sin visitas aún."}
        </p>
      </div>
      <div className="relative overflow-hidden rounded-2xl border bg-card p-4">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Wallet className="size-3.5" aria-hidden />
          Gasto en tokens este mes
        </div>
        <p className="mt-2">
          <CountUp
            value={data.month_cost_usd}
            decimals={4}
            prefix="$"
            className="figure text-2xl font-semibold"
          />
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          El demo lleva {demo.chat_calls_total} llamadas ({usd(demo.cost_usd_total)}) en total.
          Las respuestas con Sonnet suman solo si su precio está configurado.
        </p>
      </div>
      <Storage data={data.storage} />
    </div>
  );
}

/** El disco de la VM: cuanto queda y cuanto es de DocuFlow. */
function Storage({ data }: { data: AdminOverview["storage"] }) {
  const still = useReducedMotion();
  const usedPct = data.total_bytes ? (data.used_bytes / data.total_bytes) * 100 : 0;
  const oursPct = data.total_bytes
    ? ((data.uploads_bytes + data.pages_bytes) / data.total_bytes) * 100
    : 0;
  const tight = usedPct >= 85;
  return (
    <div className="relative overflow-hidden rounded-2xl border bg-card p-4 sm:col-span-2 lg:col-span-1">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <HardDrive className="size-3.5" aria-hidden />
        Disco del servidor
        <span
          className={cn(
            "ml-auto rounded-full px-1.5 py-px text-[10px]",
            tight ? "bg-resaltador/40 text-atencion-tinta" : "bg-verificado/15 text-verificado",
          )}
        >
          {tight ? "Casi lleno" : "Con espacio"}
        </span>
      </div>
      <p className="mt-2 flex items-baseline gap-1.5">
        <span className="figure text-2xl font-semibold">{bytes(data.free_bytes)}</span>
        <span className="text-sm text-muted-foreground">libres de {bytes(data.total_bytes)}</span>
      </p>
      {/* Dos capas: lo que ocupa todo el sistema y, encima, lo de DocuFlow. */}
      <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/8">
        <motion.div
          initial={still ? false : { width: 0 }}
          animate={{ width: `${usedPct}%` }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className={cn("absolute inset-y-0 left-0 rounded-full", tight ? "bg-resaltador" : "bg-primary/35")}
        />
        <motion.div
          initial={still ? false : { width: 0 }}
          animate={{ width: `${Math.max(oursPct, data.uploads_bytes ? 1 : 0)}%` }}
          transition={{ duration: 0.8, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
          className="absolute inset-y-0 left-0 rounded-full bg-primary"
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {data.documents} documentos: {bytes(data.uploads_bytes)} en originales y{" "}
        {bytes(data.pages_bytes)} en imágenes de página.
      </p>
    </div>
  );
}

function Authorize({ onDone }: { onDone: () => void }) {
  const still = useReducedMotion();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignableRole>("reviewer");
  const [sent, setSent] = useState(0);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setPending(true);
    try {
      const user = await adminApi.create(email.trim(), role);
      setSent((n) => n + 1);
      toast.success("Correo autorizado", {
        description: `${user.email} ya puede entrar con Google (${ROLE_TEXT[user.role].toLowerCase()}).`,
      });
      setEmail("");
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="relative overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/8 via-card to-[color-mix(in_oklab,var(--resaltador)_12%,var(--card))] p-4"
    >
      {!still && (
        <BorderBeam
          size={70}
          duration={10}
          borderWidth={1.5}
          colorFrom="var(--primary)"
          colorTo="var(--resaltador)"
        />
      )}
      <div className="mb-3 flex items-center gap-3">
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={sent}
              initial={still ? false : { y: 14, opacity: 0, scale: 0.6 }}
              animate={{ y: 0, x: 0, opacity: 1, scale: 1, rotate: 0 }}
              exit={still ? undefined : { x: 28, y: -22, rotate: -20, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 22 }}
              className="flex"
            >
              {pending ? <Send className="size-4.5" aria-hidden /> : <MailPlus className="size-4.5" aria-hidden />}
            </motion.span>
          </AnimatePresence>
        </span>
        <div>
          <label htmlFor="new-email" className="text-sm font-semibold">
            Autorizar un correo de Google
          </label>
          <p className="text-xs text-muted-foreground">Entra con Google con ese correo, y nada más.</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="new-email"
          type="email"
          inputMode="email"
          autoComplete="off"
          placeholder="nombre@gmail.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="bg-background/80 sm:flex-1"
        />
        <RolePicker value={role} onChange={setRole} label="Rol del correo nuevo" className="bg-background/80 sm:w-44" />
        <Button type="submit" disabled={!email.trim() || pending} className="active:scale-[0.98]">
          {pending ? <LoaderCircle className="animate-spin" /> : <Send />}
          Autorizar
        </Button>
      </div>
    </form>
  );
}

function RolePicker({
  value,
  onChange,
  label,
  disabled,
  className,
}: {
  value: AssignableRole;
  onChange: (r: AssignableRole) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as AssignableRole)} disabled={disabled}>
      <SelectTrigger className={cn("w-44", className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="reviewer">
          <SquarePen className="text-primary" aria-hidden />
          Revisión
        </SelectItem>
        <SelectItem value="admin">
          <ShieldCheck className="text-primary" aria-hidden />
          Administración
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

function UserCard({
  user,
  index,
  isMe,
  onChange,
}: {
  user: AdminUser;
  index: number;
  isMe: boolean;
  onChange: () => void;
}) {
  const still = useReducedMotion();
  const [confirm, setConfirm] = useState(false);
  const [purge, setPurge] = useState(false);
  const [pending, setPending] = useState(false);

  async function purgeAll() {
    setPending(true);
    try {
      const r = await adminApi.purge(user.id);
      toast.success(`${r.deleted} ${r.deleted === 1 ? "factura borrada" : "facturas borradas"}`, {
        description:
          `Se liberaron ${bytes(r.freed_bytes)}.` +
          (r.skipped ? ` ${r.skipped} se estaban leyendo y quedaron.` : ""),
      });
      onChange();
    } catch (err) {
      toast.error("No se pudo vaciar", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPending(false);
    }
  }
  const name = user.display_name ?? user.email.split("@")[0];

  async function change(changes: { role?: AssignableRole; is_active?: boolean } & QuotaChanges) {
    setPending(true);
    try {
      const updated = await adminApi.update(user.id, changes);
      if ("max_documents" in changes || "chat_per_day" in changes)
        toast.success("Cupos actualizados", { description: updated.email });
      else if (changes.is_active === false) toast.success("Acceso quitado", { description: updated.email });
      else if (changes.is_active === true) toast.success("Acceso devuelto", { description: updated.email });
      else toast.success(`Ahora es de ${ROLE_TEXT[updated.role].toLowerCase()}`, { description: updated.email });
      onChange();
    } catch (err) {
      // El mensaje de la API ya dice por que: "tiene que quedar al menos un admin".
      toast.error("No se pudo hacer el cambio", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <motion.li
      layout={!still}
      initial={still ? false : { opacity: 0, y: 14 }}
      animate={{
        opacity: user.is_active ? 1 : 0.6,
        y: 0,
        filter: user.is_active ? "none" : "saturate(0.2)",
      }}
      exit={still ? undefined : { opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.25, delay: still ? 0 : Math.min(index, 8) * 0.04 }}
      className={cn(
        "group relative flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-shadow",
        "hover:shadow-[0_12px_30px_-18px_color-mix(in_oklab,var(--primary)_45%,transparent)]",
        isMe && "ring-1 ring-primary/30",
      )}
    >
      <div className="flex items-start gap-3">
        <UserAvatar name={user.display_name ?? user.email} src={user.picture_url} role={user.role} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span className="truncate">{name}</span>
            {isMe && (
              <span className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground">
                Tú
              </span>
            )}
          </p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="size-3" aria-hidden />
            {user.last_login_at ? `Entró ${ago(user.last_login_at)}` : "Todavía no ha entrado"}
          </p>
        </div>
        <Switch
          checked={user.is_active}
          label={`Acceso de ${user.email}`}
          disabled={isMe || pending}
          onChange={(v) => (v ? change({ is_active: true }) : setConfirm(true))}
        />
      </div>

      <div className="flex items-center gap-2 border-t pt-3">
        {!user.is_active ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <UserX className="size-3.5" aria-hidden />
            Sin acceso · era de {ROLE_TEXT[user.role].toLowerCase()}
          </span>
        ) : isMe ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            <ShieldCheck className="size-3.5" aria-hidden />
            {ROLE_TEXT[user.role]}
          </span>
        ) : (
          <RolePicker
            value={user.role}
            disabled={pending}
            onChange={(r) => r !== user.role && change({ role: r })}
            label={`Rol de ${user.email}`}
            className="h-8 w-40 text-xs"
          />
        )}
        <span
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground"
          title="Preguntas al chat y su costo"
        >
          <MessageSquareText className="size-3.5" aria-hidden />
          <span className="figure">{user.chat_calls}</span>
          <span className="figure opacity-70">· {usd(user.cost_usd)}</span>
        </span>
      </div>

      <Quotas user={user} disabled={pending} onSave={(q) => change(q)} onPurge={() => setPurge(true)} />

      <AlertDialog open={purge} onOpenChange={setPurge}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Trash2 className="size-5" aria-hidden />
            </span>
            <AlertDialogTitle>
              ¿Borramos {user.documents === 1 ? "la factura" : `las ${user.documents} facturas`} de {name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Se van los archivos, las imágenes de página, lo extraído y lo corregido. No se puede
              deshacer. Su cuenta sigue con acceso y su cupo vuelve a cero; el gasto ya hecho queda
              en el historial.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Mejor no</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={purgeAll}
            >
              Borrar todo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <UserX className="size-5" aria-hidden />
            </span>
            <AlertDialogTitle>¿Le quitamos el acceso a {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Deja de poder entrar desde su siguiente clic, aunque tenga DocuFlow abierto. Lo que
              corrigió queda como está, y le puedes devolver el acceso con el mismo interruptor.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Mejor no</AlertDialogCancel>
            <AlertDialogAction onClick={() => change({ is_active: false })}>Quitar acceso</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.li>
  );
}

/**
 * Cuanto puede gastar esta persona: facturas en total y preguntas por dia.
 * Vacio = el valor por defecto de su rol, que cambia con la configuracion.
 */
function Quotas({
  user,
  disabled,
  onSave,
  onPurge,
}: {
  user: AdminUser;
  disabled: boolean;
  onSave: (changes: QuotaChanges) => void;
  onPurge: () => void;
}) {
  const still = useReducedMotion();
  const [editing, setEditing] = useState(false);
  const [docs, setDocs] = useState("");
  const [chat, setChat] = useState("");

  function open() {
    setDocs(user.max_documents_custom && user.max_documents != null ? String(user.max_documents) : "");
    setChat(user.chat_per_day_custom ? String(user.chat_per_day) : "");
    setEditing(true);
  }

  const parse = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.floor(Number(v))));
  const valid = [docs, chat].every((v) => v.trim() === "" || Number.isFinite(Number(v)));

  const limit = user.max_documents;
  const pct = limit ? Math.min(100, (user.documents / limit) * 100) : 0;
  const full = limit != null && user.documents >= limit;

  return (
    <div className="rounded-xl bg-muted/50 p-3">
      <div className="flex items-center gap-3 text-xs">
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <FileStack className="size-3.5" aria-hidden />
            Facturas
            <span className={cn("figure ml-auto font-medium whitespace-nowrap", full ? "text-atencion-tinta" : "text-foreground")}>
              {user.documents}
              {limit != null ? ` / ${limit}` : " · sin tope"}
            </span>
          </span>
          {limit != null && (
            <span className="h-1 overflow-hidden rounded-full bg-foreground/8">
              <motion.span
                initial={still ? false : { width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                className={cn("block h-full rounded-full", full ? "bg-resaltador" : "bg-primary")}
              />
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground" title="Preguntas al chat por día">
          <Gauge className="size-3.5" aria-hidden />
          <span className="figure font-medium text-foreground">{user.chat_per_day}</span>/día
        </span>
        {!editing && (
          <span className="flex shrink-0 items-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={disabled}
              onClick={open}
            >
              Cupos
            </Button>
            {user.documents > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={disabled}
                onClick={onPurge}
                aria-label={`Borrar las facturas de ${user.email}`}
                title="Vaciar su espacio"
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </span>
        )}
      </div>
      {user.max_pages != null && !editing && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Hasta {user.max_pages} páginas por archivo
          {!user.max_documents_custom && !user.chat_per_day_custom && " · cupos por defecto"}
        </p>
      )}

      <AnimatePresence initial={false}>
        {editing && (
          <motion.form
            initial={still ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={still ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              onSave({ max_documents: parse(docs), chat_per_day: parse(chat) });
              setEditing(false);
            }}
          >
            <div className="grid grid-cols-2 gap-2 pt-3">
              <label className="space-y-1 text-[11px] text-muted-foreground">
                Facturas en total
                <Input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder={user.role === "admin" ? "Sin tope" : "Por defecto"}
                  value={docs}
                  onChange={(e) => setDocs(e.target.value)}
                  className="figure h-8 bg-background text-sm"
                />
              </label>
              <label className="space-y-1 text-[11px] text-muted-foreground">
                Preguntas por día
                <Input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder="Por defecto"
                  value={chat}
                  onChange={(e) => setChat(e.target.value)}
                  className="figure h-8 bg-background text-sm"
                />
              </label>
            </div>
            <div className="mt-2 flex items-center justify-end gap-1.5">
              <span className="mr-auto text-[11px] text-muted-foreground">Vacío = valor por defecto</span>
              <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" className="h-7 text-xs" disabled={!valid || disabled}>
                Guardar
              </Button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}

function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const still = useReducedMotion();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "justify-end bg-primary" : "justify-start bg-muted-foreground/30",
      )}
    >
      <motion.span
        layout={!still}
        transition={{ type: "spring", stiffness: 600, damping: 32 }}
        className="flex size-5 items-center justify-center rounded-full bg-background shadow-sm"
      >
        {checked ? (
          <UserCheck className="size-3 text-primary" aria-hidden />
        ) : (
          <UserX className="size-3 text-muted-foreground" aria-hidden />
        )}
      </motion.span>
    </button>
  );
}

function StackedAvatars({ users, className }: { users: AdminUser[]; className?: string }) {
  const shown = users.slice(0, 5);
  const rest = users.length - shown.length;
  return (
    <div className={cn("flex items-center -space-x-2", className)}>
      {shown.map((u) => (
        <UserAvatar
          key={u.id}
          name={u.display_name ?? u.email}
          src={u.picture_url}
          role={u.role}
          className="size-8"
        />
      ))}
      {rest > 0 && (
        <span className="figure grid size-8 place-items-center rounded-full border-2 border-background bg-muted text-[10px] font-medium text-muted-foreground">
          +{rest}
        </span>
      )}
    </div>
  );
}

function Empty({ searching }: { searching: boolean }) {
  const still = useReducedMotion();
  return (
    <motion.div
      initial={still ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center"
    >
      <span className="flotar grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
        <Search className="size-5" aria-hidden />
      </span>
      <div>
        <p className="text-sm font-medium">{searching ? "Nadie coincide con eso" : "Todavía no hay nadie más"}</p>
        <p className="text-xs text-muted-foreground">
          {searching ? "Prueba con otro nombre, correo o filtro." : "Autoriza un correo arriba y aparecerá aquí."}
        </p>
      </div>
    </motion.div>
  );
}
