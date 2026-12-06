"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * Song time in ms of what the singer hears right now: the player's position, less the time sound
 * takes to reach the ears, less the song's lyrics offset. Read it every frame; React state is too slow.
 */
export type Clock = () => number;

/** Lyrics early / late: one tap moves them this much, up to MAX_LYRICS_OFFSET_MS either way. */
export const LYRICS_OFFSET_STEP_MS = 50;
export const MAX_LYRICS_OFFSET_MS = 2000;
/** Headphones delay: steps, the most, and what Bluetooth headphones usually add. */
export const PHONES_DELAY_STEP_MS = 25;
export const MAX_PHONES_DELAY_MS = 500;
export const BLUETOOTH_DELAY_MS = 200;

/** Calls `draw` with the clock's time before the first paint, after every render and on every animation frame. */
export function useFrame(clock: Clock, draw: (t: number) => void) {
  const ref = useRef({ clock, draw });
  useLayoutEffect(() => {
    ref.current = { clock, draw };
    draw(clock());
  });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      ref.current.draw(ref.current.clock());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
}
