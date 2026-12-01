"use client";

import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import { useState, type ReactNode } from "react";

import { AdminPanel } from "@/components/admin/AdminPanel";
import { AppHeader } from "@/components/AppHeader";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RequireSession, SessionProvider } from "@/lib/session";

export function Providers({ children }: { children: ReactNode }) {
  const [adminOpen, setAdminOpen] = useState(false);
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
      {/* Una sola vez para toda la app: con "reducir movimiento" pedido en el
          sistema, motion apaga transformaciones y deja solo opacidad. */}
      <MotionConfig reducedMotion="user">
        <TooltipProvider delayDuration={200}>
          <SessionProvider>
            <AppHeader onOpenAdmin={() => setAdminOpen(true)} />
            <RequireSession>{children}</RequireSession>
            <AdminPanel open={adminOpen} onOpenChange={setAdminOpen} />
            <Toaster position="top-center" richColors closeButton />
          </SessionProvider>
        </TooltipProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
