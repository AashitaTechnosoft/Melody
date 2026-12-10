"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Download, Film, Loader2, Plus } from "lucide-react";
import { PHOTO_LIMITS, type PhotoVideo, type Song } from "@songmate/shared";
import { api, errorMessage, mediaUrl } from "@/lib/api";
import { cacheSong } from "@/lib/data";
import { InlineError } from "@/components/ApiState";
import { Button, SectionTitle, cx } from "@/components/ui";
import { DEFAULT_VIDEO_OPTIONS, PhotoVideoSetup, type VideoOptions } from "./PhotoVideoSetup";

/** The photo behind a song's lyrics, as a URL the page can load; null when it has none. */
export function backgroundOf(song: Song): string | null {
  const id = song.photos?.background;
  const photo = id ? song.photos?.list.find((p) => p.id === id) : undefined;
  return photo ? mediaUrl(photo.url) : null;
}

/**
 * The lyrics on their photo: the photo stays in view while long lyrics scroll past it, dimmed so the
 * words stay readable. Always dark, whatever the theme. Without a photo the children are shown as they are.
 */
export function PhotoBackdrop({ url, className, children }: { url: string | null; className?: string; children: ReactNode }) {
  if (!url) return <>{children}</>;
  return (
    <div data-theme="dark" className={cx("relative isolate overflow-clip rounded-[24px] bg-bg text-fg", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="sticky top-0 overflow-hidden" style={{ height: "min(100dvh, 100%)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
          <img src={url} alt="" className="size-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/60 to-black/75" />
        </div>
      </div>
      {children}
    </div>
  );
}

/** Behind the lyrics: one of the song's photos, or none. Saved at once. */
export function BackgroundPicker({ song }: { song: Song }) {
  const [saving, setSaving] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const list = song.photos?.list ?? [];
  if (!list.length) return null;
  const current = song.photos?.background ?? null;

  const pick = async (id: string | null) => {
    if (id === current || saving !== undefined) return;
    setSaving(id);
    setError(null);
    try {
      cacheSong(await api.setSongBackground(song.id, id));
    } catch (err) {
      setError(err);
    } finally {
      setSaving(undefined);
    }
  };

  const choice = (id: string | null, label: string, body: ReactNode) => {
    const on = (saving !== undefined ? saving : current) === id;
    return (
      <button
        key={id ?? "none"}
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={label}
        disabled={saving !== undefined}
        onClick={() => void pick(id)}
        className={cx(
          "relative grid size-11 shrink-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-[10px] p-0.5 transition-colors duration-150 disabled:cursor-wait",
          on ? "bg-accent text-accent-ink" : "bg-fg/[0.06] text-muted hover:bg-fg/[0.1] hover:text-fg",
        )}
      >
        {body}
        {saving === id && <Loader2 className="absolute size-4 animate-spin text-white" aria-hidden />}
      </button>
    );
  };

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <span id="song-behind" className="mr-1 text-[13px] font-semibold text-muted">
          Photo behind the lyrics
        </span>
        <div role="radiogroup" aria-labelledby="song-behind" className="flex flex-wrap gap-1.5">
          {choice(null, "No photo", <span className="text-[11px] font-semibold">None</span>)}
          {list.map((p, i) =>
            // eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is
            choice(p.id, `Photo ${i + 1}`, <img src={mediaUrl(p.url)} alt="" className="size-full rounded-[8px] object-cover" />),
          )}
        </div>
      </div>
      {error != null && <InlineError className="mt-2" error={error} />}
    </div>
  );
}

const POLL_MS = 2000;
const done = (v: PhotoVideo | null) => !v || v.status === "done" || v.status === "failed";

/** The MP4 as a file: fetched first, since a link's download name is ignored for another site's files. */
async function save(url: string, name: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const href = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

/**
 * A 9:16 video of the song's photos with its music, made on the server. Shows the newest one made for
 * this song, follows one being made, and can make another after a short setup (length, lyrics, touch-up,
 * which photo shows when).
 */
export function PhotoVideoSection({ song }: { song: Song }) {
  const photos = (song.photos?.list ?? []).slice(0, PHOTO_LIMITS.videoMax);
  const [video, setVideo] = useState<PhotoVideo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState<VideoOptions>(DEFAULT_VIDEO_OPTIONS);
  /** The person left a finished video for the setup, to make a new one. */
  const [anew, setAnew] = useState(false);
  const enough = song.status === "ready" && photos.length >= PHOTO_LIMITS.videoMin;

  // The newest video made for this song, if any.
  useEffect(() => {
    if (!enough) return;
    let live = true;
    api.listPhotoVideos(song.id).then(
      (list) => {
        if (!live) return;
        setVideo(list[0] ?? null);
        setLoaded(true);
      },
      () => live && setLoaded(true),
    );
    return () => {
      live = false;
    };
  }, [enough, song.id]);

  // Follows a video being made until it is done.
  const following = video && !done(video) ? video.id : null;
  const polls = useRef(0);
  useEffect(() => {
    if (!following) return;
    const ctrl = new AbortController();
    let timer = 0;
    const tick = async () => {
      try {
        const v = await api.getPhotoVideo(following, ctrl.signal);
        if (ctrl.signal.aborted) return;
        polls.current = 0;
        setVideo(v);
        if (done(v)) return;
      } catch (err) {
        if (ctrl.signal.aborted) return;
        // A passing problem: keep trying for a while, then say so.
        if (++polls.current > 15) return setError(err);
      }
      timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [following]);

  if (!enough) return null;

  const make = async () => {
    setStarting(true);
    setError(null);
    try {
      setVideo(await api.makePhotoVideo({ photoIds: photos.map((p) => p.id), songId: song.id, ...options }));
      setAnew(false);
    } catch (err) {
      setError(err);
    } finally {
      setStarting(false);
    }
  };

  const fileName = `${(song.title || "song").replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "song"} - video.mp4`;
  const making = video && !done(video);

  return (
    <section>
      <SectionTitle title="Video from your photos" />
      <div className="rounded-[24px] bg-card p-5">
        {!loaded ? (
          <div className="h-24 animate-pulse rounded-2xl bg-fg/[0.04]" />
        ) : making ? (
          <div role="status">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2 font-semibold">
                <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
                <span className="truncate">{video.step || "Making your video…"}</span>
              </span>
              <span className="text-muted tabular-nums">{video.progress}%</span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
              <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, video.progress)}%` }} />
            </div>
            <p className="mt-3 text-[13px] text-muted">It takes a minute or two, longer for a whole song. You can leave this page; it keeps going.</p>
          </div>
        ) : video?.status === "done" && video.url && !anew ? (
          <div>
            <video
              src={video.url}
              controls
              playsInline
              preload="metadata"
              className="mx-auto aspect-[9/16] max-h-[70dvh] w-full max-w-[320px] rounded-2xl bg-black object-contain"
              aria-label={`${song.title}, video from ${video.photoIds.length} photos`}
            />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                className="flex-1"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  void save(video.url!, fileName).finally(() => setSaving(false));
                }}
              >
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} Download video
              </Button>
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setError(null);
                  setAnew(true);
                }}
              >
                <Plus className="size-4" aria-hidden /> Make a new one
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <p className="mb-4 text-[15px]">A 9:16 video of your {photos.length} photos with the song, ready for a story or a status.</p>
            <PhotoVideoSetup song={song} photos={photos} options={options} onChange={setOptions} />
            {video?.status === "failed" && (
              <p role="alert" className="mt-2 text-[13px] text-warning">
                The last video couldn&apos;t be made{video.error ? `: ${video.error}` : "."} Try again.
              </p>
            )}
            <Button className="mt-4 w-full" disabled={starting} onClick={() => void make()}>
              {starting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Film className="size-4" aria-hidden />} Make the video
            </Button>
            {anew && video?.status === "done" && (
              <Button
                variant="ghost"
                size="sm"
                className="mx-auto mt-2 flex"
                onClick={() => {
                  setError(null);
                  setAnew(false);
                }}
              >
                <ArrowLeft className="size-4" aria-hidden /> Back to your video
              </Button>
            )}
          </div>
        )}
        {error != null && <p role="alert" className="mt-3 text-[13px] text-warning">{errorMessage(error)}</p>}
      </div>
    </section>
  );
}
