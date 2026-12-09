"use client";

import { useCallback, useRef, useState } from "react";

/**
 * One style sample playing at a time. Render `element` once; `toggle(url)` plays or stops a sample, and
 * `failed` is the one that couldn't play. Removing the element (leaving the page) stops it.
 */
export function useSamplePlayer() {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const toggle = (url: string) => {
    const el = audio.current;
    if (!el) return;
    if (playing === url) return el.pause();
    el.src = url;
    setPlaying(url);
    setFailed(null);
    el.play().catch((err: unknown) => {
      // AbortError: paused, or another sample was started, before this one could play.
      const stopped = err instanceof DOMException && err.name === "AbortError";
      setPlaying((p) => (p === url ? null : p));
      if (!stopped) setFailed(url);
    });
  };

  const stop = useCallback(() => audio.current?.pause(), []);

  const element = <audio ref={audio} preload="none" onPause={() => setPlaying(null)} onEnded={() => setPlaying(null)} />;
  return { element, playing, failed, toggle, stop };
}

export type SamplePlayer = ReturnType<typeof useSamplePlayer>;
