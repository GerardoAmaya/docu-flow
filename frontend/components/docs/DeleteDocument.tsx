"use client";

/**
 * Borrar una factura. Administracion borra la de cualquiera; un revisor, solo
 * las suyas. La API lo vuelve a exigir. Pide confirmacion porque no se puede
 * deshacer.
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
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";

export function DeleteDocument({
  id,
  filename,
  freesQuota = false,
}: {
  id: string;
  filename: string;
  freesQuota?: boolean;
}) {
  const router = useRouter();
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const { t } = useI18n();

  async function remove() {
    setPending(true);
    try {
      const r = await api.deleteDocument(id);
      toast.success(t.deleteDoc.done, {
        description: freesQuota
          ? t.deleteDoc.doneQuota(filename)
          : t.deleteDoc.doneBytes(filename, bytes(r.freed_bytes)),
      });
      refresh(); // el cupo de facturas cambio
      router.push("/");
    } catch (err) {
      toast.error(t.deleteDoc.failed, {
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
        {t.deleteDoc.button}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Trash2 className="size-5" aria-hidden />
            </span>
            <AlertDialogTitle>{t.deleteDoc.title(filename)}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.deleteDoc.body}
              {freesQuota ? t.deleteDoc.freesQuota : t.deleteDoc.keepsHistory}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.deleteDoc.cancel}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={remove}>
              {t.deleteDoc.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
