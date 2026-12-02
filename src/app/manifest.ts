import type { MetadataRoute } from "next";

// Cores = tokens `brand` e `surface` (claro) do design system.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Contas da Casa",
    short_name: "Contas",
    description: "As contas da família, cada um no seu lugar.",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f3ec",
    theme_color: "#b0502a",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
