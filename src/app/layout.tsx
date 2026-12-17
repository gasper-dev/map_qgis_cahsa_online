import type { Metadata, Viewport } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import { PwaRegistrar } from "@/components/PwaRegistrar";

export const metadata: Metadata = {
  title: "CAHSA GIS Offline",
  description: "Visor GIS offline-first para parcelas CAHSA, NDVI y RGB.",
};

export const viewport: Viewport = {
  themeColor: "#16a34a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <link rel="icon" href="/favicon-32.png" sizes="32x32"/>
      <link rel="icon" href="/favicon-16.png" sizes="16x16"/>
      <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>  
      <body className="bg-slate-950 text-slate-100 antialiased">
        <PwaRegistrar />
        {children}
      </body>
    </html>
  );
}
