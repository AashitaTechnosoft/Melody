/**
 * Create, pressed on the For someone form or on home: the shayari is written and saved, and its screen then
 * makes the song and video as soon as it opens.
 */
import type { Dedication, DedicationPerson, ReciteVoice } from "@songmate/shared";
import { api, newIdempotencyKey } from "@/lib/api";
import { newId } from "@/lib/ideas";
import { withRetry } from "@/lib/retry";

/** The dedication whose video is being made. */
export interface Making {
  id: string;
  /** The voice picked for the shayari. */
  voice?: ReciteVoice;
  /** The video it had before this one was asked for. */
  before: string | null;
  /** The Idempotency-Key its song is drafted with, so another try doesn't write a second song. */
  songKey: string;
}

// Kept for the tab until the video is there: a page that has to reload on the way (a new release, a failed
// load) carries on by itself.
const KEY = "melody:dedication-to-make";
let held: Making | null = null;

function read(): Making | null {
  if (held) return held;
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Making | null;
  } catch {
    return null;
  }
}

function write(next: Making | null): void {
  held = next;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    // No storage: it is still held here.
  }
}

/** What was asked for and isn't made yet, for that dedication. */
export function making(id: string): Making | null {
  const now = read();
  return now?.id === id ? now : null;
}

/** Remembers that the video is asked for. One already under way keeps its key and what it had before. */
export function startMaking(id: string, voice: ReciteVoice | undefined, before: string | null): Making {
  const now = making(id);
  const next = { id, voice, before: now ? now.before : before, songKey: now?.songKey ?? newIdempotencyKey() };
  write(next);
  return next;
}

/** Made, or given up: opening the screen again starts nothing. */
export function doneMaking(id: string): void {
  if (making(id)) write(null);
}

/** Writes the shayari and saves the dedication. Its id, or null when the press was dropped on the way. */
export async function createDedication(
  { person, photoIds, credit, voice }: { person: DedicationPerson; photoIds: string[]; credit: Dedication["credit"]; voice?: ReciteVoice },
  signal: AbortSignal,
): Promise<string | null> {
  const dropped = () => signal.aborted;
  const [tribute] = (await withRetry(() => api.suggestTribute({ person, photoIds, count: 1 }, signal), dropped)).takes;
  if (signal.aborted || !tribute) return null;
  const id = newId();
  await withRetry(() => api.saveDedication(id, { person, photoIds, tribute, credit }), dropped);
  startMaking(id, voice, null);
  return id;
}
