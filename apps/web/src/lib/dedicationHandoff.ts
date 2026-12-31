/**
 * Create, pressed on the For someone form or on home: the shayari is written and saved, and its screen then
 * makes the song and video as soon as it opens.
 */
import type { Dedication, DedicationPerson, ReciteVoice } from "@songmate/shared";
import { api } from "@/lib/api";
import { newId } from "@/lib/ideas";

/** The dedication whose video is to be made as soon as its screen opens, and the voice picked for it. */
// Kept for the tab too: a page that has to reload on the way (a new release, a failed load) still starts it.
const KEY = "melody:dedication-to-make";

type ToMake = { id: string; voice?: ReciteVoice };
let held: ToMake | null = null;

function toMake(): ToMake | null {
  if (held) return held;
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null") as ToMake | null;
  } catch {
    return null;
  }
}

function setToMake(next: ToMake | null): void {
  held = next;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    // No storage: it is still held here.
  }
}

/** Writes the shayari and saves the dedication. Its id, or null when the press was dropped on the way. */
export async function createDedication(
  { person, photoIds, credit, voice }: { person: DedicationPerson; photoIds: string[]; credit: Dedication["credit"]; voice?: ReciteVoice },
  signal: AbortSignal,
): Promise<string | null> {
  const [tribute] = (await api.suggestTribute({ person, photoIds, count: 1 }, signal)).takes;
  if (signal.aborted || !tribute) return null;
  const id = newId();
  await api.saveDedication(id, { person, photoIds, tribute, credit });
  setToMake({ id, voice });
  return id;
}

/** The voice picked where Create was pressed (home), for that dedication's screen to start on. */
export const voiceToMake = (id: string) => (toMake()?.id === id ? toMake()?.voice : undefined);

/** True once for that dedication: a later visit or a reload does not start it again. */
export function takeMakeOnOpen(id: string): boolean {
  if (toMake()?.id !== id) return false;
  setToMake(null);
  return true;
}
