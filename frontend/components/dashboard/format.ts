// Formatos del Panel. Los numeros salen igual en es-SV y en-US (1,234.56),
// asi que esos usan es-SV fijo; lo que cambia con el idioma (nombres de mes,
// el sufijo "k"/"K") recibe el locale de `useI18n()`.

const LOCALE = "es-SV";

export function money(value: number, currency = "USD", decimals = 2): string {
  try {
    return value.toLocaleString(LOCALE, {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } catch {
    // Una moneda mal leida por el OCR ("US$") no debe romper el panel.
    return `$${value.toLocaleString(LOCALE, { maximumFractionDigits: decimals })}`;
  }
}

/** $12.3 k: para ejes, donde no cabe el numero entero. */
export function compactMoney(value: number, locale: string): string {
  return "$" + value.toLocaleString(locale, { notation: "compact", maximumFractionDigits: 1 });
}

export function integer(value: number): string {
  return value.toLocaleString(LOCALE, { maximumFractionDigits: 0 });
}

export function percent(value: number, decimals = 0): string {
  return `${(value * 100).toLocaleString(LOCALE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}\u202F%`;
}

function monthDate(month: string): Date {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1);
}

/** "2026-03" -> "mar 26" / "Mar 26". */
export function shortMonth(month: string, locale: string): string {
  return monthDate(month)
    .toLocaleDateString(locale, { month: "short", year: "2-digit" })
    .replace(".", "");
}

/** "2026-03" -> "marzo de 2026" / "March 2026". */
export function longMonth(month: string, locale: string): string {
  return monthDate(month).toLocaleDateString(locale, { month: "long", year: "numeric" });
}

export function duration(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${(seconds / 60).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} min`;
  return `${(seconds / 3600).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} h`;
}

/** Quita la razon social para que el nombre quepa en un eje. */
export function shortVendor(name: string, max = 22): string {
  const clean = name
    .replace(/,?\s*S\.?\s*A\.?(\s*de\s*C\.?\s*V\.?)?\s*$/i, "")
    .replace(/,?\s*S\.?\s*de\s*R\.?\s*L\.?.*$/i, "")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** Cambio relativo; null si no hay base con que comparar. */
export function change(current: number, previous: number): number | null {
  if (!previous) return null;
  return (current - previous) / previous;
}
