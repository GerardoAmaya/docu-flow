"use client";

/**
 * Descarga el Excel de las facturas (ver backend/app/services/export.py).
 *
 * Con fetch y no con un enlace directo: asi se ve que esta trabajando y, si
 * falla, se dice por que en vez de bajar un archivo con un error adentro.
 */
import { FileSpreadsheet, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function ExportButton({ className, disabled }: { className?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const { t } = useI18n();

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/invoices/export.xlsx`, { credentials: "include" });
      if (!res.ok) throw new Error(res.status === 401 ? t.exportExcel.expired : `Error ${res.status}`);
      const blob = await res.blob();
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ??
        "docuflow-facturas.xlsx";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(t.exportExcel.done, { description: name });
    } catch (err) {
      toast.error(t.exportExcel.failed, {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      className={cn("h-8 gap-1.5", className)}
      disabled={busy || disabled}
      onClick={download}
      title={t.exportExcel.title}
    >
      {busy ? (
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <FileSpreadsheet className="size-3.5 text-verificado" aria-hidden />
      )}
      {busy ? t.exportExcel.busy : t.exportExcel.button}
    </Button>
  );
}
