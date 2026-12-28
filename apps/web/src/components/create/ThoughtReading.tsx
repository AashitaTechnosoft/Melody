"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import type { ThoughtReading } from "@songmate/shared";
import { api } from "@/lib/api";
import { useLang, useT } from "@/lib/i18n";

/** How long typing must pause before the thought is read. */
const PAUSE_MS = 1200;
/** How long "Write for me" waits for a reading before writing without one. */
const WAIT_MS = 8000;

/** Readings already fetched in this tab, by app language and thought: going back and forth asks once. */
const cache = new Map<string, ThoughtReading>();

interface Asking {
  thoughts: string;
  ctrl: AbortController;
  done: Promise<ThoughtReading | null>;
}

/**
 * Reads the thought (POST /api/thought/read) once typing pauses, and on demand before writing (`readNow`).
 * `onReading` gets each reading with the trimmed thought it was made from: the screen keeps it only if the
 * thought is still the same. A failed reading is no reading: the song or shayari is written without it.
 */
export function useThoughtReading({ text, enabled, has, onReading }: { text: string; enabled: boolean; has: boolean; onReading: (thoughts: string, reading: ThoughtReading) => void }) {
  const { shown } = useLang();
  const uiLanguage = shown === "hi" ? "hi" : "en";
  const thoughts = text.trim();
  const [busyFor, setBusyFor] = useState<string | null>(null);
  const asking = useRef<Asking | null>(null);
  const callback = useRef(onReading);
  useEffect(() => {
    callback.current = onReading;
  });

  const start = useCallback(
    (thoughts: string): Promise<ThoughtReading | null> => {
      if (asking.current?.thoughts === thoughts) return asking.current.done;
      asking.current?.ctrl.abort();
      asking.current = null;
      const key = `${uiLanguage}\n${thoughts}`;
      const hit = cache.get(key);
      if (hit) {
        callback.current(thoughts, hit);
        return Promise.resolve(hit);
      }
      const ctrl = new AbortController();
      setBusyFor(thoughts);
      const done = api
        .readThought({ thoughts, uiLanguage }, ctrl.signal)
        .then(
          (reading) => {
            cache.set(key, reading);
            if (!ctrl.signal.aborted) callback.current(thoughts, reading);
            return ctrl.signal.aborted ? null : reading;
          },
          (err: unknown) => {
            if (!ctrl.signal.aborted) console.warn("[thought]", err);
            return null;
          },
        )
        .finally(() => {
          if (asking.current?.ctrl !== ctrl) return;
          asking.current = null;
          setBusyFor(null);
        });
      asking.current = { thoughts, ctrl, done };
      return done;
    },
    [uiLanguage],
  );

  // A pause in typing reads the thought; typing on drops a reading of the older text.
  useEffect(() => {
    if (asking.current && asking.current.thoughts !== thoughts) {
      asking.current.ctrl.abort();
      asking.current = null;
    }
    if (!enabled || has) return;
    const timer = setTimeout(() => void start(thoughts), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [thoughts, enabled, has, start]);

  useEffect(() => () => asking.current?.ctrl.abort(), []);

  /** The reading of the thought as it is now (or of `other`, set a moment ago and not drawn yet), waiting at most WAIT_MS; null without one. */
  const readNow = useCallback(async (other?: string): Promise<ThoughtReading | null> => {
    const asked = other?.trim() ?? thoughts;
    if (!asked) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), WAIT_MS);
    });
    try {
      return await Promise.race([start(asked), late]);
    } finally {
      clearTimeout(timer);
    }
  }, [thoughts, start]);

  return { reading: enabled && !has && busyFor === thoughts, readNow };
}

/** Under the idea box: what the thought was understood as, or that it is being read. */
export function ReadingNote({ reading, busy, setFor }: { reading: ThoughtReading | null; busy: boolean; setFor: "song" | "shayari" | null }) {
  const t = useT("createParts");
  if ((!reading || !(reading.summary || reading.feeling)) && !busy) return null;
  return (
    <p className="mt-2 flex items-start gap-1.5 px-1 text-[13px] text-muted" aria-live="polite">
      {reading ? <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden /> : <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-hidden />}
      <span>
        {reading ? (
          <>
            <span className="text-fg">{t("understoodAs", { summary: reading.summary || reading.feeling })}</span>
            {setFor && <> {t(setFor === "song" ? "setForSong" : "setForShayari")}</>}
          </>
        ) : (
          t("understanding")
        )}
      </span>
    </p>
  );
}
