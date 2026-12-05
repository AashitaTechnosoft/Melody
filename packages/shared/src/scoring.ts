import { centsOff } from './music.ts';
import type { LineScore, LyricLine, PitchSample, Part, SingChoice, TakeScore } from './types.ts';

/** Lines the user is responsible for, given their part choice. */
export function linesForChoice(lines: LyricLine[], choice: SingChoice): LyricLine[] {
  return lines.filter((l) => isUserLine(l.part, choice));
}

/** `solo` and `both` ("Both parts") sing every line; `male` / `female` sing their own and the shared ones. */
export function isUserLine(part: Part, choice: SingChoice): boolean {
  return choice === 'solo' || choice === 'both' || part === 'both' || part === choice;
}

/** Room kept at the guide level before and after the user's own lines (singers come in early and hold on). */
export const OWN_VOCAL_PRE_MS = 150;
export const OWN_VOCAL_POST_MS = 250;
/** The user's spans this close together, with no partner line between them, are joined. */
const OWN_VOCAL_JOIN_MS = 300;

/**
 * Songs from search have one vocal track, so when the user sings one part of a duet the players turn
 * that vocal down to the guide level during these spans and leave it full elsewhere: the user's lines,
 * a little either side but never into a partner's line, joined across short gaps. Sorted, apart.
 */
export function ownVocalSpans(lines: LyricLine[], choice: SingChoice): { startMs: number; endMs: number }[] {
  const timed = lines.filter((l) => l.endMs > l.startMs).sort((a, b) => a.startMs - b.startMs);
  const partner = timed.filter((l) => !isUserLine(l.part, choice));
  const spans: { startMs: number; endMs: number }[] = [];
  for (const l of timed) {
    if (!isUserLine(l.part, choice)) continue;
    let before = 0;
    let after = Infinity;
    for (const p of partner) {
      if (p.endMs <= l.startMs) before = Math.max(before, p.endMs);
      if (p.startMs >= l.endMs) after = Math.min(after, p.startMs);
    }
    const startMs = Math.max(before, l.startMs - OWN_VOCAL_PRE_MS);
    const endMs = Math.min(after, l.endMs + OWN_VOCAL_POST_MS);
    const last = spans.at(-1);
    const partnerBetween = last && partner.some((p) => p.startMs < startMs && p.endMs > last.endMs);
    if (last && startMs - last.endMs <= OWN_VOCAL_JOIN_MS && !partnerBetween) last.endMs = Math.max(last.endMs, endMs);
    else spans.push({ startMs, endMs });
  }
  return spans;
}

/** Cents tolerance counted as "on pitch". Octave errors are forgiven (singer in another octave). */
const ON_PITCH_CENTS = 50;

function foldOctave(cents: number): number {
  // Map to [-600, 600) so singing an octave below/above counts as the same note.
  return ((((cents + 600) % 1200) + 1200) % 1200) - 600;
}

/**
 * Scores a take: compares sung pitch samples with the target melody of the user's lines.
 * `transpose` is the semitone shift applied in the studio.
 */
export function scoreTake(
  lines: LyricLine[],
  samples: PitchSample[],
  choice: SingChoice,
  transpose = 0,
): TakeScore {
  const mine = linesForChoice(lines, choice);
  const lineScores: LineScore[] = [];
  let stabilitySum = 0;
  let stabilityCount = 0;

  for (const line of mine) {
    let onPitch = 0;
    let total = 0;
    let voiced = 0;
    let centsSum = 0;
    let firstVoicedDelay: number | null = null;

    for (const note of line.notes) {
      const inNote = samples.filter((s) => s.tMs >= note.startMs && s.tMs < note.startMs + note.durMs);
      const target = note.midi + transpose;
      const cents: number[] = [];
      for (const s of inNote) {
        total++;
        if (s.hz == null) continue;
        voiced++;
        if (firstVoicedDelay == null) firstVoicedDelay = s.tMs - line.startMs;
        const c = foldOctave(centsOff(s.hz, target));
        cents.push(c);
        centsSum += c;
        if (Math.abs(c) <= ON_PITCH_CENTS) onPitch++;
      }
      if (cents.length > 2) {
        const mean = cents.reduce((a, b) => a + b, 0) / cents.length;
        const sd = Math.sqrt(cents.reduce((a, b) => a + (b - mean) ** 2, 0) / cents.length);
        stabilitySum += Math.max(0, 100 - sd);
        stabilityCount++;
      }
    }

    const accuracy = total === 0 ? 0 : Math.round((onPitch / total) * 100);
    const coverage = total === 0 ? 0 : voiced / total;
    const delay = firstVoicedDelay ?? 1000;
    const timing = Math.round(Math.max(0, Math.min(100, coverage * 100 - Math.max(0, delay - 150) / 10)));
    const avgCentsOff = voiced === 0 ? 0 : Math.round(centsSum / voiced);

    let verdict: LineScore['verdict'] = 'good';
    if (coverage < 0.2) verdict = 'missed';
    else if (accuracy >= 80) verdict = 'great';
    else if (delay > 400) verdict = 'late';
    else if (avgCentsOff > 30) verdict = 'sharp';
    else if (avgCentsOff < -30) verdict = 'flat';

    lineScores.push({ lineId: line.id, accuracy, timing, avgCentsOff, verdict });
  }

  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const pitch = avg(lineScores.map((l) => l.accuracy));
  const timing = avg(lineScores.map((l) => l.timing));
  const stability = stabilityCount ? Math.round(stabilitySum / stabilityCount) : 0;
  const overall = Math.round(pitch * 0.6 + timing * 0.25 + stability * 0.15);

  const trickySpots = [...lineScores]
    .filter((l) => l.verdict !== 'great')
    .sort((a, b) => a.accuracy - b.accuracy)
    .slice(0, 3)
    .map((l) => l.lineId);

  return { overall, pitch, timing, stability, lines: lineScores, trickySpots, tips: tipsFor(lineScores) };
}

function tipsFor(lines: LineScore[]): string[] {
  const tips: string[] = [];
  const count = (v: LineScore['verdict']) => lines.filter((l) => l.verdict === v).length;
  if (count('flat') >= 2) tips.push('You tend to go flat on longer notes — support with more breath and think "up" as you hold.');
  if (count('sharp') >= 2) tips.push('Some notes are sharp — relax your throat and avoid pushing on higher notes.');
  if (count('late') >= 2) tips.push('Entries are a little late — breathe in one beat before each line starts.');
  if (count('missed') >= 1) tips.push('A few lines were missed — try the slower tempo (0.85×) and loop those lines.');
  if (tips.length === 0) tips.push('Great control! Try transposing up +1 to stretch your range.');
  return tips;
}
