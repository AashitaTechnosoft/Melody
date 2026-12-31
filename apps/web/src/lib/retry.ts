/**
 * A step that fails for a reason that can pass is run again by itself, before anyone is asked to: a dropped
 * connection, a server restarting on a new release, a slip of the AI or the music server.
 */
import { ApiError } from "@/lib/api";

/** A job the server ran and gave up on (a song, a video). */
export class JobFailed extends Error {}

/** The waits before the second and third try: long enough for a restarting server to come back. */
const WAITS_MS = [3_000, 15_000];

/** The same request would only meet these again. */
const LASTING = new Set(["ai_no_credit", "ai_auth", "ai_model", "ai_not_configured", "music_not_configured", "recite_unavailable", "video_unavailable", "dedications_unavailable", "storage_full"]);

export function passing(err: unknown): boolean {
  if (err instanceof JobFailed) return true;
  if (!(err instanceof ApiError) || LASTING.has(err.code)) return false;
  // video_busy: the video before is still being made. 429: too much at once, not for long.
  return err.unreachable || err.status >= 500 || err.code === "song_failed" || err.code === "video_busy" || (err.status === 429 && (err.retryAfterSec ?? 0) <= 15);
}

/** Runs `step`, and again when what stopped it can pass. `stopped`: nobody is waiting for it any more. */
export async function withRetry<T>(step: () => Promise<T>, stopped: () => boolean): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await step();
    } catch (err) {
      if (i >= WAITS_MS.length || stopped() || !passing(err)) throw err;
      await new Promise((r) => setTimeout(r, WAITS_MS[i]));
      if (stopped()) throw err;
    }
  }
}
