import type { Metadata, Viewport } from "next";
import { assetUrl } from "@/lib/assetUrl";
import "./globals.css";

// Text-box fonts. The export embeds the very same files, so the editor
// preview matches the output. Declared here rather than in globals.css
// because their URLs depend on the base path.
const FONT_FACES = ([
  ["SignItText", 400, "/fonts/DejaVuSans.ttf"],
  ["SignItText", 700, "/fonts/DejaVuSans-Bold.ttf"],
  ["SignItSerif", 400, "/fonts/DejaVuSerif.ttf"],
  ["SignItSerif", 700, "/fonts/DejaVuSerif-Bold.ttf"],
] as const).map(([family, weight, file]) =>
  `@font-face{font-family:"${family}";src:url("${assetUrl(file)}") format("truetype");font-weight:${weight};font-display:block}`,
).join("");

export const metadata: Metadata = {
  title: "Sign It — PDF Signing Tool",
  description: "Sign and fill in PDFs on your device: signatures, text, dates, tick marks, forms and page tools.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Draw under the iPhone notch/home bar; layouts pad with safe-area insets.
  viewportFit: "cover",
  // Let the on-screen keyboard shrink the layout instead of covering it.
  interactiveWidget: "resizes-content",
  themeColor: "#1d4ed8",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <style dangerouslySetInnerHTML={{ __html: FONT_FACES }} />
      </head>
      <body className="min-h-full flex flex-col bg-[#F5F9FF] text-slate-900">
        {children}
      </body>
    </html>
  );
}
