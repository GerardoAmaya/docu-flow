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

export const CATEGORIES: CategoryMeta[] = [
  { key: "alimentos", label: "Alimentos y supermercado", icon: ShoppingCart, color: "var(--cat-alimentos)" },
  { key: "combustible", label: "Combustible y transporte", icon: Fuel, color: "var(--cat-combustible)" },
  { key: "servicios", label: "Servicios básicos", icon: PlugZap, color: "var(--cat-servicios)" },
  { key: "salud", label: "Salud y farmacia", icon: HeartPulse, color: "var(--cat-salud)" },
  { key: "oficina", label: "Oficina y papelería", icon: Paperclip, color: "var(--cat-oficina)" },
  { key: "mantenimiento", label: "Ferretería y mantenimiento", icon: Wrench, color: "var(--cat-mantenimiento)" },
  { key: "tecnologia", label: "Tecnología", icon: Laptop, color: "var(--cat-tecnologia)" },
  { key: "restaurantes", label: "Restaurantes y café", icon: UtensilsCrossed, color: "var(--cat-restaurantes)" },
  { key: "profesionales", label: "Servicios profesionales", icon: Briefcase, color: "var(--cat-profesionales)" },
  { key: "hogar", label: "Hogar y tiendas", icon: Sofa, color: "var(--cat-hogar)" },
  { key: "otros", label: "Otros", icon: Shapes, color: "var(--cat-otros)" },
];

const UNCATEGORIZED_META: CategoryMeta = {
  key: UNCATEGORIZED,
  label: "Sin clasificar",
  icon: CircleDashed,
  color: "var(--cat-sin-categoria)",
};

const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

/**
 * Como se ve una categoria. Una clave que el cliente no conoce (el servidor
 * agrego una nueva) no rompe nada: se muestra con la etiqueta que mande la
 * API y el aspecto de "Otros".
 */
export function categoryMeta(key: string | null | undefined, label?: string | null): CategoryMeta {
  if (!key || key === UNCATEGORIZED) return UNCATEGORIZED_META;
  const known = BY_KEY.get(key);
  if (known) return known;
  return { ...BY_KEY.get("otros")!, key, label: label ?? key };
}
