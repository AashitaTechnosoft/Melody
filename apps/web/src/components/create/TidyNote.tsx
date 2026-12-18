"use client";

import { Lock } from "lucide-react";
import { songDirections, type SectionKind, type SongLyrics, type TidyLyricsResult } from "@songmate/shared";
import { SECTION_LABEL } from "@/lib/songs";
import { Card } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";
import type { AppKey } from "@songmate/shared";

type Word = AppKey<"createStyle">;
/** "1 verse" or "3 verses": `<key>One` for one, `<key>Many` with `{count}` for more. */
const plural = (n: number, key: "verse" | "line" | "chords" | "timestamps" | "credits" | "repeats" | "split" | "emphasis") =>
  n === 1 ? tr("createStyle", `${key}One` as Word) : tr("createStyle", `${key}Many` as Word, { count: n });

/** "3 verses · Chorus ×3 · Bridge": the song's shape, in the order the sections first come. */
export function shapeOf(lyrics: SongLyrics): string {
  const runs = new Map<SectionKind, number>();
  lyrics.lines.forEach((l, i) => {
    if (i === 0 || lyrics.lines[i - 1].section !== l.section) runs.set(l.section, (runs.get(l.section) ?? 0) + 1);
  });
  return [...runs]
    .map(([section, n]) => (section === "verse" ? plural(n, "verse") : n > 1 ? tr("createStyle", "sectionTimes", { section: SECTION_LABEL[section], count: n }) : SECTION_LABEL[section]))
    .join(" · ");
}

/** What tidying did, in a few words each. */
function changes({ report, by }: TidyLyricsResult): string[] {
  const out: string[] = [];
  if (by === "ai") out.push(tr("createStyle", "splitIntoSections"));
  if (report.chords) out.push(plural(report.chords, "chords"));
  if (report.timestamps) out.push(plural(report.timestamps, "timestamps"));
  if (report.credits) out.push(plural(report.credits, "credits"));
  if (report.repeats) out.push(plural(report.repeats, "repeats"));
  if (report.split && by === "rules") out.push(plural(report.split, "split"));
  if (!report.labelled && by === "rules") out.push(tr("createStyle", "verseChorusFound"));
  return out;
}

/** What the person's own instructions ask of the music, in a few words each (songDirections). */
export function askedFor(instructions: string | undefined): string[] {
  if (!instructions?.trim()) return [];
  const d = songDirections(instructions);
  const out: string[] = [];
  if (d.bpm) out.push(tr("createStyle", "bpm", { count: d.bpm }));
  if (d.voice) out.push(tr("createStyle", d.voice === "female" ? "femaleVoice" : "maleVoice"));
  for (const p of d.pronounce) out.push(tr("createStyle", "sungAs", { word: p.word, sound: p.sound }));
  if (d.emphasis.length) out.push(plural(d.emphasis.length, "emphasis"));
  if (d.music) out.push(tr("createStyle", "musicNotes"));
  return out.length ? out : [tr("createStyle", "keptWithSong")];
}

/** Shown above the lyrics editor after the box's lyrics were tidied. */
export function TidyNote({ result, isDuet }: { result: TidyLyricsResult; isDuet: boolean }) {
  const t = useT("createStyle");
  const list = changes(result);
  const asked = askedFor(result.instructions);
  return (
    <Card className="mb-5 px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent/12 text-accent" aria-hidden>
          <Lock className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t("tidyTitle")}</p>
          <p className="mt-0.5 text-[13px] text-muted">
            <span className="tabular-nums">{plural(result.lyrics.lines.length, "line")}</span> · {shapeOf(result.lyrics)}
          </p>
          {list.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={t("whatTidied")}>
              {list.map((c) => (
                <li key={c} className="rounded-full bg-fg/[0.06] px-2.5 py-1 text-[12px] text-muted">
                  {c}
                </li>
              ))}
            </ul>
          )}
          {asked.length > 0 && (
            <div className="mt-3">
              <p className="text-[13px] font-medium">{t("instructionsTitle")}</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={t("yourInstructions")}>
                {asked.map((a) => (
                  <li key={a} className="rounded-full bg-accent/12 px-2.5 py-1 text-[12px] text-accent">
                    {a}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 text-[13px] text-muted">
            {t(isDuet ? "lockedDuet" : "lockedSolo")}
          </p>
        </div>
      </div>
    </Card>
  );
}
