"use client";

import { SHAYARI_FONTS, type ShayariFontId } from "@/lib/shayariFonts";
import type { Backdrop } from "@/lib/pictureText";
import { Segmented, cx } from "@/components/ui";
import { MenuSection, PANEL_COLORS, Slider, Swatches, TEXT_COLORS } from "@/components/picture/controls";
import { useT } from "@/lib/i18n";

/** The Font menu: the style (family), the size and the colour of the words. */
export function FontPanel({
  fonts,
  font,
  onFont,
  size,
  onSize,
  color,
  onColor,
}: {
  fonts: ShayariFontId[];
  font: ShayariFontId;
  onFont: (f: ShayariFontId) => void;
  size: number;
  onSize: (v: number) => void;
  color: string | null;
  onColor: (c: string | null) => void;
}) {
  const t = useT("pictureParts");
  return (
    <>
      <MenuSection title={t("style")}>
        <div role="group" aria-label={t("fontStyle")} className="grid grid-cols-3 gap-2">
          {fonts.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={font === f}
              onClick={() => onFont(f)}
              className={cx("flex min-h-16 flex-col items-center justify-center rounded-[14px] px-2 py-2 transition-colors", font === f ? "bg-accent/10 text-accent ring-2 ring-accent" : "bg-card hover:bg-card-hover dark:bg-bg")}
            >
              <span className="text-xl" style={{ fontFamily: SHAYARI_FONTS[f].family ?? undefined, lineHeight: SHAYARI_FONTS[f].lineHeight }}>
                {SHAYARI_FONTS[f].sample}
              </span>
              <span className="text-[12px] text-muted">{SHAYARI_FONTS[f].label}</span>
            </button>
          ))}
        </div>
      </MenuSection>
      <MenuSection title={t("size")}>
        <Slider label={t("textSize")} value={size} min={60} max={100} onChange={onSize} low={t("smaller")} high={t("biggestFits")} />
      </MenuSection>
      <MenuSection title={t("colour")}>
        <Swatches label={t("textColour")} value={color} onChange={onColor} colors={TEXT_COLORS} auto={t("auto")} />
      </MenuSection>
    </>
  );
}

/** The Filters menu: the photo's blur and light, and what stands behind the words. */
export function FilterPanel({
  blur,
  onBlur,
  light,
  onLight,
  backdrop,
  onBackdrop,
  backdropColor,
  onBackdropColor,
}: {
  /** Left out when there is no photo to blur. */
  blur?: number;
  onBlur?: (v: number) => void;
  light: number;
  onLight: (v: number) => void;
  /** Left out when there is no photo (the words need no panel on a drawn background). */
  backdrop?: Backdrop;
  onBackdrop?: (b: Backdrop) => void;
  backdropColor?: string;
  onBackdropColor?: (c: string) => void;
}) {
  const t = useT("pictureParts");
  return (
    <>
      <MenuSection title={blur === undefined ? t("background") : t("photo")}>
        <div className="space-y-4">
          {blur !== undefined && onBlur && <Slider label={t("blur")} value={blur} onChange={onBlur} low={t("sharp")} high={t("blurred")} />}
          <Slider label={t("light")} value={light} onChange={onLight} low={t("lightLow")} high={t("lightHigh")} />
        </div>
      </MenuSection>
      {backdrop && onBackdrop && (
        <MenuSection title={t("behindWords")}>
          <Segmented
            label={t("behindWords")}
            value={backdrop}
            onChange={onBackdrop}
            options={[
              { value: "none", label: t("nothing"), caption: t("wordsOnPhoto") },
              { value: "opaque", label: t("opaque"), caption: t("solidPanel") },
            ]}
          />
          {backdrop === "opaque" && backdropColor && onBackdropColor && (
            <div className="mt-3">
              <Swatches label={t("panelColour")} value={backdropColor} onChange={(c) => c && onBackdropColor(c)} colors={PANEL_COLORS} />
            </div>
          )}
        </MenuSection>
      )}
    </>
  );
}
