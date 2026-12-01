"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { clearToken, getToken } from "@/lib/api";

// Sin token no se muestra nada protegido: redirige al login antes de que las
// paginas intenten llamar a la API. La API valida igual; esto es solo UX.
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (pathname === "/login") {
      setReady(true);
      return;
    }
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    setReady(true);
  }, [pathname, router]);

  if (!ready) return null;
  return <>{children}</>;
}

export function LogoutButton() {
  const pathname = usePathname();
  const [hasToken, setHasToken] = useState(false);

  useEffect(() => {
    setHasToken(Boolean(getToken()));
  }, [pathname]);

  if (!hasToken || pathname === "/login") return null;
  return (
    <button
      type="button"
      onClick={() => {
        clearToken();
        window.location.href = "/login";
      }}
      className="ml-auto text-sm text-paper/70 transition-colors hover:text-paper"
    >
      Salir
    </button>
  );
}
