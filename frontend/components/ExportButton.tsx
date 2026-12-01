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
import { cn } from "@/lib/utils";

export function ExportButton({ className, disabled }: { className?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/invoices/export.xlsx`, { credentials: "include" });
      if (!res.ok) throw new Error(res.status === 401 ? "Tu sesión venció." : `Error ${res.status}`);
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
      toast.success("Excel descargado", { description: name });
    } catch (err) {
      toast.error("No se pudo generar el Excel", {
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
      title="Descargar todas tus facturas en Excel, con resumen y gráficos"
    >
      {busy ? (
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <FileSpreadsheet className="size-3.5 text-verificado" aria-hidden />
      )}
      {busy ? "Generando…" : "Exportar a Excel"}
    </Button>
  );
}
