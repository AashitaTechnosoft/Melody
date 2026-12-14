"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, RefreshCw } from "lucide-react";
import type { Song } from "@songmate/shared";
import { api, ApiError, errorMessage, type JobView } from "@/lib/api";
import { cacheSong, keys } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { isCatalog, songHref, songSubtitle } from "@/lib/songs";
import { WithSong } from "@/components/WithSong";
import { SongCover } from "@/components/brand";
import { MusicScene } from "@/components/site/MusicScene";
import { Button, LinkButton, Notice, cx } from "@/components/ui";
import { NotifyWhenReady } from "@/components/pwa/Notifications";
import { forgetSavedJob, rememberJob, stepIndexOf, stepsFor } from "@/components/songs/generation";

const POLL_MS = 1000;

export function GeneratingScreen({ id, jobId }: { id: string; jobId?: string }) {
  return <WithSong id={id}>{(song) => <Generating key={jobId ?? "none"} song={song} initialJobId={jobId} />}</WithSong>;
}

type Phase =
  | { kind: "idle" } // draft song, nothing started yet
  | { kind: "starting" }
  | { kind: "polling"; jobId: string }
  | { kind: "watching" } // a catalog import whose job we don't know: follow the song itself
  | { kind: "failed"; message: string }
  | { kind: "error"; error: unknown }; // couldn't start the job

function Generating({ song, initialJobId }: { song: Song; initialJobId?: string }) {
  const router = useRouter();
  const catalog = isCatalog(song);
  const home = catalog ? songHref(song) : `/app/songs/${song.id}`;
  // With no ?job= we either resume (a generating song: POST generate returns its running job)
  // or wait for the user to start (a draft). An existing song has no lyrics to generate from.
  const [phase, setPhase] = useState<Phase>(() =>
    initialJobId
      ? { kind: "polling", jobId: initialJobId }
      : song.status !== "generating"
        ? { kind: "idle" }
        : { kind: catalog ? "watching" : "starting" },
  );
  const [job, setJob] = useState<JobView | null>(null);
  const [netError, setNetError] = useState<unknown>(null);

  // A ready song has nothing to generate.
  useEffect(() => {
    if (!initialJobId && song.status === "ready") router.replace(home);
  }, [initialJobId, song.status, home, router]);

  // Start (or resume) the job.
  useEffect(() => {
    if (phase.kind !== "starting") return;
    let cancelled = false;
    api
      .generate(song.id)
      .then((r) => {
        if (cancelled) return;
        invalidate(keys.songs);
        setPhase({ kind: "polling", jobId: r.jobId });
      })
      .catch((err) => !cancelled && setPhase({ kind: "error", error: err }));
    return () => {
      cancelled = true;
    };
  }, [phase.kind, song.id]);

  // Poll GET /api/jobs/:id about once a second until done/failed.
  const pollId = phase.kind === "polling" ? phase.jobId : null;
  useEffect(() => {
    if (!pollId) return;
    rememberJob(song.id, pollId); // so lists can show its progress
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const j = await api.getJob(pollId, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setJob(j);
        setNetError(null);
        if (j.status === "done") {
          forgetSavedJob(song.id);
          if (j.song) cacheSong(j.song);
          invalidate(keys.songs, keys.song(song.id), keys.me);
          timer = setTimeout(() => router.replace(home), 500);
          return;
        }
        if (j.status === "failed") {
          forgetSavedJob(song.id);
          invalidate(keys.song(song.id), keys.songs);
          setPhase({ kind: "failed", message: j.error || "Music generation failed." });
          return;
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) {
          // Unknown job (server restarted, or another account): ask the server for the song's job instead.
          forgetSavedJob(song.id);
          setPhase({ kind: catalog ? "watching" : "starting" });
          return;
        }
        // Transient problem (network, 5xx): keep polling, but say so. Back off on Retry-After.
        setNetError(err);
        timer = setTimeout(tick, err instanceof ApiError && err.retryAfterSec ? err.retryAfterSec * 1000 : POLL_MS * 2);
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [pollId, song.id, home, catalog, router]);

  // Watch an import through its song.
  useEffect(() => {
    if (phase.kind !== "watching") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const s = await api.getSong(song.id);
        if (cancelled) return;
        setNetError(null);
        if (s.status !== "generating") {
          cacheSong(s);
          if (s.status === "ready") router.replace(home);
          else setPhase({ kind: "failed", message: "The song could not be downloaded." });
          return;
        }
      } catch (err) {
        if (cancelled) return;
        setNetError(err);
      }
      timer = setTimeout(tick, POLL_MS * 2);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phase.kind, song.id, home, router]);

  const steps = stepsFor(song);
  const done = job?.status === "done";
  const stepIndex = done ? steps.length : job ? stepIndexOf(steps, job.step) : 0;
  const progress = done ? 1 : (job?.progress ?? 0) / 100;
  const stopped = phase.kind === "failed" || phase.kind === "error" || (phase.kind === "idle" && catalog);
  const idle = phase.kind === "idle" && !catalog;
  const status = done ? "Your song is ready" : stopped ? "We couldn't finish your song" : idle ? "Your lyrics are ready" : "Making your song";

  const running = !done && !stopped && !idle;
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  return (
    <div className="mx-auto flex min-h-[65vh] max-w-2xl animate-fade-up flex-col justify-center">
      {/* The music moment: waves through a bouncing disc while the song is made; the cover once it has stopped. */}
      {stopped ? (
        <SongCover song={song} size="lg" className="mx-auto mb-6 size-32! sm:size-40!" />
      ) : (
        <MusicScene height={280} notes={running} className="sm:-mx-6 sm:w-auto" />
      )}
      <div className="mx-auto w-full max-w-md">
        <div className="text-center">
          <p role="status" className="text-[15px] font-medium text-muted">
            {status}
          </p>
          <h1 className="mt-1 text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] text-balance break-words sm:text-5xl">{song.title}</h1>
          {catalog && <p className="mt-2 text-muted">{songSubtitle(song)}</p>}
        </div>

        {idle ? (
          <div className="mt-8 space-y-2">
            <Button size="lg" className="w-full" onClick={() => setPhase({ kind: "starting" })}>
              Create music
            </Button>
            <LinkButton href={`/app/songs/${song.id}/edit`} variant="ghost" className="w-full">
              Back to lyrics
            </LinkButton>
          </div>
        ) : stopped ? (
          <div className="mt-8 space-y-2">
            <Notice tone="error" className="mb-4">
              {phase.kind === "failed" ? phase.message : phase.kind === "error" ? errorMessage(phase.error) : "The song could not be downloaded."}
            </Notice>
            {catalog ? (
              <LinkButton href={home} size="lg" className="w-full">
                Go back
              </LinkButton>
            ) : (
              <>
                <Button
                  size="lg"
                  className="w-full"
                  onClick={() => {
                    setJob(null);
                    setPhase({ kind: "starting" });
                  }}
                >
                  <RefreshCw className="size-5" /> Try again
                </Button>
                <LinkButton href={`/app/songs/${song.id}/edit`} variant="ghost" className="w-full">
                  Back to lyrics
                </LinkButton>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="mt-8 flex items-baseline justify-between gap-3 text-[15px]">
              <span className={cx("flex min-w-0 items-center gap-2 font-semibold", done && "text-success")}>
                {done && <Check className="size-4 shrink-0" aria-hidden />}
                <span className="truncate">{done ? "Done" : job?.step === "waiting_for_gpu" ? (song.ownVoice ? "Waiting for the studio to free up for your voice" : "Waiting for the studio to open") : step.label}</span>
              </span>
              <span className="shrink-0 text-muted tabular-nums">
                {steps.length > 1 && !done && (
                  <span className="mr-2">
                    {stepIndex + 1}/{steps.length}
                  </span>
                )}
                {Math.round(progress * 100)}%
              </span>
            </div>
            <div
              className="mt-2.5 h-2 overflow-hidden rounded-full bg-line"
              role="progressbar"
              aria-label="Progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
              aria-valuetext={`${done ? "Done" : step.label}, ${Math.round(progress * 100)}%`}
            >
              <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, progress * 100)}%` }} />
            </div>
            {netError != null ? (
              <Notice tone="warn" className="mt-4">
                {errorMessage(netError)} Still trying…
              </Notice>
            ) : (
              !done && (
                <p className="mt-4 text-center text-[13px] text-balance text-muted">
                  {catalog
                    ? "This usually takes about a minute."
                    : "This usually takes 2 to 5 minutes, longer when many songs are being made. You can leave this page: your song keeps going."}
                </p>
              )
            )}
            {!done && <NotifyWhenReady className="mt-6" />}
          </>
        )}
      </div>
    </div>
  );
}
