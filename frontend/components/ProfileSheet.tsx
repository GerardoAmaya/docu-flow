"use client";

/**
 * Mi perfil: quien soy y cuanto me queda.
 *
 * Idea del perfil de Smart Report, con lo que aqui importa: los cupos. Quien
 * prueba DocuFlow con sus facturas tiene que saber cuantas le quedan antes de
 * toparse con el limite, no despues.
 *
 * Correo y rol se muestran pero no se editan: el correo lo dice Google y el
 * rol lo da administracion.
 */
import { FileStack, Mail, MessageSquareText, ShieldCheck, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { UserAvatar } from "@/components/UserAvatar";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ROLE_LABEL, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

export function ProfileSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { profile, isDemo } = useSession();
  const still = useReducedMotion();
  if (!profile) return null;
  const upload = profile.upload_quota;
  const chat = profile.chat_quota;
  const name = profile.display_name ?? (isDemo ? "Visitante demo" : profile.email.split("@")[0]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Mi perfil</SheetTitle>
          <SheetDescription>Tu cuenta y tus cupos en DocuFlow.</SheetDescription>
        </SheetHeader>

        <div className="relative overflow-hidden border-b px-6 pt-10 pb-6">
          <span
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(120%_120%_at_0%_0%,color-mix(in_oklab,var(--primary)_18%,transparent),transparent_60%),radial-gradient(90%_90%_at_100%_100%,color-mix(in_oklab,var(--resaltador)_22%,transparent),transparent_60%)]"
          />
          <motion.div
            initial={still ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative flex items-center gap-4"
          >
            <UserAvatar
              name={profile.display_name ?? profile.email}
              src={profile.picture_url}
              role={profile.role}
              className="size-16"
            />
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{name}</p>
              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary ring-1 ring-primary/25">
                <ShieldCheck className="size-3" aria-hidden />
                {ROLE_LABEL[profile.role]}
              </span>
            </div>
          </motion.div>
        </div>

        <div className="space-y-5 overflow-y-auto px-6 py-6">
          {!isDemo && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Mail className="size-4" aria-hidden />
              {profile.email}
            </p>
          )}

          <section className="space-y-3" aria-label="Tus cupos">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Tus cupos
            </h3>
            <Meter
              icon={MessageSquareText}
              label="Preguntas al asistente hoy"
              used={chat.used}
              limit={chat.limit}
              note="Se renuevan a medianoche."
              index={0}
            />
            {upload && (
              <Meter
                icon={FileStack}
                label="Facturas subidas"
                used={upload.used}
                limit={upload.limit}
                note={
                  upload.max_pages != null
                    ? `Hasta ${upload.max_pages} páginas y ${upload.max_upload_mb} MB por archivo.`
                    : `Hasta ${upload.max_upload_mb} MB por archivo.`
                }
                index={1}
              />
            )}
            {isDemo && (
              <p className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
                En el demo se explora: no se suben facturas y las correcciones no se guardan. Con
                una cuenta completa tendrías tu propio espacio.
              </p>
            )}
          </section>

          {profile.role === "reviewer" && (
            <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
              Tu espacio es privado: solo tú y administración ven las facturas que subes. Si
              necesitas más cupo, pídelo a quien administra DocuFlow.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Meter({
  icon: Icon,
  label,
  used,
  limit,
  note,
  index,
}: {
  icon: LucideIcon;
  label: string;
  used: number;
  limit: number | null;
  note: string;
  index: number;
}) {
  const still = useReducedMotion();
  const pct = limit ? Math.min(100, (used / limit) * 100) : 0;
  const full = limit != null && used >= limit;
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-sm">
        <Icon className="size-4 text-primary" aria-hidden />
        <span className="font-medium">{label}</span>
        <span className={cn("figure ml-auto text-sm", full ? "text-atencion-tinta" : "text-muted-foreground")}>
          <span className="font-semibold text-foreground">{used}</span>
          {limit != null ? ` / ${limit}` : " · sin tope"}
        </span>
      </div>
      {limit != null && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/8">
          <motion.div
            initial={still ? false : { width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.8, delay: still ? 0 : 0.1 + index * 0.08, ease: [0.16, 1, 0.3, 1] }}
            className={cn("h-full rounded-full", full ? "bg-resaltador" : "bg-primary")}
          />
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
