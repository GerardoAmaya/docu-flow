import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { getDictionary } from "@/lib/i18n/server";

import { Providers } from "./providers";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

// Los metadatos salen en el idioma de la cookie, igual que la pagina.
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDictionary();
  return {
    title: { default: "DocuFlow", template: "%s · DocuFlow" },
    description: t.meta.description,
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f2" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0e18" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Leer la cookie del idioma hace la pagina dinamica: es el precio de pintar
  // ya en ingles a quien lo eligio, sin un destello en espanol al cargar.
  const { lang } = await getDictionary();
  return (
    // Las variables de fuente van en <html> y no en <body>: los menus de Radix
    // se montan en un portal fuera del body y sin esto perdian la fuente.
    <html lang={lang} suppressHydrationWarning className={`${geist.variable} ${geistMono.variable}`}>
      <body className="min-h-dvh">
        <Providers lang={lang}>{children}</Providers>
      </body>
    </html>
  );
}
