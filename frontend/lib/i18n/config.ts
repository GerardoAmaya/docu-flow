/**
 * Idiomas de la interfaz. Las facturas no se traducen (son documentos de El
 * Salvador); lo que cambia es todo lo que dice la app alrededor de ellas.
 *
 * El idioma vive en una cookie y no en la URL: los enlaces no cambian, y el
 * servidor lo lee para pintar la pagina ya en el idioma correcto, sin un
 * parpadeo en espanol antes de hidratar.
 */
export const LANGS = ["es", "en"] as const;
export type Lang = (typeof LANGS)[number];

export const DEFAULT_LANG: Lang = "es";
export const LANG_COOKIE = "docuflow_lang";

/** Para Intl: fechas, montos y nombres de dias en el formato de cada idioma. */
export const LOCALE: Record<Lang, string> = { es: "es-SV", en: "en-US" };

export function parseLang(value: string | null | undefined): Lang {
  return value === "en" ? "en" : DEFAULT_LANG;
}

/**
 * Para texto que se arma fuera de React (p. ej. un error en lib/api.ts): el
 * idioma de la pagina sale de <html lang>, que pone el servidor y actualiza
 * el selector.
 */
export function pageText(es: string, en: string): string {
  return typeof document !== "undefined" && document.documentElement.lang === "en" ? en : es;
}
