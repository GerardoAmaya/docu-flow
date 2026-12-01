"use client";

/**
 * Encabezado de las pantallas con sesion.
 *
 * Vidrio sobre el contenido al hacer scroll, una pildora que se desliza bajo
 * la seccion activa y el menu del avatar. En la entrada no se muestra.
 */
import { LogOut, Sparkles, Users } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { Wordmark } from "@/components/brand/Logo";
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
import { ROLE_LABEL, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Facturas", ai: false },
  // La seccion de IA se distingue a primera vista: destellos y el degradado
  // de la marca en "IA", para que no parezca un formulario mas.
  { href: "/chat", label: "Asistente", ai: true },
];

export function AppHeader({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const pathname = usePathname();
  const { profile, can, isDemo, logout } = useSession();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (pathname === "/entrar" || !profile) return null;

  const active = NAV.find((item) =>
    item.href === "/" ? pathname === "/" || pathname.startsWith("/documents") : pathname.startsWith(item.href),
  )?.href;

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b border-transparent transition-[background-color,border-color,backdrop-filter] duration-300",
        scrolled && "border-border bg-background/70 backdrop-blur-xl",
      )}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" aria-label="DocuFlow, inicio" className="shrink-0">
          <Wordmark />
        </Link>

        <nav className="flex items-center gap-1 text-sm">
          {NAV.map((item) => {
            const isActive = active === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "group relative rounded-full px-3 py-1.5 transition-colors",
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
                        "size-3.5 transition-colors",
                        isActive ? "text-[var(--indigo)]" : "text-primary/70 group-hover:text-primary",
                      )}
                      aria-hidden
                    />
                    {item.label}
                    <span className="texto-degradado font-semibold">IA</span>
                  </span>
                ) : (
                  item.label
                )}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          {isDemo && (
            <span className="hidden items-center gap-1.5 rounded-full bg-resaltador/30 px-2.5 py-1 text-xs font-medium text-atencion-tinta sm:inline-flex">
              <span className="size-1.5 rounded-full bg-atencion-tinta" />
              Modo demo
            </span>
          )}
          <ThemeToggle />

          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Menú de la cuenta"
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
                  {profile.display_name ?? (isDemo ? "Visitante demo" : profile.email)}
                </p>
                {!isDemo && (
                  <p className="truncate text-xs text-muted-foreground">{profile.email}</p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">{ROLE_LABEL[profile.role]}</p>
              </DropdownMenuLabel>
              {can("manage_users") && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onOpenAdmin}>
                    <Users className="size-4" />
                    Usuarios y consumo
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => logout()}>
                <LogOut className="size-4" />
                Salir
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
