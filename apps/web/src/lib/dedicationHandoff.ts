/**
 * What was typed on the home page under "For someone", handed to that page's form. Kept in memory only
 * (it is about a person), for the one move from page to page.
 */
import { useSyncExternalStore } from "react";
import type { DedicationOccasion } from "@songmate/shared";

export interface DedicationStart {
  /** Their name and what makes them special; empty: not typed. */
  name: string;
  details: string;
  /** Null: none picked, so the form reads it from the words. */
  occasion: DedicationOccasion | null;
}

let waiting: DedicationStart | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export function handToDedication(start: DedicationStart): void {
  waiting = start;
  tell();
}

/** The form has taken it. */
export function takenByDedication(start: DedicationStart): void {
  if (waiting !== start) return;
  waiting = null;
  tell();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useDedicationStart = () =>
  useSyncExternalStore(
    subscribe,
    () => waiting,
    () => null,
  );

/** The dedication whose video is to be made as soon as its screen opens (Create was pressed on the form). */
let toMake: string | null = null;

export function makeOnOpen(id: string): void {
  toMake = id;
}

/** True once for that dedication: a later visit or a reload does not start it again. */
export function takeMakeOnOpen(id: string): boolean {
  if (toMake !== id) return false;
  toMake = null;
  return true;
}
