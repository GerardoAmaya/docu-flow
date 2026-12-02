"use client";

/**
 * El idioma de la interfaz, para cualquier componente: `const { t } = useI18n()`.
 *
 * El servidor lee la cookie y pasa el idioma inicial, asi que la primera
 * pintura ya sale en el idioma elegido. Cambiarlo actualiza el estado (todo
 * lo del cliente cambia en el acto), guarda la cookie para la proxima visita
 * y refresca lo que pinta el servidor (el titulo de la pestana, `lang`).
 */
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import { LANG_COOKIE, LOCALE, type Lang } from "./config";
import { en } from "./en";
import { es, type Dictionary } from "./es";

const DICTIONARIES: Record<Lang, Dictionary> = { es, en };

interface I18nValue {
  lang: Lang;
  /** "es-SV" o "en-US", para Intl.NumberFormat / DateTimeFormat. */
  locale: string;
  t: Dictionary;
  setLang: (lang: Lang) => void;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ initialLang, children }: { initialLang: Lang; children: ReactNode }) {
  const router = useRouter();
  const [lang, setLangState] = useState<Lang>(initialLang);

  const setLang = useCallback(
    (next: Lang) => {
      setLangState(next);
      document.documentElement.lang = next;
      document.cookie = `${LANG_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    },
    [router],
  );

  const value = useMemo<I18nValue>(
    () => ({ lang, locale: LOCALE[lang], t: DICTIONARIES[lang], setLang }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n fuera de I18nProvider");
  return value;
}

export { DICTIONARIES };
