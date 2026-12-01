import type { Metadata } from "next";

import { Landing } from "@/components/landing/Landing";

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

const DESCRIPTION =
  "Sube facturas en PDF, escaneos o fotos: DocuFlow las lee con OCR e IA, marca los datos dudosos para que una persona los confirme, y te deja preguntarles, verlas en un panel y bajarlas a Excel.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { absolute: "DocuFlow · Facturas escaneadas, datos que puedes verificar" },
  description: DESCRIPTION,
  alternates: { canonical: "/bienvenida" },
  openGraph: {
    type: "website",
    locale: "es_SV",
    siteName: "DocuFlow",
    url: "/bienvenida",
    title: "DocuFlow · Facturas escaneadas, datos que puedes verificar",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "DocuFlow · Facturas escaneadas, datos que puedes verificar",
    description: DESCRIPTION,
  },
};

export default function BienvenidaPage() {
  return <Landing />;
}
