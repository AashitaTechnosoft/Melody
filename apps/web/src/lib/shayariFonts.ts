/**
 * The fonts a shayari card can be written in, by language. They are only fetched when a card uses them
 * (`preload: false`), and the canvas draws with `font.style.fontFamily`, so call `loadShayariFont` first.
 */

import { Gulzar, Kalam, Noto_Naskh_Arabic, Noto_Nastaliq_Urdu, Noto_Sans_Devanagari, Playfair_Display, Tiro_Devanagari_Hindi } from "next/font/google";
import type { ShayariLanguage } from "@songmate/shared";
import { tr } from "@/lib/words";

const tiro = Tiro_Devanagari_Hindi({ weight: "400", display: "swap", preload: false });
const kalam = Kalam({ weight: ["400", "700"], display: "swap", preload: false });
const notoDeva = Noto_Sans_Devanagari({ weight: ["400", "600"], display: "swap", preload: false });
const nastaliq = Noto_Nastaliq_Urdu({ weight: "400", display: "swap", preload: false });
const gulzar = Gulzar({ weight: "400", display: "swap", preload: false });
const naskh = Noto_Naskh_Arabic({ weight: ["400", "600"], display: "swap", preload: false });
const playfair = Playfair_Display({ weight: ["400", "600"], display: "swap", preload: false });

export type ShayariFontId = "tiro" | "kalam" | "noto-deva" | "nastaliq" | "gulzar" | "naskh" | "playfair" | "sans";

export interface ShayariFont {
  /** Read when shown, so it follows the language on screen. */
  readonly label: string;
  /** For the canvas; `null` is the page's own font. */
  family: string | null;
  /** The weight of the lines, and of the title. */
  weight: number;
  bold: number;
  /** Line height, as a share of the font size. Nastaliq climbs and falls far from its line. */
  lineHeight: number;
  /** Shown on the font's button. */
  sample: string;
}

/** Style labels are getters, looked up when read (area "shayariParts"), so they follow the language on screen. */
export const SHAYARI_FONTS: Record<ShayariFontId, ShayariFont> = {
  tiro: { get label() { return tr("shayariParts", "fontClassic"); }, family: tiro.style.fontFamily, weight: 400, bold: 400, lineHeight: 1.55, sample: "शायरी" },
  kalam: { get label() { return tr("shayariParts", "fontHandwritten"); }, family: kalam.style.fontFamily, weight: 400, bold: 700, lineHeight: 1.5, sample: "शायरी" },
  "noto-deva": { get label() { return tr("shayariParts", "fontClean"); }, family: notoDeva.style.fontFamily, weight: 400, bold: 600, lineHeight: 1.6, sample: "शायरी" },
  nastaliq: { label: "Nastaliq", family: nastaliq.style.fontFamily, weight: 400, bold: 400, lineHeight: 2.0, sample: "شاعری" },
  gulzar: { label: "Gulzar", family: gulzar.style.fontFamily, weight: 400, bold: 400, lineHeight: 1.9, sample: "شاعری" },
  naskh: { label: "Naskh", family: naskh.style.fontFamily, weight: 400, bold: 600, lineHeight: 1.7, sample: "شاعری" },
  playfair: { get label() { return tr("shayariParts", "fontElegant"); }, family: playfair.style.fontFamily, weight: 400, bold: 600, lineHeight: 1.4, sample: "Shayari" },
  sans: { get label() { return tr("shayariParts", "fontClean"); }, family: null, weight: 500, bold: 700, lineHeight: 1.4, sample: "Shayari" },
};

const FOR_LANGUAGE: Record<ShayariLanguage, ShayariFontId[]> = {
  hindi: ["tiro", "kalam", "noto-deva"],
  urdu: ["nastaliq", "gulzar", "naskh"],
  roman: ["playfair", "kalam", "sans"],
  english: ["playfair", "kalam", "sans"],
};

export const fontsFor = (language: ShayariLanguage) => FOR_LANGUAGE[language];

/** The font to use: the chosen one if it suits the language, else the language's first. */
export const fontFor = (language: ShayariLanguage, chosen: string | undefined): ShayariFontId =>
  FOR_LANGUAGE[language].find((id) => id === chosen) ?? FOR_LANGUAGE[language][0];

/** The font list for `ctx.font`, with fonts the device already has after it. */
export function fontStack(id: ShayariFontId): string {
  const own = SHAYARI_FONTS[id].family ?? getComputedStyle(document.body).fontFamily;
  return `${own}, "Noto Sans Devanagari", "Kohinoor Devanagari", "Noto Nastaliq Urdu", "Geeza Pro", sans-serif`;
}

/**
 * Waits until the font can draw `text`. Each script is a separate file (unicode-range), so the text
 * decides which ones are fetched. Never throws: a font that fails falls back to the device's.
 */
export async function loadShayariFont(id: ShayariFontId, text: string): Promise<void> {
  const f = SHAYARI_FONTS[id];
  if (!f.family || typeof document === "undefined") return;
  const sample = text || f.sample;
  const weights = [...new Set([f.weight, f.bold])];
  await Promise.all(weights.map((w) => document.fonts.load(`${w} 40px ${f.family}`, sample).catch(() => [])));
}
