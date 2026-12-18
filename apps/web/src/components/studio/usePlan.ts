"use client";

import { useEffect, useState } from "react";
import type { MakePhotoVideoInput, PhotoRef, PhotoVideoPlan, VideoLength, VideoRange } from "@songmate/shared";
import { api, ApiError } from "@/lib/api";

/** Waits this long after a change before asking for the plan again. */
const PLAN_DELAY_MS = 250;

/** Servers from before the plan answer 404 or 405: the setup then goes without it. */
const noPlan = (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 405);

type Groups = Pick<MakePhotoVideoInput, "opening" | "closing" | "returns">;

/** The plan for these photos at this length (and part, for 'custom') and in these groups: the last one stays in view while the next is on its way. */
export function usePlan(photos: PhotoRef[], songId: string, length: VideoLength, range: VideoRange | null = null, groups: Groups = {}) {
  const ids = photos.map((p) => p.id).join(",");
  const grouped = JSON.stringify(groups);
  const from = range ? Math.round(range.startMs) : -1;
  const to = range ? Math.round(range.endMs) : -1;
  const [attempt, setAttempt] = useState(0);
  const [gone, setGone] = useState(false);
  const [result, setResult] = useState<{ key: string; plan?: PhotoVideoPlan; error?: unknown } | null>(null);
  const key = `${songId}|${length}|${from}-${to}|${ids}|${grouped}|${attempt}`;

  useEffect(() => {
    if (gone || !ids) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      const part = from >= 0 && to > from ? { range: { startMs: from, endMs: to } } : {};
      api.planPhotoVideo({ photoIds: ids.split(","), songId, length, ...part, ...(JSON.parse(grouped) as Groups) }, ctrl.signal).then(
        (plan) => {
          if (!ctrl.signal.aborted) setResult({ key, plan });
        },
        (error: unknown) => {
          if (ctrl.signal.aborted) return;
          if (noPlan(error)) setGone(true);
          else setResult((r) => ({ key, plan: r?.plan, error }));
        },
      );
    }, PLAN_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, ids, songId, length, from, to, grouped, gone]);

  const current = result?.key === key;
  return {
    /** The newest plan there is (maybe for the previous length, while `loading`). */
    plan: result?.plan ?? null,
    loading: !gone && !current,
    error: current ? result?.error : undefined,
    gone,
    retry: () => setAttempt((n) => n + 1),
  };
}
