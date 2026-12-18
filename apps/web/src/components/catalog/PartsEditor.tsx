"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import type { Part, Song } from "@songmate/shared";
import { api, errorMessage } from "@/lib/api";
import { cacheSong } from "@/lib/data";
import { partColor, tint } from "@/lib/theme";
import { soloSinger } from "@/lib/versions";
import { Button, Card, Notice, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** `label`: a key in the catalogParts area. */
const CHOICES = [
  { part: "male", label: "him" },
  { part: "female", label: "her" },
  { part: "both", label: "both" },
] as const satisfies readonly { part: Part; label: string }[];

/** Lines with the same words (a chorus sung again) are sung by the same voice. */
const sameWords = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** Each line's part as the user sees it: a solo's lines (all "both") belong to its singer. */
function shownParts(song: Song): Part[] {
  const solo = song.isDuet ? null : soloSinger(song);
  return song.lines.map((l) => (solo && l.part === "both" ? solo : l.part));
}

/**
 * "Who sings which line?" for a song from search: Him / Her / Both on each line (lines with the same
 * words change together), a play button to hear the line, and Save (PUT /api/songs/:id/parts). Saving,
 * even unchanged, confirms the lines, which verifies the song. `onDone` closes it: after a save, or from
 * Close / Cancel (which drops unsaved changes).
 */
export function PartsEditor({ song, onDone }: { song: Song; onDone?: () => void }) {
  const t = useT("catalogParts");
  const initial = useMemo(() => shownParts(song), [song]);
  const [parts, setParts] = useState<Part[]>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const changed = parts.some((p, i) => p !== initial[i]);
  const verified = song.catalog?.voices?.verified ?? false;
  const { playing, toggle } = useLinePlayer(song);

  const setPart = (i: number, part: Part) => {
    const key = sameWords(song.lines[i].text);
    setParts((prev) => prev.map((p, j) => (j === i || (key && sameWords(song.lines[j].text) === key) ? part : p)));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      cacheSong(await api.setSongParts(song.id, parts));
      onDone?.();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <Card className="divide-y divide-line overflow-hidden">
        {song.lines.map((line, i) => (
          <div key={line.id} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
            <button
              type="button"
              onClick={() => toggle(i)}
              aria-label={playing === i ? t("stop") : t("playLine", { n: i + 1 })}
              className="grid size-9 shrink-0 place-items-center rounded-full bg-fg/[0.06] text-fg transition-colors duration-150 hover:bg-fg/[0.1] focus-visible:outline-2 focus-visible:outline-accent"
            >
              {playing === i ? <Square className="size-3.5" fill="currentColor" /> : <Play className="size-4" />}
            </button>
            <p className="min-w-0 flex-1 text-[15px] leading-snug break-words">{line.text}</p>
            <div role="group" aria-label={t("whoSingsLine", { n: i + 1 })} className="flex shrink-0 gap-1 rounded-[12px] bg-fg/[0.05] p-0.5">
              {CHOICES.map(({ part, label }) => {
                const on = parts[i] === part;
                return (
                  <button
                    key={part}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPart(i, part)}
                    className={cx("h-8 min-w-11 rounded-[10px] px-2 text-[13px] transition-colors duration-150", on ? "font-semibold" : "text-muted hover:text-fg")}
                    style={on ? { color: partColor[part], background: tint(partColor[part], 16) } : undefined}
                  >
                    {t(label)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </Card>
      {error != null && (
        <Notice tone="error" className="mt-3">
          {errorMessage(error)}
        </Notice>
      )}
      <div className="mt-3 flex flex-wrap gap-2.5">
        {(changed || !verified) && (
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {changed ? t("save") : t("theseRight")}
          </Button>
        )}
        {changed && (
          <Button variant="ghost" onClick={() => setParts(initial)} disabled={saving}>
            {t("undoChanges")}
          </Button>
        )}
        {onDone && (
          <Button variant="ghost" onClick={onDone} disabled={saving}>
            {changed ? t("cancel") : t("close")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Plays one line of the original recording at a time. */
function useLinePlayer(song: Song) {
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Bumped on every play / stop, so a line that was still loading or starting can't stop the next one.
  const run = useRef(0);
  const url = song.audio?.full ?? song.audio?.maleVocal ?? song.audio?.femaleVocal;

  const stop = () => {
    run.current++;
    clearTimeout(timer.current);
    audio.current?.pause();
    setPlaying(null);
  };
  useEffect(() => stop, []);

  const toggle = (i: number) => {
    if (playing === i || !url) return stop();
    const line = song.lines[i];
    const el = (audio.current ??= new Audio());
    if (el.dataset.src !== url) {
      el.dataset.src = url;
      el.src = url;
    }
    const mine = ++run.current;
    clearTimeout(timer.current);
    el.pause();
    setPlaying(i);
    const start = () => {
      if (mine !== run.current) return;
      el.currentTime = line.startMs / 1000;
      el.play().then(
        () => {
          if (mine !== run.current) return;
          clearTimeout(timer.current);
          timer.current = setTimeout(stop, Math.max(500, line.endMs - line.startMs + 250));
        },
        () => {
          if (mine === run.current) setPlaying(null);
        },
      );
    };
    // The time can only be set once the file's length is known.
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) start();
    else el.addEventListener("loadedmetadata", start, { once: true });
  };
  return { playing: url ? playing : null, toggle };
}
