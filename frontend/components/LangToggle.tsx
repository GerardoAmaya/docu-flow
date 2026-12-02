"use client";

/**
 * ES | EN, al lado del tema. Dos botones visibles y no un menu: con solo dos
 * idiomas, se ve de un vistazo cual esta puesto y el otro esta a un clic.
 */
import { LANGS } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function LangToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t.lang.label}
      className={cn("flex h-8 items-center rounded-full border bg-background/60 p-0.5 text-[11px] font-semibold", className)}
    >
      {LANGS.map((code) => {
        const active = code === lang;
        return (
          <button
            key={code}
            type="button"
            lang={code}
            aria-pressed={active}
            aria-label={active ? undefined : t.lang.switchTo}
            onClick={() => !active && setLang(code)}
            className={cn(
              "h-full rounded-full px-2 tracking-wide uppercase transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-secondary text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {code}
          </button>
        );
      })}
    </div>
  );
}
