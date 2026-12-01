import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { Providers } from "./providers";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: { default: "DocuFlow", template: "%s · DocuFlow" },
  description:
    "Facturas escaneadas convertidas en datos verificables: OCR, extracción con IA y revisión humana de lo dudoso.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f2" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0e18" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Las variables de fuente van en <html> y no en <body>: los menus de Radix
    // se montan en un portal fuera del body y sin esto perdian la fuente.
    <html lang="es" suppressHydrationWarning className={`${geist.variable} ${geistMono.variable}`}>
      <body className="min-h-dvh">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
