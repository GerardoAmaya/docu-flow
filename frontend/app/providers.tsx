"use client";

import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import { useRouter } from "next/navigation";
import { type ReactNode } from "react";

import { AppHeader } from "@/components/AppHeader";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Lang } from "@/lib/i18n/config";
import { I18nProvider } from "@/lib/i18n";
import { RequireSession, SessionProvider } from "@/lib/session";

export function Providers({ lang, children }: { lang: Lang; children: ReactNode }) {
  const router = useRouter();
  return (
    <I18nProvider initialLang={lang}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
        {/* Una sola vez para toda la app: con "reducir movimiento" pedido en el
            sistema, motion apaga transformaciones y deja solo opacidad. */}
        <MotionConfig reducedMotion="user">
          <TooltipProvider delayDuration={200}>
            <SessionProvider>
              <AppHeader onOpenAdmin={() => router.push("/admin")} />
              <RequireSession>{children}</RequireSession>
              <Toaster position="top-center" richColors closeButton />
            </SessionProvider>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>
    </I18nProvider>
  );
}
