"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** After this many texts the next one is only written when asked for: most people have stopped looking. */
export const SPARES_UNTIL = 4;

interface SpareOptions<T> {
  /** What the texts are written from; null: nothing to write. Another key drops the text made for the last one. */
  from: string | null;
  /** Write the next one ahead, in the background. */
  ahead: boolean;
  /** How many texts there are: one more shown means the next can be written. */
  count: number;
  make: (signal: AbortSignal) => Promise<T>;
  /** Puts the text on screen. */
  show: (item: T) => void;
}

/**
 * One more text, written in the background while the person reads the first, so "Another version" has it
 * at once. Asked for before it is ready, it is shown as soon as it is. A failure in the background is
 * silent; the person's own tap tries again and shows the error.
 */
export function useSpare<T>({ from, ahead, count, make, show }: SpareOptions<T>) {
  const [ready, setReady] = useState<{ from: string; item: T } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const running = useRef<AbortController | null>(null);
  /** The person tapped and is waiting for the one being written. */
  const wanted = useRef(false);
  /** The background try failed for this key and count: not tried again by itself. */
  const failed = useRef<string | null>(null);
  const latest = useRef({ make, show });
  useLayoutEffect(() => {
    latest.current = { make, show };
  });

  const write = useCallback(async (key: string, n: number) => {
    if (running.current) return;
    const ctrl = new AbortController();
    running.current = ctrl;
    try {
      const item = await latest.current.make(ctrl.signal);
      if (running.current !== ctrl) return;
      if (wanted.current) latest.current.show(item);
      else setReady({ from: key, item });
    } catch (err) {
      if (running.current !== ctrl) return;
      failed.current = `${n} ${key}`;
      if (wanted.current) setError(err);
    } finally {
      if (running.current === ctrl) {
        running.current = null;
        wanted.current = false;
        setWaiting(false);
      }
    }
  }, []);

  // Another key, or leaving the page (Next keeps it alive but hidden): what is being written is no longer wanted.
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
      wanted.current = false;
      setWaiting(false);
      setError(null);
    },
    [from],
  );

  const spare = ready && ready.from === from ? ready.item : null;
  const has = spare !== null;
  useEffect(() => {
    if (from === null || !ahead || has || failed.current === `${count} ${from}`) return;
    void write(from, count);
  }, [from, ahead, has, count, write]);

  /** The next text: at once when it is ready, or as soon as it is written. */
  function another() {
    if (from === null) return;
    setError(null);
    if (spare !== null) {
      setReady(null);
      show(spare);
      return;
    }
    wanted.current = true;
    setWaiting(true);
    void write(from, count);
  }

  return { another, ready: has, waiting, error };
}
