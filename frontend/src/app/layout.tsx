import type { Metadata, Viewport } from "next";
import { Alegreya_Sans, Grenze_Gotisch } from "next/font/google";

import { SiteHeader } from "@/components/layout/site-header";
import { MapStage } from "@/components/map/map-stage";
import "./globals.css";
import { Providers } from "./providers";

const grenzeGotisch = Grenze_Gotisch({
  variable: "--font-grenze",
  subsets: ["latin"],
});

const alegreyaSans = Alegreya_Sans({
  variable: "--font-alegreya-sans",
  subsets: ["latin"],
  weight: ["400", "500", "700", "800"],
});

export const metadata: Metadata = {
  title: "Mithril Tiles",
  description:
    "A real-time multiplayer drawing and guessing game.",
};

export const viewport: Viewport = {
  themeColor: "#0d1733",
  // Keeps the guess box above the on-screen keyboard.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${grenzeGotisch.variable} ${alegreyaSans.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <MapStage />
        <Providers>
          <SiteHeader />
          {children}
        </Providers>
      </body>
    </html>
  );
}
