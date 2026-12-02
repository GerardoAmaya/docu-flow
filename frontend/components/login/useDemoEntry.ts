"use client";

/**
 * Entrar al demo de un clic. Lo usan la entrada y la bienvenida: la misma
 * llamada, los mismos mensajes, y al terminar se cae en las facturas.
 */
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { ApiError, authApi } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { useSession } from "@/lib/session";

export function useDemoEntry() {
  const router = useRouter();
  const { setProfile } = useSession();
  const { t } = useI18n();
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enterDemo = useCallback(async () => {
    setEntering(true);
    setError(null);
    try {
      setProfile(await authApi.demo());
      router.push("/");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? t.demo.busy
          : t.demo.failed,
      );
      setEntering(false);
    }
  }, [router, setProfile, t]);

  return { enterDemo, entering, error, setError };
}
