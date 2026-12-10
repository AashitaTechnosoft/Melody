"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatMs, type PhotoRef, type PhotoVideoPlan, type Song, type VideoLength } from "@songmate/shared";
import { api, ApiError, errorMessage, mediaUrl } from "@/lib/api";
import { Segmented, cx } from "@/components/ui";

/** What the person chose before making a video (the rest of POST /api/photo-videos is the song and its photos). */
export interface VideoOptions {
  length: VideoLength;
  lyrics: boolean;
  touchUp: boolean;
}

export const DEFAULT_VIDEO_OPTIONS: VideoOptions = { length: "clip", lyrics: true, touchUp: true };

/** Waits this long after a change before asking for the plan again. */
const PLAN_DELAY_MS = 250;

/** Servers from before the plan answer 404 or 405: the setup then goes without it. */
const noPlan = (err: unknown) => err instanceof ApiError && (err.status === 404 || err.status === 405);

/**
 * Before "Make the video": how long, lyrics and touch-up on or off, and which photo shows when.
 * Only the length changes the plan, so only the length asks for it again.
 */
export function PhotoVideoSetup({
  song,
  photos,
  options,
  onChange,
}: {
  song: Song;
  photos: PhotoRef[];
  options: VideoOptions;
  onChange: (options: VideoOptions) => void;
}) {
  const { plan, loading, error, gone, retry } = usePlan(photos, song.id, options.length);
  const sung = song.lines.some((l) => l.text.trim());
  // A song without music makes a silent video of a few seconds a photo: the length means nothing then.
  const timed = !(plan && !plan.withMusic);

  return (
    <div className="space-y-3">
      {timed && (
        <Segmented
          label="Length"
          value={options.length}
          onChange={(length) => onChange({ ...options, length })}
          options={[
            { value: "clip", label: "30-second clip", caption: "From the chorus" },
            { value: "full", label: "Whole song", caption: song.durationMs > 0 ? formatMs(song.durationMs) : undefined },
          ]}
        />
      )}

      <div className="grid">
        {sung && (
          <Switch
            checked={options.lyrics}
            onChange={(lyrics) => onChange({ ...options, lyrics })}
            label="Lyrics on screen"
            help="Words turn gold as they are sung"
          />
        )}
        <Switch
          checked={options.touchUp}
          onChange={(touchUp) => onChange({ ...options, touchUp })}
          label="Touch up photos"
          help="A little brighter and cleaner; nothing fake"
        />
      </div>

      {gone ? (
        // Without a plan, the photos as they are, in their order.
        <div className="flex gap-1.5" aria-hidden>
          {photos.slice(0, 4).map((p) => (
            // eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is
            <img key={p.id} src={mediaUrl(p.url)} alt="" className="aspect-[9/16] w-14 rounded-lg object-cover" />
          ))}
        </div>
      ) : (
        <PlanList photos={photos} plan={plan} loading={loading} error={error} retry={retry} touchUp={options.touchUp} />
      )}
    </div>
  );
}

/** The plan for these photos at this length: the last one stays in view while the next is on its way. */
function usePlan(photos: PhotoRef[], songId: string, length: VideoLength) {
  const ids = photos.map((p) => p.id).join(",");
  const [attempt, setAttempt] = useState(0);
  const [gone, setGone] = useState(false);
  const [result, setResult] = useState<{ key: string; plan?: PhotoVideoPlan; error?: unknown } | null>(null);
  const key = `${songId}|${length}|${ids}|${attempt}`;

  useEffect(() => {
    if (gone) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      api.planPhotoVideo({ photoIds: ids.split(","), songId, length }, ctrl.signal).then(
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
  }, [key, ids, songId, length, gone]);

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

function PlanList({
  photos,
  plan,
  loading,
  error,
  retry,
  touchUp,
}: {
  photos: PhotoRef[];
  plan: PhotoVideoPlan | null;
  loading: boolean;
  error: unknown;
  retry: () => void;
  touchUp: boolean;
}) {
  if (error != null && !loading) {
    return (
      <p className="text-[13px] text-muted">
        Couldn&apos;t work out when each photo shows ({errorMessage(error).replace(/\.$/, "")}). The video can still be made.{" "}
        <button type="button" onClick={retry} className="font-semibold text-fg underline-offset-2 hover:underline">
          Try again
        </button>
      </p>
    );
  }

  if (!plan) {
    // The first plan: quiet rows where the real ones will be, so nothing jumps.
    return (
      <div role="status" aria-label="Working out when each photo shows" className="space-y-1">
        {photos.map((p) => (
          <div key={p.id} className="flex items-center gap-3 py-1">
            <div className="size-10 animate-pulse rounded-lg bg-fg/[0.05]" />
            <div className="h-3 w-24 animate-pulse rounded-full bg-fg/[0.05]" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div aria-busy={loading}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="video-plan" className="text-[13px] font-semibold text-muted">
          When each photo shows
        </h3>
        <span className="text-[13px] text-muted tabular-nums">{formatMs(plan.durationMs)} in all</span>
      </div>
      <ol aria-labelledby="video-plan" className={cx("mt-1 transition-opacity duration-150", loading && "opacity-50")}>
        {plan.segments.map((s) => {
          const i = photos.findIndex((p) => p.id === s.photoId);
          if (i < 0) return null;
          return (
            <li key={s.photoId} className="flex items-center gap-3 py-1">
              <PlanThumb photo={photos[i]} touchUp={touchUp} />
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="sr-only">Photo {i + 1}{s.label ? ", " : ""}</span>
                {s.label || <span aria-hidden>Photo {i + 1}</span>}
              </span>
              <span className="shrink-0 text-[13px] text-muted tabular-nums">
                {formatMs(s.startMs)}–{formatMs(s.endMs)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * A photo as the video will show it: touched up when touch-up is on (fetched once it scrolls into view,
 * with the token, so through an object URL), otherwise as it is. A touch-up that can't be fetched leaves the original.
 */
function PlanThumb({ photo, touchUp }: { photo: PhotoRef; touchUp: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  const [touched, setTouched] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);

  const want = touchUp && seen && !touched && !failed;
  useEffect(() => {
    if (!want) return;
    const ctrl = new AbortController();
    api.photoTouchUp(photo.id, ctrl.signal).then(
      (blob) => {
        if (!ctrl.signal.aborted) setTouched(URL.createObjectURL(blob));
      },
      () => {
        if (!ctrl.signal.aborted) setFailed(true);
      },
    );
    return () => ctrl.abort();
  }, [want, photo.id]);

  // Each object URL is let go when it is replaced or the row goes.
  useEffect(() => {
    if (!touched) return;
    return () => URL.revokeObjectURL(touched);
  }, [touched]);

  return (
    // eslint-disable-next-line @next/next/no-img-element -- a stored photo, or its touch-up from memory
    <img
      ref={ref}
      src={touchUp && touched ? touched : mediaUrl(photo.url)}
      alt=""
      loading="lazy"
      decoding="async"
      className="size-10 shrink-0 rounded-lg bg-fg/[0.05] object-cover"
    />
  );
}

/** An on/off choice with one line saying what it does; looks like `Toggle`. */
function Switch({ checked, onChange, label, help }: { checked: boolean; onChange: (v: boolean) => void; label: string; help: string }) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={id}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-start gap-3 rounded-[12px] py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-150", checked ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("absolute top-0.5 size-4 rounded-full bg-card shadow-card transition-all duration-150", checked ? "left-[18px]" : "left-0.5")} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{label}</span>
        <span id={id} className="block text-[13px] text-muted">
          {help}
        </span>
      </span>
    </button>
  );
}
