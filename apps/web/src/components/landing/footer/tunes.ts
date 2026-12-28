import type { MidiNote } from "@songmate/shared";

/*
 * The footer player's own little tunes, written for Melody (pentatonic phrases over a soft bass), so the
 * play button has something of ours to play. `[note, beats]`, played one after another.
 */

type Line = [midi: number, beats: number][];

export type Tune = { notes: MidiNote[]; endMs: number };

function tune(bpm: number, melody: Line, bass: Line): Tune {
  const beat = 60_000 / bpm;
  let endMs = 0;
  const lay = (line: Line, velocity: number) => {
    let at = 0;
    return line.map(([midi, beats]) => {
      const note = { midi, startMs: Math.round(at), durMs: Math.round(beats * beat * 0.92), velocity };
      at += beats * beat;
      endMs = Math.max(endMs, at);
      return note;
    });
  };
  const notes = [...lay(melody, 96), ...lay(bass, 48)].sort((a, b) => a.startMs - b.startMs);
  // A moment for the last note to die away.
  return { notes, endMs: Math.round(endMs + 500) };
}

export const TUNES: Tune[] = [
  tune(
    100,
    [[67, 1], [69, 0.5], [72, 1.5], [69, 0.5], [67, 0.5], [64, 1], [62, 0.5], [64, 0.5], [67, 2], [69, 0.5], [72, 0.5], [74, 1], [76, 1.5], [74, 0.5], [72, 1], [69, 1], [72, 2]],
    [[48, 4], [45, 4], [53, 4], [43, 4], [48, 2]],
  ),
  tune(
    88,
    [[69, 1], [72, 1], [76, 1.5], [74, 0.5], [72, 1], [74, 0.5], [72, 0.5], [69, 2], [67, 1], [69, 0.5], [72, 0.5], [69, 1], [67, 0.5], [64, 0.5], [69, 2.5]],
    [[45, 4], [41, 4], [43, 4], [45, 4]],
  ),
  tune(
    132,
    [[60, 0.5], [64, 0.5], [67, 0.5], [72, 0.5], [69, 0.5], [72, 0.5], [67, 1], [62, 0.5], [64, 0.5], [69, 0.5], [74, 0.5], [72, 0.5], [69, 0.5], [67, 1], [64, 0.5], [67, 0.5], [72, 0.5], [76, 0.5], [74, 0.5], [72, 0.5], [69, 0.5], [67, 0.5], [72, 2]],
    [[48, 4], [50, 4], [45, 4], [43, 2], [48, 4]],
  ),
];
