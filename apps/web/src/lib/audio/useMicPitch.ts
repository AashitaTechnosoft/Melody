"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { micErrorMessage, PitchTracker, type PitchFrame } from "./mic";

export type MicStatus = "idle" | "starting" | "listening" | "error";

const SILENT: PitchFrame = { hz: null, midi: null, clarity: 0, rms: 0 };

/**
 * React wrapper around PitchTracker. `onFrame` runs on every analysis tick
 * (~25×/s) and can read/write refs; `frame` is the latest reading as state.
 */
export function useMicPitch(onFrame?: (f: PitchFrame) => void, intervalMs = 40) {
  const [status, setStatus] = useState<MicStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<PitchFrame>(SILENT);
  const trackerRef = useRef<PitchTracker | null>(null);
  const onFrameRef = useRef(onFrame);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  const start = useCallback(async (): Promise<boolean> => {
    if (trackerRef.current?.running) return true;
    trackerRef.current?.stop(); // still opening: only the newest start counts
    setStatus("starting");
    setError(null);
    const tracker = new PitchTracker((f) => {
      setFrame(f);
      onFrameRef.current?.(f);
    }, intervalMs);
    trackerRef.current = tracker;
    try {
      const live = await tracker.start();
      if (!live || trackerRef.current !== tracker) return false;
      setStatus("listening");
      return true;
    } catch (err) {
      tracker.stop();
      if (trackerRef.current !== tracker) return false; // stopped meanwhile
      trackerRef.current = null;
      setError(micErrorMessage(err));
      setStatus("error");
      return false;
    }
  }, [intervalMs]);

  const stop = useCallback(() => {
    trackerRef.current?.stop();
    trackerRef.current = null;
    setFrame(SILENT);
    setStatus((s) => (s === "error" ? s : "idle"));
  }, []);

  /** The live MediaStream (for MediaRecorder), if listening. */
  const getStream = useCallback(() => trackerRef.current?.stream ?? null, []);

  // Next keeps the page alive (hidden) after leaving it, so this also resets what it shows on return.
  useEffect(() => stop, [stop]);

  return { status, error, frame, start, stop, getStream, listening: status === "listening" };
}
