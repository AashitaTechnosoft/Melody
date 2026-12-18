"use client";

import { useEffect, useRef } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { LyricDraftLine, SectionKind, SongLyrics } from "@songmate/shared";
import { LIMITS } from "@/lib/lyrics";
import { nextPart, SECTION_LABEL } from "@/lib/songs";
import { Button, Card, PartTag } from "@/components/ui";
import { useT } from "@/lib/i18n";

const SECTIONS = Object.keys(SECTION_LABEL) as SectionKind[];

/** A new line after `prev`: the section carries on, and a duet alternates voices. */
function lineAfter(prev: LyricDraftLine | undefined, isDuet: boolean, text = ""): LyricDraftLine {
  return { section: prev?.section ?? "verse", text, part: !isDuet ? "both" : prev?.part === "male" ? "female" : "male" };
}

/** Title and lines, each with its section and (in a duet) who sings it. Enter adds a line; pasted lines are split up. */
export function LyricLinesEditor({ value, isDuet, onChange }: { value: SongLyrics; isDuet: boolean; onChange: (l: SongLyrics) => void }) {
  const t = useT("createParts");
  // There is always a line to type in.
  const lines = value.lines.length ? value.lines : [lineAfter(undefined, isDuet)];
  const full = lines.length >= LIMITS.linesMax;
  const root = useRef<HTMLDivElement>(null);
  /** Line to focus after the next change. */
  const focusNext = useRef<number | null>(null);

  useEffect(() => {
    if (focusNext.current === null) return;
    root.current?.querySelector<HTMLTextAreaElement>(`textarea[data-line="${focusNext.current}"]`)?.focus();
    focusNext.current = null;
  }, [value]);

  const set = (next: LyricDraftLine[]) => onChange({ ...value, lines: next });
  const patch = (i: number, p: Partial<LyricDraftLine>) => set(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));

  const add = (after: number) => {
    if (full) return;
    focusNext.current = after + 1;
    set([...lines.slice(0, after + 1), lineAfter(lines[after], isDuet), ...lines.slice(after + 1)]);
  };

  const remove = (i: number) => {
    if (lines.length <= 1) return;
    focusNext.current = Math.max(0, i - 1);
    set(lines.filter((_, j) => j !== i));
  };

  /** The first row replaces the selection's line; the rest become new lines under it. */
  const paste = (i: number, text: string, el: HTMLTextAreaElement) => {
    const rows = text.split(/\r?\n/).map((r) => r.trim().replace(/\s+/g, " ")).filter(Boolean);
    const line = lines[i];
    const head = line.text.slice(0, el.selectionStart) + rows[0];
    const out: LyricDraftLine[] = [{ ...line, text: head.slice(0, LIMITS.lineMax) }];
    for (const r of rows.slice(1)) out.push(lineAfter(out.at(-1), isDuet, r.slice(0, LIMITS.lineMax)));
    const tail = line.text.slice(el.selectionEnd);
    const last = out[out.length - 1];
    out[out.length - 1] = { ...last, text: (last.text + tail).slice(0, LIMITS.lineMax) };
    const next = [...lines.slice(0, i), ...out, ...lines.slice(i + 1)].slice(0, LIMITS.linesMax);
    focusNext.current = Math.min(i + out.length, next.length) - 1;
    set(next);
  };

  return (
    <div ref={root}>
      <input
        value={value.title}
        maxLength={LIMITS.titleMax}
        onChange={(e) => onChange({ ...value, title: e.target.value })}
        placeholder={t("songTitle")}
        aria-label={t("songTitle")}
        autoCapitalize="words"
        className="mb-4 h-13 w-full rounded-[14px] bg-card px-4 text-xl font-bold tracking-tight placeholder:font-semibold placeholder:text-faint focus-visible:outline-offset-0"
      />
      <Card className="divide-y divide-line px-4">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[auto_1fr_auto_auto] items-start gap-x-2 py-1.5 sm:grid-cols-[6.75rem_1fr_auto_auto]">
            <span className="relative inline-flex items-center">
              <select
                value={l.section}
                onChange={(e) => patch(i, { section: e.target.value as SectionKind })}
                aria-label={t("sectionOfLine", { n: i + 1 })}
                className={`h-11 w-full cursor-pointer appearance-none rounded-lg bg-transparent pr-6 text-[13px] ${i === 0 || lines[i - 1].section !== l.section ? "font-semibold text-fg" : "text-muted"}`}
              >
                {SECTIONS.map((s) => (
                  <option key={s} value={s} className="bg-bg text-fg">
                    {SECTION_LABEL[s]}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 size-3.5 text-faint" />
            </span>
            <textarea
              rows={1}
              data-line={i}
              value={l.text}
              maxLength={LIMITS.lineMax}
              placeholder={t("writeLine")}
              aria-label={t("lineN", { n: i + 1 })}
              autoCapitalize="sentences"
              onChange={(e) => patch(i, { text: e.target.value.replace(/\s*\n\s*/g, " ") })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return; // still choosing a Hindi or Punjabi word
                if (e.key === "Enter") {
                  e.preventDefault();
                  add(i);
                } else if (e.key === "Backspace" && !l.text && lines.length > 1) {
                  e.preventDefault();
                  remove(i);
                }
              }}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text/plain");
                if (!/\S\s*\n\s*\S/.test(text)) return;
                e.preventDefault();
                paste(i, text, e.currentTarget);
              }}
              className="order-last col-span-full field-sizing-content min-h-11 w-full resize-none rounded-lg bg-transparent py-2.5 text-base leading-6 placeholder:text-faint focus-visible:bg-fg/[0.04] focus-visible:outline-offset-0 sm:order-none sm:col-span-1 sm:px-2"
            />
            {/* Takes the middle column on phones, where the text is on its own row. */}
            <span className="sm:hidden" />
            {isDuet ? <PartTag part={l.part} onClick={() => patch(i, { part: nextPart(l.part) })} className="min-h-11" /> : <span />}
            <button
              type="button"
              onClick={() => remove(i)}
              disabled={lines.length <= 1}
              aria-label={t("removeLine", { n: i + 1 })}
              className="grid size-11 place-items-center rounded-xl text-faint transition-colors duration-150 hover:bg-danger/[0.08] hover:text-danger disabled:pointer-events-none disabled:opacity-30"
            >
              <X className="size-[18px]" />
            </button>
          </div>
        ))}
      </Card>
      <Button variant="secondary" className="mt-3" onClick={() => add(lines.length - 1)} disabled={full}>
        <Plus className="size-4" /> {t("addLine")}
      </Button>
    </div>
  );
}
