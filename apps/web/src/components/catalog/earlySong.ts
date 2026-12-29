"use client";

/**
 * A searched song before its karaoke is made: its words from LRCLIB, and who sings it as far as the names
 * tell. The song page and the studio use these until the song is ready.
 */

import { useEffect, useState } from "react";
import { LrcLib, parseLrc } from "api/src/catalog/lrclib.ts";
import { inLatin } from "api/src/catalog/readable.ts";
import { singersIn } from "api/src/catalog/singers.ts";
import type { LyricLine, Part } from "@songmate/shared";
import type { SingVersion } from "@/lib/versions";
import { tr } from "@/lib/words";

export interface Words {
  lines: { startMs: number; text: string }[];
  /** The lines have their times. */
  timed: boolean;
}

// Only the address and the time limit: a browser may not set the User-Agent the server sends.
const lrclib = new LrcLib({ fetch: (url, init) => fetch(url, { signal: init?.signal }) });

const URDU = /\p{Script=Arabic}/u;

/**
 * The song's words from LRCLIB: timed if it has them, else plain; null when it has neither. Old Hindi songs
 * are often timed only in Urdu script: those times are then put on the Latin words, when there are some.
 */
export async function findWords(title: string, artist: string, durationMs: number): Promise<Words | null> {
  const all = await lrclib.find(title, artist, durationMs);
  const timed = all.find((c) => !URDU.test(c.synced));
  if (timed) return { timed: true, lines: parseLrc(timed.synced).entries };
  const plain = await lrclib.findPlain(title, artist, durationMs).catch((err) => {
    if (!all.length) throw err;
    return [];
  });
  const readable = plain.filter((p) => !URDU.test(p.lines.join(" ")));
  if (all[0]) {
    const urdu = parseLrc(all[0].synced).entries;
    for (const p of readable) {
      const lines = inLatin(urdu, p.lines);
      if (lines) return { timed: true, lines };
    }
    if (!readable.length) return { timed: true, lines: urdu };
  }
  const best = readable[0] ?? plain[0];
  return best ? { timed: false, lines: best.lines.map((text) => ({ startMs: 0, text })) } : null;
}

/** A line is held no longer than this: what follows a longer gap is music. */
const LINE_MAX_MS = 8000;

/** The words as the studio's lyric lines: no notes, those come with the karaoke. */
export function earlyLines(words: Words, songId: string, part: Part, durationMs: number): LyricLine[] {
  const all = words.lines;
  return all.flatMap((l, i): LyricLine[] => {
    const text = l.text.trim();
    // An empty timed line only marks where the line before it ends.
    if (!text) return [];
    const next = all.slice(i + 1).find((n) => n.startMs > l.startMs)?.startMs ?? durationMs;
    const endMs = words.timed ? Math.max(l.startMs + 1, Math.min(next, l.startMs + LINE_MAX_MS)) : 0;
    return [{ id: `${songId}-early-${i}`, section: "verse", text, part, startMs: words.timed ? l.startMs : 0, endMs, notes: [] }];
  });
}

/** The words of a song, looked up once: undefined while looking, null when there are none. */
export function useWords(title: string, artist: string, durationMs: number) {
  const [found, setFound] = useState<Words | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    findWords(title, artist, durationMs).then(
      (w) => live && setFound(w),
      () => live && setFound(null),
    );
    return () => {
      live = false;
    };
  }, [title, artist, durationMs]);
  return found;
}

/**
 * Who sings, from the names in the video's title and artist, and the one version that can be sung before
 * the song has been listened to: the singer's own, as recorded.
 */
export function earlyVersion(originalTitle: string, artist: string): { kind: "male" | "female" | "duet" | "unknown"; version: SingVersion } {
  const { genders } = singersIn(`${originalTitle} ${artist}`);
  const kind = genders.length > 1 ? "duet" : (genders[0] ?? "unknown");
  const sing = { transpose: 0, original: true } as const;
  const version: SingVersion =
    kind === "male" || kind === "female"
      ? { ...sing, id: kind, voice: kind, choice: "solo", label: tr("makeLib", kind === "male" ? "versionMale" : "versionFemale"), caption: tr("makeLib", kind === "male" ? "versionOriginalHe" : "versionOriginalShe") }
      : kind === "duet"
        ? { ...sing, id: "both", voice: "both", choice: "both", label: tr("makeLib", "versionBothParts"), caption: tr("makeLib", "versionBothPartsCaption") }
        : { ...sing, id: "both", voice: "both", choice: "solo", label: tr("catalogSong", "originalVersion"), caption: tr("catalogSong", "originalCaption") };
  return { kind, version };
}
