"use client";

/**
 * Avatar con anillo segun el rol (idea de Smart Report).
 *
 * Admin: anillo conico cobalto-resaltador que gira despacio. Revision: anillo
 * cobalto. Demo: anillo gris quieto. Sin foto, las iniciales.
 */
import { useState } from "react";

import type { Role } from "@/lib/api";
import { cn } from "@/lib/utils";

function initials(name: string): string {
  const clean = name.split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const RING: Record<Role, string> = {
  admin:
    "bg-[conic-gradient(var(--primary),var(--resaltador),var(--primary))] motion-safe:animate-[spin_6s_linear_infinite]",
  reviewer: "bg-primary",
  demo: "bg-muted-foreground/40",
};

export function UserAvatar({
  name,
  src,
  role,
  className,
}: {
  name: string;
  src: string | null;
  role: Role;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={cn("relative grid shrink-0 place-items-center rounded-full p-[2px]", className)}>
      <span aria-hidden className={cn("absolute inset-0 rounded-full", RING[role])} />
      {/* Borde del color de fondo entre el anillo y la foto: separa sin tapar. */}
      <span className="relative grid size-full place-items-center overflow-hidden rounded-full border-2 border-background bg-card">
        {src && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="size-full object-cover"
          />
        ) : (
          <span className="text-[0.65em] font-semibold tracking-tight text-muted-foreground">
            {initials(name)}
          </span>
        )}
      </span>
    </span>
  );
}
