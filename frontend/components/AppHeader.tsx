"use client";

/**
 * Encabezado de las pantallas con sesion.
 *
 * Vidrio sobre el contenido al hacer scroll, una pildora que se desliza bajo
 * la seccion activa y el menu del avatar. En la entrada no se muestra.
 */
import { Languages, LogOut, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { LogoMark, Wordmark } from "@/components/brand/Logo";
import { LangToggle } from "@/components/LangToggle";
import { ProfileSheet } from "@/components/ProfileSheet";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UserAvatar } from "@/components/UserAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { LANDING_PATH, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

// La seccion de IA se distingue a primera vista: destellos y el degradado
// de la marca en "IA", para que no parezca un formulario mas.
const NAV = [
  { href: "/", key: "invoices", ai: false },
  { href: "/panel", key: "panel", ai: false },
  { href: "/chat", key: "assistant", ai: true },
] as const;

export function AppHeader({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const pathname = usePathname();
  const { profile, can, isDemo, logout } = useSession();
  const { t, lang, setLang } = useI18n();
  const [scrolled, setScrolled] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // La entrada y la bienvenida traen su propia cabecera.
  if (pathname === "/entrar" || pathname === LANDING_PATH || !profile) return null;

  // Administracion va en la barra para que se encuentre; en telefono, solo
  // en el menu del avatar, donde no compite por espacio.
  const nav: { href: string; key: keyof typeof t.header.nav; ai: boolean; desktopOnly?: boolean }[] = can(
    "manage_users",
  )
    ? [...NAV, { href: "/admin", key: "admin", ai: false, desktopOnly: true }]
    : [...NAV];
  const active = nav.find((item) =>
    item.href === "/" ? pathname === "/" || pathname.startsWith("/documents") : pathname.startsWith(item.href),
  )?.href;

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b border-transparent transition-[background-color,border-color,backdrop-filter] duration-300",
        scrolled && "border-border bg-background/70 backdrop-blur-xl",
      )}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:gap-6 sm:px-6">
        <Link href="/" aria-label={t.common.homeAria} className="shrink-0">
          {/* En telefono solo el sello: con tres secciones no cabe el nombre. */}
          <LogoMark className="size-7 sm:hidden" />
          <Wordmark className="hidden sm:inline-flex" />
        </Link>

        <nav className="-mx-1 flex min-w-0 items-center gap-0.5 overflow-x-auto px-1 text-sm [scrollbar-width:none] sm:gap-1">
          {nav.map((item) => {
            const isActive = active === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "group relative shrink-0 rounded-full px-2 py-1.5 whitespace-nowrap transition-colors sm:px-3",
                  item.desktopOnly && "hidden md:block",
                  isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="nav-pill"
                    transition={{ type: "spring", stiffness: 500, damping: 36 }}
                    className="absolute inset-0 -z-10 rounded-full bg-secondary ring-1 ring-border"
                  />
                )}
                {item.ai ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles
                      className={cn(
                        "hidden size-3.5 transition-colors sm:block",
                        isActive ? "text-[var(--indigo)]" : "text-primary/70 group-hover:text-primary",
                      )}
                      aria-hidden
                    />
                    {/* En ingles el "AI" va delante y la barra no cabe en un telefono
                        ("Dashboard" es mas largo que "Panel"): ahi se omite. */}
                    {t.common.aiFirst && (
                      <span className="texto-degradado hidden font-semibold sm:inline">{t.common.ai}</span>
                    )}
                    {t.header.nav[item.key]}
                    {!t.common.aiFirst && <span className="texto-degradado font-semibold">{t.common.ai}</span>}
                  </span>
                ) : (
                  t.header.nav[item.key]
                )}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {isDemo && (
            <span className="hidden items-center gap-1.5 rounded-full bg-resaltador/30 px-2.5 py-1 text-xs font-medium text-atencion-tinta sm:inline-flex">
              <span className="size-1.5 rounded-full bg-atencion-tinta" />
              {t.common.demoMode}
            </span>
          )}
          <LangToggle className="hidden sm:flex" />
          <ThemeToggle />

          {/* modal={false}: con el menu modal, abrir Mi perfil desde una de sus
              opciones dejaba la pagina sin recibir clics al cerrarlo (lo mismo
              que se vio en Smart Report). */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              aria-label={t.header.accountMenu}
              className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <UserAvatar
                name={profile.display_name ?? profile.email}
                src={profile.picture_url}
                role={profile.role}
                className="size-8"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="font-normal">
                <p className="truncate text-sm font-medium">
                  {profile.display_name ?? (isDemo ? t.common.demoVisitor : profile.email)}
                </p>
                {!isDemo && (
                  <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">{t.common.roles[profile.role]}</p>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setProfileOpen(true)}>
                <UserRound className="size-4" />
                {t.header.myProfile}
              </DropdownMenuItem>
              {can("manage_users") && (
                <DropdownMenuItem onSelect={onOpenAdmin}>
                  <ShieldCheck className="size-4" />
                  {t.header.administration}
                </DropdownMenuItem>
              )}
              {/* En el telefono el ES | EN de la barra no cabe: va aqui. */}
              <DropdownMenuItem className="sm:hidden" onSelect={() => setLang(lang === "es" ? "en" : "es")}>
                <Languages className="size-4" />
                {t.lang.switchTo}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => logout()}>
                <LogOut className="size-4" />
                {t.header.logout}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ProfileSheet open={profileOpen} onOpenChange={setProfileOpen} />
        </div>
      </div>
    </header>
  );
}
