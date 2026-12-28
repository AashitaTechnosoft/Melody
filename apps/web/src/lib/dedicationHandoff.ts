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
