"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";
const watchMotion = (changed: () => void) => {
  const query = window.matchMedia(REDUCE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Whether this person asked for less movement; false while the page is rendered on the server. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(watchMotion, () => window.matchMedia(REDUCE).matches, () => false);
}

/**
 * A beat for the landing page's moving parts: counts up every `ms` (400 in the design) while the page is
 * open. Starts from 0 again when `reset` changes (the language does: every karaoke starts over).
 * With reduced motion it stays at a large count, so karaoke and typing show finished, unless
 * `evenReduced` is set: then it keeps counting (for parts that only swap content, without moving).
 */
export function useTick(ms = 400, reset?: unknown, evenReduced = false): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    if (!evenReduced && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setN(10_000);
      return;
    }
    const id = setInterval(() => setN((v) => v + 1), ms);
    return () => clearInterval(id);
  }, [ms, reset, evenReduced]);
  return n;
}
