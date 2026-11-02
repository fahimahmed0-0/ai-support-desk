// WCAG 2 contrast, so a business's brand colour never makes the widget unreadable.

export const DARK_TEXT = "#1C1917";
export const LIGHT_TEXT = "#FFFFFF";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Contrast ratio between two "#rrggbb" colours, from 1 (none) to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** White or near-black, whichever reads better on `background` (WCAG asks for 4.5 : 1). */
export function readableTextColor(background: string): string {
  return contrastRatio(background, LIGHT_TEXT) >= 4.5 ||
    contrastRatio(background, LIGHT_TEXT) >= contrastRatio(background, DARK_TEXT)
    ? LIGHT_TEXT
    : DARK_TEXT;
}
