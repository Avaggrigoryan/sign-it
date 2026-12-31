import type { TextFont, TextPlacement } from "@/lib/types";

/**
 * Text fonts, served from /public/fonts. The editor loads them through
 * @font-face (see app/layout.tsx) and the export embeds the very same files,
 * so on-screen text and exported text share metrics and glyph coverage
 * (Latin, Cyrillic, Armenian, Greek, …).
 */
export const FONT_FILES = {
  "sans-regular":  "DejaVuSans.ttf",
  "sans-bold":     "DejaVuSans-Bold.ttf",
  "serif-regular": "DejaVuSerif.ttf",
  "serif-bold":    "DejaVuSerif-Bold.ttf",
} as const;

export type FontKey = keyof typeof FONT_FILES;

/** CSS font-family names declared in app/layout.tsx. */
export const CSS_FONT_FAMILY: Record<TextFont, string> = {
  sans:  "SignItText",
  serif: "SignItSerif",
};

export function fontKeyFor(p: Pick<TextPlacement, "font" | "bold" | "stamp">): FontKey {
  // Stamps use glyphs only the sans face has.
  if (p.stamp) return "sans-regular";
  return `${p.font ?? "sans"}-${p.bold ? "bold" : "regular"}`;
}

/** CSS `font` shorthand prefix for a text placement, e.g. "bold 16px SignItSerif". */
export function cssFont(p: Pick<TextPlacement, "font" | "bold" | "stamp">, sizePx: number): string {
  const family = CSS_FONT_FAMILY[p.stamp ? "sans" : (p.font ?? "sans")];
  return `${p.bold && !p.stamp ? "bold " : ""}${sizePx}px ${family}`;
}
