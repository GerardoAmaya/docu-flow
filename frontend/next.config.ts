import type { NextConfig } from "next";

// Origen real de la API (la VM). Solo lo conoce el servidor de Next: el
// navegador siempre habla con /api en el mismo dominio del frontend.
const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:8000";

const nextConfig: NextConfig = {
  // Proxy y no CORS: la sesion es una cookie HttpOnly, y entre dos dominios
  // distintos (vercel.app y la VM) los navegadores ya no mandan cookies de
  // terceros. Con /api en el mismo origen, la cookie es de primera parte y
  // las imagenes de pagina cargan sin token en la URL.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/:path*` }];
  },
};

export default nextConfig;
