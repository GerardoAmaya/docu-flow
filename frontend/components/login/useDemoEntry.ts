"use client";

/**
 * Entrar al demo de un clic. Lo usan la entrada y la bienvenida: la misma
 * llamada, los mismos mensajes, y al terminar se cae en las facturas.
 */
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { ApiError, authApi } from "@/lib/api";
import { useSession } from "@/lib/session";

export function useDemoEntry() {
  const router = useRouter();
  const { setProfile } = useSession();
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
          ? "Mucha gente entrando al demo a la vez. Prueba en un minuto."
          : "No se pudo abrir el demo ahora. Vuelve a intentarlo en un momento.",
      );
      setEntering(false);
    }
  }, [router, setProfile]);

  return { enterDemo, entering, error, setError };
}
