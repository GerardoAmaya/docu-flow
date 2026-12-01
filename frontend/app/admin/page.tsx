"use client";

/**
 * Administracion: personas y bitacora, en una pagina propia.
 *
 * Antes era un panel lateral escondido en el menu del avatar; con cupos,
 * borrado y la bitacora ya no cabia ni se encontraba. La pestaña activa va
 * en la URL (?tab=actividad) para que recargar no la pierda.
 *
 * Solo admin. La API vuelve a comprobarlo en cada llamada: esto solo evita
 * mostrar una pantalla que responderia 403 en todo.
 */
import { Activity, ShieldCheck, UsersRound, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { ActivityFeed } from "@/components/admin/ActivityFeed";
import { PeopleSection } from "@/components/admin/People";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

type Tab = "personas" | "actividad";

const TABS: { value: Tab; label: string; icon: LucideIcon; hint: string }[] = [
  {
    value: "personas",
    label: "Personas",
    icon: UsersRound,
    hint: "Quién entra, con qué rol y cuánto puede subir y preguntar.",
  },
  {
    value: "actividad",
    label: "Actividad",
    icon: Activity,
    hint: "Lo que pasó en DocuFlow, de todos, lo más reciente arriba.",
  },
];

export default function AdminPage() {
  return (
    <Suspense>
      <Admin />
    </Suspense>
  );
}

function Admin() {
  const { can } = useSession();
  const still = useReducedMotion();
  const params = useSearchParams();
  const router = useRouter();
  const tab: Tab = params.get("tab") === "actividad" ? "actividad" : "personas";
  const current = TABS.find((t) => t.value === tab)!;

  if (!can("manage_users")) {
    return (
      <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
          <ShieldCheck className="size-5" aria-hidden />
        </span>
        <h1 className="text-lg font-semibold">Solo administración</h1>
        <p className="text-sm text-muted-foreground">
          Esta sección es para quien administra DocuFlow. Tus facturas siguen donde siempre.
        </p>
        <Link href="/" className="text-sm font-medium text-primary hover:underline">
          Volver a mis facturas
        </Link>
      </main>
    );
  }

  return (
    <main className="pagina-entra relative isolate mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-6">
      <div
        aria-hidden
        className="renglones pointer-events-none absolute top-0 left-1/2 -z-10 h-72 w-screen -translate-x-1/2 [mask-image:linear-gradient(to_bottom,#000,transparent)]"
      />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <ShieldCheck className="size-3.5 text-primary" aria-hidden />
            Solo tú y otros admins ven esto
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Administración</h1>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={tab}
              initial={still ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={still ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="mt-2 max-w-xl text-pretty text-muted-foreground"
            >
              {current.hint}
            </motion.p>
          </AnimatePresence>
        </div>

        <div role="tablist" aria-label="Secciones de administración" className="flex rounded-full border bg-card/70 p-1 backdrop-blur">
          {TABS.map((t) => {
            const active = t.value === tab;
            const Icon = t.icon;
            return (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => router.replace(t.value === "personas" ? "/admin" : `/admin?tab=${t.value}`, { scroll: false })}
                className={cn(
                  "relative inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="admin-tab"
                    className="absolute inset-0 rounded-full bg-primary shadow-sm"
                    transition={still ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 36 }}
                  />
                )}
                <Icon className="relative size-4" aria-hidden />
                <span className="relative">{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.section
          key={tab}
          initial={still ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={still ? undefined : { opacity: 0, y: -6 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="mt-8"
        >
          {tab === "personas" ? <PeopleSection /> : <ActivityFeed />}
        </motion.section>
      </AnimatePresence>
    </main>
  );
}
