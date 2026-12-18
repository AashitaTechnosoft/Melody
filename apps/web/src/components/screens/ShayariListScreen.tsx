"use client";

import Link from "next/link";
import { Archive, Feather, Plus } from "lucide-react";
import { useMemo } from "react";
import { isRtl, SHAYARI_LANGUAGE_LABEL, type AppKey, type Shayari, type ShayariLanguage, type ShayariLength, type ShayariStyle, type ShayariTheme } from "@songmate/shared";
import { useShayaris } from "@/lib/data";
import { BACKGROUNDS, readDesign } from "@/lib/shayariCard";
import { SHAYARI_FONTS } from "@/lib/shayariFonts";
import { ErrorState } from "@/components/ApiState";
import { ListSkeleton } from "@/components/songs/SongRows";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { currentLang } from "@/lib/words";

const LIGHT = new Set(["rose", "parchment", "plain"]);

type OptionKey = AppKey<"shayariOptionsScreen">;
const THEME_KEY: Record<ShayariTheme, OptionKey> = {
  auto: "themeAuto",
  love: "themeLove",
  heartbreak: "themeHeartbreak",
  missing: "themeMissing",
  friendship: "themeFriendship",
  life: "themeLife",
  motivation: "themeMotivation",
  mother: "themeMother",
  spiritual: "themeSpiritual",
  nature: "themeNature",
  attitude: "themeAttitude",
  funny: "themeFunny",
  wishes: "themeWishes",
};
const STYLE_KEY: Record<ShayariStyle, [OptionKey, OptionKey]> = {
  simple: ["styleSimple", "styleSimpleCaption"],
  classic: ["styleClassic", "styleClassicCaption"],
  modern: ["styleModern", "styleModernCaption"],
};

type OptionWord = (key: OptionKey, vars?: Record<string, string | number>) => string;

/** The shayari choices' labels from a word function (`useT` or `tr`); the ids and SHAYARI_* labels stay in shared/shayari.ts. */
export function shayariOptionLabels(t: OptionWord) {
  const language = (l: ShayariLanguage): { label: string; caption: string } =>
    l === "hindi"
      ? { label: t("langHindi"), caption: SHAYARI_LANGUAGE_LABEL.hindi.caption }
      : l === "urdu"
        ? { label: t("langUrdu"), caption: SHAYARI_LANGUAGE_LABEL.urdu.caption }
        : l === "roman"
          ? { label: t("langRoman"), caption: t("langRomanCaption") }
          : { label: t("langEnglish"), caption: t("langEnglishCaption") };
  const length = (n: ShayariLength) => ({ label: t("linesCount", { count: n }), caption: n === 2 ? t("sher") : n === 4 ? t("qita") : t("couplets", { count: n / 2 }) });
  const theme = (th: ShayariTheme) => t(THEME_KEY[th]);
  const style = (s: ShayariStyle) => ({ label: t(STYLE_KEY[s][0]), caption: t(STYLE_KEY[s][1]) });
  return { language, length, theme, style };
}

/** The shayari choices' labels in the language on screen. */
export function useShayariOptions() {
  const t = useT("shayariOptionsScreen");
  return useMemo(() => shayariOptionLabels(t), [t]);
}

export function ShayariTile({ s }: { s: Shayari }) {
  const t = useT("shayariScreen");
  const options = useShayariOptions();
  const design = readDesign(s.design, s.language, s.theme, s.penName);
  const bg = design.background === "photo" ? "night" : design.background;
  const swatch = BACKGROUNDS.find((b) => b.id === bg)?.swatch;
  const date = new Date(s.updatedAt).toLocaleDateString(currentLang() === "en" ? "en-GB" : currentLang(), { day: "numeric", month: "short", year: "numeric" });
  return (
    <li>
      <Link
        href={`/app/shayari/${s.id}`}
        className="flex h-full flex-col rounded-[18px] p-5 transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        style={{ background: swatch, color: LIGHT.has(bg) ? "#2a1a1a" : "#fdf6e8" }}
      >
        <div
          dir={isRtl(s.language) ? "rtl" : undefined}
          className="flex-1 text-center text-lg"
          style={{ fontFamily: SHAYARI_FONTS[design.font].family ?? undefined, lineHeight: s.language === "urdu" ? 2 : 1.55 }}
        >
          {s.title && <p className="mb-2 font-semibold">{s.title}</p>}
          {s.lines.slice(0, 2).map((l, i) => (
            <p key={i}>{l}</p>
          ))}
          {s.lines.length > 2 && <p className="mt-1 opacity-70">…</p>}
        </div>
        <p className="mt-4 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-center text-[12px]">
          {s.status === "draft" && <span className="rounded-md bg-current/15 px-1.5 py-px font-semibold">{t("draft")}</span>}
          <span className="opacity-75">
            {t("tileMeta", { language: options.language(s.language).label, count: s.lines.length, date })}
          </span>
        </p>
      </Link>
    </li>
  );
}

export function ShayariListScreen() {
  const t = useT("shayariScreen");
  const q = useShayaris();
  const list = q.data ?? [];
  return (
    <div className="mx-auto max-w-4xl animate-fade-up">
      <PageHeader
        eyebrow={t("eyebrow")}
        title={t("title")}
        action={
          list.length > 0 && (
            <LinkButton href="/app/create/shayari">
              <Plus className="size-4" aria-hidden /> {t("newShayari")}
            </LinkButton>
          )
        }
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} title={t("loadFailed")} />
      ) : q.loading ? (
        <ListSkeleton />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Feather className="size-6" />}
          title={t("emptyTitle")}
          body={t("emptyBody")}
          action={<LinkButton href="/app/create/shayari">{t("write")}</LinkButton>}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((s) => (
            <ShayariTile key={s.id} s={s} />
          ))}
        </ul>
      )}
      {!q.loading && !q.error && (
        <Link
          href="/app/create/shayari/history?view=archived"
          className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Archive className="size-4" aria-hidden /> {t("archived")}
        </Link>
      )}
    </div>
  );
}
