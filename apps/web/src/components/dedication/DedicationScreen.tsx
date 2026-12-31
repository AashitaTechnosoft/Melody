"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Download, Loader2, Share2 } from "lucide-react";
import { dedicationSongInput, tributeKey, type Dedication, type PhotoVideo, type ReciteVoice, type Tribute } from "@songmate/shared";
import { api, isApiError } from "@/lib/api";
import { fileStem, saveFile } from "@/lib/download";
import { createDraft, keys } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { useT } from "@/lib/i18n";
import { Button, Card, Field, LinkButton, Notice, PageSkeleton, Toggle, cx } from "@/components/ui";
import { ErrorState } from "@/components/ApiState";
import { doneMaking, making, startMaking } from "@/lib/dedicationHandoff";
import { JobFailed, withRetry } from "@/lib/retry";
import { dedicationError, INPUT, TributeEditor, tributeUsable } from "@/components/dedication/DedicationForm";

const POLL_MS = 1500;
/** Polls that fail in a row before the wait is given up. */
const MAX_MISSES = 20;

type Step = "wait" | "doing" | "done";
type Steps = { song: Step; voice: Step; video: Step };
const WAITING: Steps = { song: "wait", voice: "wait", video: "wait" };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The song's job failed (as opposed to a request that did). */
class SongFailed extends JobFailed {}

export function DedicationScreen({ id }: { id: string }) {
  const [d, setD] = useState<Dedication | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    withRetry(() => api.getDedication(id), () => !live).then(
      (x) => live && setD(x),
      (err) => live && setError(err),
    );
    return () => {
      live = false;
    };
  }, [id, tries]);

  if (error != null)
    return (
      <ErrorState
        error={error}
        onRetry={() => {
          setError(null);
          setTries((n) => n + 1);
        }}
      />
    );
  if (!d) return <PageSkeleton />;
  return <Loaded key={d.id} first={d} />;
}

function Loaded({ first }: { first: Dedication }) {
  const t = useT("dedication");
  const [d, setD] = useState(first);
  // What is being edited here; the saved copy is `d`.
  const [tribute, setTribute] = useState<Tribute | null>(first.tribute);
  const [voice, setVoice] = useState<ReciteVoice>(() => making(first.id)?.voice ?? first.recitation?.voice ?? "male");
  const [credit, setCredit] = useState(first.credit);
  const [steps, setSteps] = useState<Steps>(WAITING);
  /** Progress of the step being done, 0..1. */
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(false);
  const [video, setVideo] = useState<PhotoVideo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [songFailed, setSongFailed] = useState(false);
  /** What the song's job said went wrong; empty when it said nothing. */
  const [songWhy, setSongWhy] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const alive = useRef(true);
  /** The dedication as the server has it now (the steps run in parallel and each saves on top of it). */
  const latest = useRef(first);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const keep = (next: Dedication) => {
    latest.current = next;
    if (alive.current) setD(next);
  };

  const dirty = JSON.stringify([tribute, credit]) !== JSON.stringify([d.tribute, d.credit]);
  const usable = !!tribute && tributeUsable(tribute);

  const body = (over: { songId?: string | null } = {}) => ({
    person: d.person,
    photoIds: d.photoIds,
    tribute,
    songId: d.songId,
    credit: { show: credit.show, creator: credit.creator.trim() },
    ...over,
  });

  /** Saves the edits. Words changed here drop the server's recitation and make an old video out of date. */
  const save = async () => {
    const words = tribute && d.tribute && tributeKey(tribute) === tributeKey(d.tribute);
    const next = await api.saveDedication(d.id, body());
    keep(next);
    // What the server kept (lines are trimmed there), so the form is not left "dirty".
    setTribute(next.tribute);
    setCredit(next.credit);
    if (!words) setVideo(null);
    return next;
  };

  const saveClick = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await save();
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  /** Polls the song's job until it is done; throws SongFailed when the job fails. */
  const waitForSong = async (jobId: string) => {
    for (let misses = 0; alive.current; ) {
      try {
        const j = await api.getJob(jobId);
        misses = 0;
        setProgress(j.progress / 100);
        if (j.status === "done") return;
        if (j.status === "failed") throw new SongFailed(j.error);
      } catch (err) {
        if (err instanceof SongFailed) throw err;
        if (isApiError(err) && err.status === 404) throw new SongFailed();
        if (++misses > MAX_MISSES) throw err;
      }
      await sleep(POLL_MS);
    }
  };

  /** Makes the song (or follows the one being made); the dedication keeps its id as soon as it exists. */
  const makeSong = async (songKey: string) => {
    const from = latest.current;
    if (from.songId) {
      // Only a song that is gone (404) is made again; any other error is a blip, not a reason for a second song.
      const song = await api.getSong(from.songId).catch((err) => {
        if (isApiError(err) && err.status === 404) return null;
        throw err;
      });
      if (song?.status === "ready") return;
      // A draft is a song whose earlier generate failed to start: generate that one, not a second song.
      if (song?.status === "generating" || song?.status === "draft") {
        await waitForSong((await api.generate(song.id)).jobId);
        return;
      }
    }
    if (!from.tribute) return;
    // The same key on another try: the server hands back the song already written, not a second one.
    const song = await createDraft(dedicationSongInput(from.person, from.tribute, from.photoIds), { idempotencyKey: songKey });
    invalidate(keys.songs);
    // Saved on top of whatever the voice step has stored by now (the server keeps its recitation), and before
    // the music is asked for, so another try finds this song.
    keep(await api.saveDedication(from.id, { ...bodyOf(latest.current), songId: song.id }));
    await waitForSong((await api.generate(song.id)).jobId);
  };

  const bodyOf = (x: Dedication) => ({ person: x.person, photoIds: x.photoIds, tribute: x.tribute, songId: x.songId, credit: x.credit });

  const recite = async (from: Dedication) => {
    if (from.recitation && from.tribute && from.recitation.tributeKey === tributeKey(from.tribute) && from.recitation.voice === voice) return;
    // The server merges: a songId saved while this runs is kept.
    const r = await api.reciteDedication(from.id, voice);
    keep({ ...latest.current, recitation: r.recitation, tribute: r.tribute, updatedAt: r.updatedAt });
  };

  const waitForVideo = async (videoId: string) => {
    for (let misses = 0; alive.current; ) {
      try {
        const v = await api.getPhotoVideo(videoId);
        misses = 0;
        setProgress(v.progress / 100);
        if (v.status === "done" || v.status === "failed") return v;
      } catch (err) {
        if (++misses > MAX_MISSES) throw err;
      }
      await sleep(POLL_MS);
    }
    return null;
  };

  const makeIt = async () => {
    if (running || !usable) return;
    // Remembered until it ends, so a reload on the way carries on by itself.
    const run = startMaking(first.id, voice, latest.current.videoId);
    // What can pass is tried again before anything is said (lib/retry.ts).
    const stopped = () => !alive.current;
    setRunning(true);
    setError(null);
    setSongFailed(false);
    setSongWhy("");
    setVideo(null);
    setSteps({ song: "doing", voice: "doing", video: "wait" });
    setProgress(0);
    try {
      // The song and the voice are made from the saved words.
      if (dirty || !d.tribute) await withRetry(save, stopped);
      const [song, voiceDone] = await Promise.allSettled([
        withRetry(() => makeSong(run.songKey), stopped).then(() => setSteps((s) => ({ ...s, song: "done" }))),
        withRetry(() => recite(latest.current), stopped).then(() => setSteps((s) => ({ ...s, voice: "done" }))),
      ]);
      if (!alive.current) return;
      if (song.status === "rejected") {
        if (song.reason instanceof SongFailed || isApiError(song.reason, "song_failed")) {
          doneMaking(first.id);
          // A new song next time; the shayari and its recording stay.
          keep(await api.saveDedication(first.id, { ...bodyOf(latest.current), songId: null }).catch(() => latest.current));
          setSongFailed(true);
          // A machine's stack trace says nothing to the person: only what came before it, kept short.
          setSongWhy(song.reason instanceof Error ? song.reason.message.split("Traceback")[0].trim().slice(0, 160) : "");
          setSteps((s) => ({ ...s, song: "wait" }));
          return;
        }
        throw song.reason;
      }
      if (voiceDone.status === "rejected") throw voiceDone.reason;
      setSteps({ song: "done", voice: "done", video: "doing" });
      setProgress(0);
      // Another try follows the video already started; only a failed one is made anew.
      let videoId: string | null = null;
      const done = await withRetry(async () => {
        videoId ??= (await api.makeDedicationVideo(first.id, {})).id;
        keep({ ...latest.current, videoId });
        const v = await waitForVideo(videoId);
        if (v?.status === "failed") {
          videoId = null;
          throw new JobFailed(t("videoFailed"));
        }
        return v;
      }, stopped);
      if (!done || !alive.current) return;
      doneMaking(first.id);
      setVideo(done);
      setSteps({ song: "done", voice: "done", video: "done" });
      invalidate(keys.songs);
    } catch (err) {
      if (alive.current) {
        doneMaking(first.id);
        setError(err);
        setSteps(WAITING);
      }
    } finally {
      if (alive.current) setRunning(false);
    }
  };

  // On opening: a video made earlier is shown (or followed, if it is still being made), and one asked for
  // (Create, or before a reload) and not there yet is made at once.
  const opened = useRef(false);
  useEffect(() => {
    // Once for this screen: React runs effects twice in development.
    if (opened.current) return;
    opened.current = true;
    const run = making(first.id);
    const saved = first.videoId && first.tribute && first.recitation && first.recitation.tributeKey === tributeKey(first.tribute) ? first.videoId : null;
    // The video it had before this one was asked for is not the one asked for.
    const videoId = saved === run?.before ? null : saved;
    if (!videoId) {
      if (run) queueMicrotask(() => void makeIt());
      return;
    }
    (async () => {
      try {
        let v = await api.getPhotoVideo(videoId);
        if (!alive.current) return;
        if (v.status === "queued" || v.status === "running") {
          setRunning(true);
          setSteps({ song: "done", voice: "done", video: "doing" });
          setProgress(v.progress / 100);
          try {
            const done = await waitForVideo(videoId);
            if (!done) return;
            v = done;
          } finally {
            if (alive.current) setRunning(false);
          }
        }
        if (!alive.current) return;
        if (v.status === "done") {
          doneMaking(first.id);
          setVideo(v);
          setSteps({ song: "done", voice: "done", video: "done" });
          return;
        }
      } catch {
        // An old video that is gone: the screen just starts fresh.
      }
      if (!alive.current) return;
      if (run) void makeIt();
      else setSteps(WAITING);
    })();
    // Only on opening; makeIt reads what the screen holds then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);

  // The video as a file, made as soon as it is shown: the share menu must open inside the tap
  // (a download started there uses the tap up and iOS refuses the share).
  const [made, setMade] = useState<{ url: string; file: File } | null>(null);
  const videoUrl = video?.url;
  const file = made && made.url === videoUrl ? made.file : null;
  useEffect(() => {
    if (!videoUrl) return;
    let live = true;
    (async () => {
      try {
        const res = await fetch(videoUrl);
        if (!res.ok) throw new Error(String(res.status));
        const f = new File([await res.blob()], `${fileStem(first.person.name)} - video.mp4`, { type: "video/mp4" });
        if (live) setMade({ url: videoUrl, file: f });
      } catch {
        // No file: no Share button; Download still works.
      }
    })();
    return () => {
      live = false;
    };
  }, [videoUrl, first.person.name]);

  const canShareFile = !!file && typeof navigator !== "undefined" && typeof navigator.share === "function" && !!navigator.canShare?.({ files: [file] });
  const share = async () => {
    if (!file) return;
    try {
      // The file alone, straight in the tap.
      await navigator.share({ files: [file] });
    } catch (err) {
      // Closing the share menu is not a failure.
      if (!(err instanceof DOMException && err.name === "AbortError")) setError(new Error(t("shareFailed")));
    }
  };

  const stepRows: { key: keyof Steps; label: string }[] = [
    { key: "song", label: t("stepSong") },
    { key: "voice", label: t("stepVoice") },
    { key: "video", label: t("stepVideo") },
  ];
  const showSteps = running || steps.video === "done" || steps.video === "doing";
  const finished = steps.video === "done" && !!video;
  const active = stepRows.find((s) => steps[s.key] === "doing");

  return (
    <div className="mx-auto max-w-2xl animate-fade-up space-y-6">
      <header>
        <h1 className="text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] text-balance break-words sm:text-5xl" dir="auto">
          {d.tribute?.headline ?? d.person.name}
        </h1>
      </header>

      {finished && video?.url && (
        <section className="space-y-3">
          <Notice>{t("ready")}</Notice>
          <video src={video.url} controls playsInline className="mx-auto max-h-[70vh] w-full max-w-sm rounded-[24px] bg-black" />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => void saveFile(video.url!, `${fileStem(d.person.name)} - video.mp4`)}>
              <Download className="size-5" aria-hidden /> {t("download")}
            </Button>
            {canShareFile && (
              <Button variant="secondary" className="flex-1" onClick={() => void share()}>
                <Share2 className="size-5" aria-hidden /> {t("share")}
              </Button>
            )}
          </div>
          {d.songId && (
            <LinkButton href={`/app/songs/${d.songId}`} variant="ghost" className="w-full">
              {t("openSong")}
            </LinkButton>
          )}
        </section>
      )}

      {/* The shayari is written before this screen opens: said here, so the wait for the song reads as the next step. */}
      {running && steps.song === "doing" && <Notice>{t("shayariReady")}</Notice>}

      {showSteps && !finished && (
        <Card className="space-y-4 p-5">
          <ol className="space-y-2">
            {stepRows.map((s) => (
              <li key={s.key} className={cx("flex items-center gap-2.5 text-[15px]", steps[s.key] === "wait" ? "text-faint" : "font-semibold", steps[s.key] === "done" && "text-success")}>
                {steps[s.key] === "done" ? <Check className="size-4 shrink-0" aria-hidden /> : steps[s.key] === "doing" ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <span aria-hidden className="size-4 shrink-0" />}
                {s.label}
              </li>
            ))}
          </ol>
          <div
            className="h-2 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-label={active?.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, progress * 100)}%` }} />
          </div>
        </Card>
      )}

      {songFailed && (
        <Notice tone="error">
          <p>{t("songFailed")}</p>
          {songWhy && <p className="mt-1 text-[13px] break-words opacity-80">{songWhy}</p>}
        </Notice>
      )}
      {error != null && <Notice tone="error">{dedicationError(error, t)}</Notice>}

      <Card className="space-y-5 p-5">
        <h2 className="text-lg font-semibold">{t("wordsTitle")}</h2>
        {tribute ? (
          <fieldset disabled={running} className="m-0 min-w-0 border-0 p-0">
            <TributeEditor tribute={tribute} onChange={(next) => { setTribute(next); setSaved(false); }} />
          </fieldset>
        ) : null}
        <div className="flex items-center gap-3">
          <Button variant="secondary" disabled={!dirty || !usable || saving || running} onClick={() => void saveClick()}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("saveWords")}
          </Button>
          {saved && !dirty && (
            <span role="status" className="text-[13px] text-muted">
              {t("saved")}
            </span>
          )}
        </div>
      </Card>

      <Card className="space-y-5 p-5">
        <Field label={t("voice")}>
          <div role="group" aria-label={t("voice")} className="flex gap-1 rounded-[14px] bg-bg p-1">
            {(["male", "female"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={voice === v}
                disabled={running}
                onClick={() => setVoice(v)}
                className={cx("min-h-11 flex-1 rounded-[11px] px-2 text-sm transition-colors duration-150", voice === v ? "bg-card font-semibold text-fg shadow-card" : "text-muted hover:text-fg")}
              >
                {t(v === "male" ? "voiceMale" : "voiceFemale")}
              </button>
            ))}
          </div>
        </Field>
        <fieldset disabled={running} className="m-0 min-w-0 border-0 p-0">
          <Toggle checked={credit.show} onChange={(show) => setCredit((c) => ({ ...c, show }))} label={t("credit")} />
        </fieldset>
        {credit.show && (
          <Field label={t("creator")}>
            <input dir="auto" value={credit.creator} maxLength={60} disabled={running} onChange={(e) => setCredit((c) => ({ ...c, creator: e.target.value }))} className={INPUT} />
          </Field>
        )}
      </Card>

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 -mx-4 bg-bg px-4 py-3 sm:mx-0 sm:px-0 lg:bottom-0 lg:py-5">
        <Button size="lg" className="w-full" disabled={running || !usable} aria-busy={running} onClick={() => void makeIt()}>
          {running && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("makeIt")}
        </Button>
      </div>
    </div>
  );
}
