"use client";

import { useEffect, useMemo, useState } from "react";
import { DEDICATION_INPUT_LIMITS, mergePersonReading, type PersonReading } from "@songmate/shared";
import { api } from "@/lib/api";

/** How long typing must pause before the words are read here, and then asked of the server. */
const QUICK_MS = 500;
const ASK_MS = 700;

/** The server's readings already fetched in this tab, by the words: going back and forth asks once. */
const cache = new Map<string, PersonReading>();

/**
 * Who the shayari is for, read from what is written about them: at once by its marks (mergePersonReading),
 * then by the server's AI (POST /api/dedications/read). Without an AI the first reading is what there is.
 * `busy`: the server is being asked. `settled`: these words have had their answer, so a name still
 * missing is not coming.
 */
export function usePersonReading(details: string) {
  const text = details.trim();
  const [paused, setPaused] = useState("");
  const [server, setServer] = useState<{ details: string; reading: PersonReading } | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const enough = paused.length >= DEDICATION_INPUT_LIMITS.detailsMin;

  useEffect(() => {
    const timer = setTimeout(() => setPaused(text), QUICK_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (!enough) return;
    const ctrl = new AbortController();
    const hit = cache.get(paused);
    const timer = setTimeout(
      () => {
        if (!hit) setAsking(paused);
        (hit ? Promise.resolve(hit) : api.readPerson(paused, ctrl.signal)).then(
          (reading) => {
            cache.set(paused, reading);
            if (ctrl.signal.aborted) return;
            setServer({ details: paused, reading });
            setAnswered(paused);
          },
          (err: unknown) => {
            if (ctrl.signal.aborted) return;
            console.warn("[person]", err);
            setAnswered(paused);
          },
        );
      },
      hit ? 0 : ASK_MS,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [paused, enough]);

  const reading = useMemo(() => mergePersonReading(paused, enough ? server : null), [paused, enough, server]);
  return { reading, busy: asking === text && answered !== text, settled: enough && paused === text && answered === text };
}
