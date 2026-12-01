"use client";

/**
 * Borrar una factura, de quien sea. Solo administracion lo ve, y la API lo
 * vuelve a exigir. Pide confirmacion porque no se puede deshacer.
 */
import { LoaderCircle, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { api, bytes } from "@/lib/api";

export function DeleteDocument({ id, filename }: { id: string; filename: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  async function remove() {
    setPending(true);
    try {
      const r = await api.deleteDocument(id);
      toast.success("Factura borrada", {
        description: `${filename} · se liberaron ${bytes(r.freed_bytes)}.`,
      });
      router.push("/");
    } catch (err) {
      toast.error("No se pudo borrar", {
        description: err instanceof Error ? err.message : String(err),
      });
      setPending(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        onClick={() => setOpen(true)}
        disabled={pending}
      >
        {pending ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
        Borrar
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Trash2 className="size-5" aria-hidden />
            </span>
            <AlertDialogTitle>¿Borramos {filename}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se van el archivo, sus páginas, lo extraído y lo corregido, y deja de aparecer en el
              asistente. No se puede deshacer. El gasto que ya generó queda en el historial.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Mejor no</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={remove}>
              Borrar factura
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
