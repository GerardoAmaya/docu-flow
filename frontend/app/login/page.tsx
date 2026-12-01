"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { login } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-sm px-6 py-20">
      <h1 className="text-2xl font-semibold tracking-tight">Acceso a la demo</h1>
      <p className="mt-2 text-ink-soft">Ingresa la contraseña compartida para continuar.</p>

      <form onSubmit={submit} className="mt-8 flex flex-col gap-3">
        <label htmlFor="password" className="text-sm text-ink-soft">
          Contraseña
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full border border-rule bg-paper px-3 py-2.5"
        />
        {error && (
          <p role="alert" className="text-sm text-flag">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting || !password}
          className="mt-2 bg-ink px-5 py-2.5 text-paper transition-opacity disabled:opacity-40"
        >
          {submitting ? "Entrando" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
