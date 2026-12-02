import { cookies } from "next/headers";

import { LANG_COOKIE, parseLang, type Lang } from "./config";
import { en } from "./en";
import { es, type Dictionary } from "./es";

/** El idioma de esta peticion, para el layout y los metadatos. */
export async function getLang(): Promise<Lang> {
  return parseLang((await cookies()).get(LANG_COOKIE)?.value);
}

export async function getDictionary(): Promise<{ lang: Lang; t: Dictionary }> {
  const lang = await getLang();
  return { lang, t: lang === "en" ? en : es };
}
