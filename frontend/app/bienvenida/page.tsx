import type { Metadata } from "next";

import { Landing } from "@/components/landing/Landing";
import { getDictionary } from "@/lib/i18n/server";

/**
 * La bienvenida: lo que ve quien abre el enlace sin cuenta.
 *
 * Es de servidor solo para poder declarar los metadatos (titulo y la tarjeta
 * que sale al compartir el enlace); todo lo demas vive en el cliente, porque
 * los botones dependen de si ya hay sesion.
 */

// La imagen para compartir es `opengraph-image.png` en esta carpeta; Next la
// enlaza sola y necesita una base absoluta para armar su URL.
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://docu-flow-nine-xi.vercel.app";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDictionary();
  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: t.meta.landingTitle },
    description: t.meta.landingDescription,
    alternates: { canonical: "/bienvenida" },
    openGraph: {
      type: "website",
      locale: t.meta.ogLocale,
      siteName: "DocuFlow",
      url: "/bienvenida",
      title: t.meta.landingTitle,
      description: t.meta.landingDescription,
    },
    twitter: {
      card: "summary_large_image",
      title: t.meta.landingTitle,
      description: t.meta.landingDescription,
    },
  };
}

export default function BienvenidaPage() {
  return <Landing />;
}
