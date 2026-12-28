"use client";

/** Making a song, on the Create page and on home: the wait while its lyrics are written, the song itself, and why it wasn't made. */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { SongLyrics, VoiceProfile } from "@songmate/shared";
import { api, errorMessage, isApiError } from "@/lib/api";
import { createDraft, keys } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { invalidate } from "@/lib/query";
import { InlineError } from "@/components/ApiState";
import { rememberJob } from "@/components/songs/generation";
import { Notice } from "@/components/ui";
import { keyFor, markSong, toInput, type CreateForm } from "./useCreateForm";
import { WritingArt } from "./WritingArt";

/** Shown while the AI writes: lines appearing under the idea, how long it takes, and a running clock so it doesn't look stuck. */
export function Writing({ idea }: { idea: string }) {
  const t = useT("createScreen");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-8 py-12 text-center sm:py-16">
      <WritingArt idea={idea.trim().slice(0, 60)} />
      <div role="status">
        <p className="text-2xl leading-tight font-bold tracking-[-0.03em]">{t("writingTitle")}</p>
        <p className="mt-2 text-[15px] text-muted">{t("writingSub")}</p>
      </div>
      <p className="-mt-4 text-[13px] text-muted tabular-nums" aria-hidden>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
    </div>
  );
}

/**
 * The form's lyrics as a song: the draft, then its music is started. The form is the idea that is open
 * (setForm). `onDrafted` is told once the draft is there. Resolves to the page showing the song being made.
 */
export async function makeSong({
  form,
  lyrics,
  hasRecording,
  profile,
  onDrafted,
}: {
  form: CreateForm;
  lyrics: SongLyrics;
  hasRecording: boolean;
  profile: VoiceProfile | null;
  onDrafted?: () => void;
}): Promise<string> {
  const generationId = form.suggestions?.find((s) => s.id === form.picked)?.generationId;
  const input = { ...toInput(form, lyrics, hasRecording), ...(profile ? { voiceProfile: profile } : {}), ...(generationId ? { generationId } : {}) };
  const song = await createDraft(input, { idempotencyKey: keyFor(JSON.stringify(input)) });
  markSong(song.id);
  onDrafted?.();
  // The lyrics are already agreed on, so start the music. If that fails, the next page has a button for it.
  const jobId = await api.generate(song.id, { alternative: true }).then(
    (r) => {
      rememberJob(song.id, r.jobId);
      return r.jobId;
    },
    () => null,
  );
  invalidate(keys.songs);
  return `/app/songs/${song.id}/generating${jobId ? `?job=${jobId}` : ""}`;
}

/** Why the song wasn't created. */
export function CreateError({ error, onRetry }: { error: unknown; onRetry: () => unknown }) {
  const t = useT("createScreen");
  if (isApiError(error, "no_voice_recording"))
    return (
      <Notice tone="warn">
        <p className="font-semibold">{t("noVoiceTitle")}</p>
        <p className="text-muted">{t("noVoiceBody")}</p>
        <Link href="/app/voice-test" className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline">
          {t("takeVoiceTest")}
        </Link>
      </Notice>
    );
  if (isApiError(error, "ai_refused"))
    return (
      <Notice tone="error">
        <p className="font-semibold">{t("tryDifferent")}</p>
        <p className="text-muted">{errorMessage(error)}</p>
      </Notice>
    );
  return <InlineError error={error} onRetry={isApiError(error, "validation_error") ? undefined : onRetry} />;
}
