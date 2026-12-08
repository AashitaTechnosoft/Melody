"use client";

import { ListMusic } from "lucide-react";
import type { SectionKind, SongLyrics, TidyLyricsResult } from "@songmate/shared";
import { LIMITS } from "@/lib/lyrics";
import { SECTION_LABEL } from "@/lib/songs";
import { Card } from "@/components/ui";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 verses · Chorus ×3 · Bridge": the song's shape, in the order the sections first come. */
export function shapeOf(lyrics: SongLyrics): string {
  const runs = new Map<SectionKind, number>();
  lyrics.lines.forEach((l, i) => {
    if (i === 0 || lyrics.lines[i - 1].section !== l.section) runs.set(l.section, (runs.get(l.section) ?? 0) + 1);
  });
  return [...runs]
    .map(([section, n]) => (section === "verse" ? plural(n, "verse") : n > 1 ? `${SECTION_LABEL[section]} ×${n}` : SECTION_LABEL[section]))
    .join(" · ");
}

/** What tidying did, in a few words each. */
function changes({ report, by }: TidyLyricsResult): string[] {
  const out: string[] = [];
  if (by === "ai") out.push("Split into lines and sections");
  if (report.chords) out.push(`${plural(report.chords, "chord line")} removed`);
  if (report.timestamps) out.push(`${plural(report.timestamps, "timestamp")} removed`);
  if (report.credits) out.push(`${plural(report.credits, "credit line")} removed`);
  if (report.repeats) out.push(`${plural(report.repeats, "repeated line")} written out`);
  if (report.split && by === "rules") out.push(`${plural(report.split, "long line")} split`);
  if (!report.labelled && by === "rules") out.push("Verse and chorus found");
  return out;
}

/** Shown above the lyrics editor after the box's lyrics were tidied. */
export function TidyNote({ result, isDuet }: { result: TidyLyricsResult; isDuet: boolean }) {
  const list = changes(result);
  return (
    <Card className="mb-5 px-4 py-4 sm:px-5">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent/12 text-accent" aria-hidden>
          <ListMusic className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Your lyrics, ready to sing</p>
          <p className="mt-0.5 text-[13px] text-muted">
            <span className="tabular-nums">{plural(result.lyrics.lines.length, "line")}</span> · {shapeOf(result.lyrics)}
          </p>
          {list.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="What was tidied">
              {list.map((c) => (
                <li key={c} className="rounded-full bg-fg/[0.06] px-2.5 py-1 text-[12px] text-muted">
                  {c}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[13px] text-muted">
            Your words stay as you wrote them. Check the sections{isDuet ? " and who sings each line" : ""}, then tap Next.
          </p>
          {result.report.cut > 0 && (
            <p className="mt-2 text-[13px] text-warning">
              One song holds about 8 minutes ({LIMITS.linesMax} lines), so the last {plural(result.report.cut, "line")} were left out.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
