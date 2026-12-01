"use client";

/**
 * Quien esta dentro y que puede hacer.
 *
 * La API vuelve a comprobar cada permiso; esto solo evita ofrecer botones que
 * van a fallar. Esconder no es impedir.
 */
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { authApi, type Permission, type Profile } from "@/lib/api";

// Paginas que se ven sin sesion. Quien llega sin cuenta cae en la bienvenida,
// que cuenta que hace DocuFlow antes de pedir entrar; /entrar sigue siendo
// la puerta y donde Google devuelve los errores (?error=sin_acceso).
export const LANDING_PATH = "/bienvenida";
const PUBLIC_PATHS = new Set(["/entrar", LANDING_PATH]);

interface SessionValue {
  profile: Profile | null;
  loading: boolean;
  can: (permission: Permission) => boolean;
  isDemo: boolean;
  refresh: () => Promise<void>;
  setProfile: (profile: Profile | null) => void;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const pathname = usePathname();
  const router = useRouter();

  const refresh = useCallback(async () => {
    try {
      setProfile(await authApi.me());
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (loading) return;
    if (!profile && !PUBLIC_PATHS.has(pathname)) router.replace(LANDING_PATH);
  }, [loading, profile, pathname, router]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setProfile(null);
      window.location.href = LANDING_PATH;
    }
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      profile,
      loading,
      can: (permission) => Boolean(profile?.permissions.includes(permission)),
      isDemo: profile?.role === "demo",
      refresh,
      setProfile,
      logout,
    }),
    [profile, loading, refresh, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession fuera de SessionProvider");
  return value;
}

/** Muestra el contenido solo con sesion; mientras tanto, nada (sin parpadeo). */
export function RequireSession({ children }: { children: ReactNode }) {
  const { profile, loading } = useSession();
  const pathname = usePathname();
  if (PUBLIC_PATHS.has(pathname)) return <>{children}</>;
  if (loading || !profile) return null;
  return <>{children}</>;
}

export const ROLE_LABEL: Record<Profile["role"], string> = {
  admin: "Administración",
  reviewer: "Revisión",
  demo: "Demo",
};
