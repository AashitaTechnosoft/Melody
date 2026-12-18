"use client";

import type { ReactNode } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import {
  isRtl,
  LANGUAGES,
  MOODS,
  SHAYARI_LANGUAGES,
  SHAYARI_LENGTH_LABEL,
  SHAYARI_STYLES,
  SHAYARI_THEMES,
  GENRES,
  type AppKey,
  type ShayariLanguage,
  type ShayariLength,
  type ShayariText,
  type SongLyrics,
} from "@songmate/shared";
import { fontFor, SHAYARI_FONTS } from "@/lib/shayariFonts";
import { cap, GENRE_LABEL } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { hasWord, tr } from "@/lib/words";
import { shayariOptionLabels } from "@/components/screens/ShayariListScreen";
import { cx } from "@/components/ui";

/** What a suggestion was asked for: the request body of POST /api/songs/suggest or /api/shayari/suggest. */
export type PromptKind = "lyrics" | "shayari";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const oneOf = <T extends string>(all: readonly T[], v: unknown): T | null => (all.includes(v as T) ? (v as T) : null);

/**
 * A song option's name in the language on screen, from the songsStyles area (`mood_happy`, `genre_pop`,
 * `language_hindi`); the English label when that area lacks it.
 */
export function songOptionLabel(kind: "mood" | "genre" | "language", id: string): string {
  const key = `${kind}_${id}`;
  if (hasWord("songsStyles", key)) return tr("songsStyles", key as AppKey<"songsStyles">);
  return kind === "genre" ? (GENRE_LABEL[id as keyof typeof GENRE_LABEL] ?? id) : cap(id);
}

/** The thought and the options chosen with it, as short labels (in the language on screen). */
export function describePrompt(kind: PromptKind, prompt: unknown): { thoughts: string; options: string[] } {
  const p = obj(prompt);
  const thoughts = str(p.thoughts).trim();
  const options: string[] = [];
  if (kind === "lyrics") {
    const mood = oneOf(MOODS, p.mood);
    const genre = oneOf(GENRES, p.genre);
    const language = oneOf(LANGUAGES, p.language);
    if (mood) options.push(songOptionLabel("mood", mood));
    const blend = Array.isArray(p.blendGenres) ? p.blendGenres.flatMap((g) => oneOf(GENRES, g) ?? []) : [];
    if (genre) options.push([genre, ...blend].map((g) => songOptionLabel("genre", g)).join(" + "));
    if (language) options.push(songOptionLabel("language", language));
    if (typeof p.isDuet === "boolean") options.push(p.isDuet ? tr("historyParts", "duet") : tr("historyParts", "solo"));
  } else {
    const lines = Number(p.lines) as ShayariLength;
    const theme = oneOf(SHAYARI_THEMES, p.theme);
    const style = oneOf(SHAYARI_STYLES, p.style);
    const language = oneOf(SHAYARI_LANGUAGES, p.language);
    const labels = shayariOptionLabels((key, vars) => tr("shayariOptionsScreen", key, vars));
    if (SHAYARI_LENGTH_LABEL[lines]) {
      const { label, caption } = labels.length(lines);
      options.push(`${label} · ${caption}`);
    }
    if (language) options.push(labels.language(language).label);
    if (theme && theme !== "auto") options.push(labels.theme(theme));
    if (style) options.push(labels.style(style).label);
    if (p.ghazal === true) options.push(tr("historyParts", "ghazalStyle"));
    const pen = str(p.penName).trim();
    if (pen) options.push(tr("historyParts", "penName", { name: pen }));
  }
  return { thoughts, options };
}

/** The thought in quotes and the options as quiet tags; `action` goes at the end of the tags. */
export function PromptSummary({ kind, prompt, clamp, action }: { kind: PromptKind; prompt: unknown; clamp?: boolean; action?: ReactNode }) {
  const t = useT("historyParts");
  const { thoughts, options } = describePrompt(kind, prompt);
  return (
    <div className="min-w-0 space-y-2.5">
      <p className={cx("text-[15px] leading-relaxed break-words whitespace-pre-line", clamp && "line-clamp-2 lg:line-clamp-5", !thoughts && "text-muted")}>
        {thoughts ? (
          <>
            &ldquo;<bdi>{thoughts}</bdi>&rdquo;
          </>
        ) : (
          t("noThought")
        )}
      </p>
      {(options.length > 0 || action) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {options.length > 0 && (
            <ul role="list" className="contents" aria-label={t("options")}>
              {options.map((o) => (
                <li key={o} className="rounded-lg bg-fg/[0.06] px-2 py-0.5 text-xs font-medium text-muted">
                  {o}
                </li>
              ))}
            </ul>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

/**
 * "Your prompt" beside what came back: a card that folds away, open at first. Put it in a side column
 * on wide screens (see PromptLayout) and above the results on phones.
 */
export function PromptPanel({ kind, prompt, onEdit, className }: { kind: PromptKind; prompt: unknown; onEdit?: () => void; className?: string }) {
  const t = useT("historyParts");
  return (
    <details open className={cx("group rounded-[18px] bg-card", className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-[18px] px-4 text-[13px] font-semibold text-muted select-none hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        {t("yourPrompt")}
        <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="px-4 pb-3">
        <PromptSummary
          kind={kind}
          prompt={prompt}
          clamp
          action={
            onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="-my-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-1.5 text-[13px] font-semibold text-accent hover:underline"
              >
                <Pencil className="size-3.5" aria-hidden /> {t("change")}
              </button>
            )
          }
        />
      </div>
    </details>
  );
}

/** Prompt beside the result on wide screens (the prompt stays in view), one above the other on phones. */
export function PromptLayout({ prompt, children }: { prompt: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div className="lg:sticky lg:top-6">{prompt}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// ---------- what came back ----------

/** Suggestions in a stored output: `{ suggestions: [...] }` (or a bare list), checked item by item. */
export function outputList(output: unknown): unknown[] {
  if (Array.isArray(output)) return output;
  const s = obj(output).suggestions;
  return Array.isArray(s) ? s : [];
}

export function asLyrics(v: unknown): SongLyrics | null {
  const o = obj(v);
  if (!Array.isArray(o.lines)) return null;
  return {
    title: str(o.title),
    lines: o.lines.map((l) => {
      const x = obj(l);
      const part = x.part === "male" || x.part === "female" ? x.part : "both";
      return {
        section: (str(x.section) || "verse") as SongLyrics["lines"][number]["section"],
        text: str(x.text),
        part,
      };
    }),
  };
}

export function asShayari(v: unknown): ShayariText | null {
  const o = obj(v);
  if (!Array.isArray(o.lines)) return null;
  const glossary = Array.isArray(o.glossary)
    ? o.glossary
        .map(obj)
        .map((g) => ({ word: str(g.word), meaning: str(g.meaning) }))
        .filter((g) => g.word)
    : [];
  return { title: str(o.title), lines: o.lines.map(str), glossary };
}

/** The lines two by two, as a sher is read. */
export function Couplets({ lines, language, className }: { lines: string[]; language: ShayariLanguage; className?: string }) {
  const pairs: string[][] = [];
  for (let i = 0; i < lines.length; i += 2) pairs.push(lines.slice(i, i + 2));
  return (
    <div
      dir={isRtl(language) ? "rtl" : undefined}
      className={cx("space-y-3", className)}
      style={{
        fontFamily: SHAYARI_FONTS[fontFor(language, undefined)].family ?? undefined,
        lineHeight: language === "urdu" ? 2 : 1.6,
      }}
    >
      {pairs.map((p, i) => (
        <p key={i}>
          {p.map((l, j) => (
            <span key={j} className="block">
              {l}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

/** One shayari: title, couplets and its words with meanings. */
export function ShayariView({ text, language, className }: { text: ShayariText; language: ShayariLanguage; className?: string }) {
  const rtl = isRtl(language);
  return (
    <div className={className}>
      {text.title && (
        <p
          className="mb-2 font-semibold"
          dir={rtl ? "rtl" : undefined}
          style={{
            fontFamily: SHAYARI_FONTS[fontFor(language, undefined)].family ?? undefined,
          }}
        >
          {text.title}
        </p>
      )}
      <Couplets lines={text.lines} language={language} />
      {text.glossary.length > 0 && (
        <dl className="mt-3 space-y-1 border-t border-line pt-2.5 text-[13px]" dir={rtl ? "rtl" : undefined}>
          {text.glossary.map((g) => (
            <div key={g.word} className="flex flex-wrap gap-x-1.5">
              <dt className="font-semibold">{g.word}</dt>
              <dd className="text-muted">{g.meaning}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** The shayari language a prompt asked for (Hindi when it doesn't say). */
export const promptShayariLanguage = (prompt: unknown): ShayariLanguage => oneOf(SHAYARI_LANGUAGES, obj(prompt).language) ?? "hindi";
