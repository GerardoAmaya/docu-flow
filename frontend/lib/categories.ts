// Categorias de gasto. La lista es fija y la decide el servidor; aqui solo
// vive como se ven: etiqueta, icono y color (los colores salen de
// globals.css para que cambien con el tema).
import {
  Briefcase,
  CircleDashed,
  Fuel,
  HeartPulse,
  Laptop,
  Paperclip,
  PlugZap,
  Shapes,
  ShoppingCart,
  Sofa,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type CategoryKey =
  | "alimentos"
  | "combustible"
  | "servicios"
  | "salud"
  | "oficina"
  | "mantenimiento"
  | "tecnologia"
  | "restaurantes"
  | "profesionales"
  | "hogar"
  | "otros";

/** Solo en el panel: facturas que todavia no tienen categoria. */
export const UNCATEGORIZED = "sin_categoria";

export interface CategoryMeta {
  key: string;
  label: string;
  icon: LucideIcon;
  color: string;
}

type CategoryStyle = Omit<CategoryMeta, "label">;

// El nombre de cada una esta en el diccionario (`t.categories`), por idioma.
const STYLES: CategoryStyle[] = [
  { key: "alimentos", icon: ShoppingCart, color: "var(--cat-alimentos)" },
  { key: "combustible", icon: Fuel, color: "var(--cat-combustible)" },
  { key: "servicios", icon: PlugZap, color: "var(--cat-servicios)" },
  { key: "salud", icon: HeartPulse, color: "var(--cat-salud)" },
  { key: "oficina", icon: Paperclip, color: "var(--cat-oficina)" },
  { key: "mantenimiento", icon: Wrench, color: "var(--cat-mantenimiento)" },
  { key: "tecnologia", icon: Laptop, color: "var(--cat-tecnologia)" },
  { key: "restaurantes", icon: UtensilsCrossed, color: "var(--cat-restaurantes)" },
  { key: "profesionales", icon: Briefcase, color: "var(--cat-profesionales)" },
  { key: "hogar", icon: Sofa, color: "var(--cat-hogar)" },
  { key: "otros", icon: Shapes, color: "var(--cat-otros)" },
];

const UNCATEGORIZED_STYLE: CategoryStyle = {
  key: UNCATEGORIZED,
  icon: CircleDashed,
  color: "var(--cat-sin-categoria)",
};

const BY_KEY = new Map(STYLES.map((c) => [c.key, c]));

/** Nombres de categoria por clave, en el idioma actual (`t.categories`). */
export type CategoryNames = Record<string, string>;

export function categoryList(names: CategoryNames): CategoryMeta[] {
  return STYLES.map((c) => ({ ...c, label: names[c.key] ?? c.key }));
}

/**
 * Como se ve una categoria. El nombre sale del diccionario: la API lo manda en
 * espanol, y solo se usa para una clave que el cliente no conoce (el servidor
 * agrego una nueva), que se muestra con el aspecto de "Otros".
 */
export function categoryMeta(
  key: string | null | undefined,
  names: CategoryNames,
  serverLabel?: string | null,
): CategoryMeta {
  if (!key || key === UNCATEGORIZED) return { ...UNCATEGORIZED_STYLE, label: names[UNCATEGORIZED] };
  const known = BY_KEY.get(key);
  if (known) return { ...known, label: names[key] ?? serverLabel ?? key };
  return { ...BY_KEY.get("otros")!, key, label: serverLabel ?? key };
}
