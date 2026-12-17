import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CAHSA GIS Offline",
    short_name: "CAHSA GIS",
    description:
      "Visor GIS offline-first para parcelas CAHSA, NDVI y RGB en campo.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#16a34a",
    orientation: "any",
    icons: [
      {
    src: "/icon-192.png",
    sizes: "192x192",
    type: "image/png"
  },
  {
    src: "/icon-512.png",
    sizes: "512x512",
    type: "image/png"
  },
  {
    src: "/maskable-192.png",
    sizes: "192x192",
    type: "image/png",
    purpose: "maskable"
  },
  {
    src: "/maskable-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable"
  }
    ],
  };
}
