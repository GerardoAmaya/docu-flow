"use client";

/**
 * La categoria de gasto de una factura, como pastilla. Quien puede corregir
 * la toca y elige otra; el cambio se ve al instante y, si la API lo rechaza,
 * vuelve al valor anterior. En el demo se simula igual que corregir un campo.
 */
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { categoryList, categoryMeta } from "@/lib/categories";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function CategoryChip({
  category,
  label,
  className,
  compact = false,
  iconOnlyOnPhone = false,
  children,
}: {
  category: string | null | undefined;
  label?: string | null;
  className?: string;
  compact?: boolean;
  // En el telefono, solo el icono: la etiqueta queda en el title.
  iconOnlyOnPhone?: boolean;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const meta = categoryMeta(category, t.categories, label);
  return (
    <span
      title={iconOnlyOnPhone ? meta.label : undefined}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 rounded-full font-medium",
        compact ? "px-1.5 py-px text-[11px]" : "px-2.5 py-1 text-xs",
        className,
      )}
      style={{
        color: `color-mix(in oklab, ${meta.color} 78%, var(--foreground))`,
        background: `color-mix(in oklab, ${meta.color} 13%, transparent)`,
      }}
    >
      <meta.icon className={cn("shrink-0", compact ? "size-3" : "size-3.5")} aria-hidden />
      <span className={cn("truncate", iconOnlyOnPhone && "sr-only sm:not-sr-only")}>
        {meta.label}
      </span>
      {children}
    </span>
  );
}

export function CategoryPicker({
  documentId,
  category,
  label,
  editable,
  simulated,
  onChange,
}: {
  documentId: string;
  category: string | null;
  label: string | null;
  editable: boolean;
  simulated: boolean;
  onChange: (category: string | null, label: string | null) => void;
}) {
  const [saving, setSaving] = useState(false);
  const { t } = useI18n();

  if (!editable) return <CategoryChip category={category} label={label} />;

  async function choose(next: string) {
    if (next === category) return;
    const meta = categoryMeta(next, t.categories);
    const before = { category, label };
    // Optimista: la pastilla cambia ya; si falla, vuelve.
    onChange(next, meta.label);
    if (simulated) {
      toast.success(t.categoryPicker.simulated, { description: t.categoryPicker.simulatedNote });
      return;
    }
    setSaving(true);
    try {
      const saved = await api.setCategory(documentId, next);
      onChange(saved.category, saved.category_label);
      toast.success(t.categoryPicker.saved, {
        description: categoryMeta(saved.category, t.categories, saved.category_label).label,
      });
    } catch (err) {
      onChange(before.category, before.label);
      toast.error(t.categoryPicker.failed, {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={saving}
        aria-label={t.categoryPicker.aria(categoryMeta(category, t.categories, label).label)}
        className="group inline-flex items-center rounded-full transition-[filter] outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:hover:brightness-125"
      >
        <CategoryChip category={category} label={label} className="pr-2">
          <ChevronDown
            className="size-3.5 shrink-0 opacity-70 transition-transform group-data-[state=open]:rotate-180"
            aria-hidden
          />
        </CategoryChip>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t.categoryPicker.menuTitle}
          {simulated && t.categoryPicker.simulatedSuffix}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={category ?? ""} onValueChange={choose}>
          {categoryList(t.categories).map((c) => (
            <DropdownMenuRadioItem key={c.key} value={c.key} className="gap-2">
              <span
                className="grid size-6 place-items-center rounded-md"
                style={{ color: c.color, background: `color-mix(in oklab, ${c.color} 14%, transparent)` }}
              >
                <c.icon className="size-3.5" aria-hidden />
              </span>
              {c.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
