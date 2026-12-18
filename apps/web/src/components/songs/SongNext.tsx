"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Download, Gift, Loader2, Mic, Music, Pause, Play, Plus, Sparkles, Video, AudioLines } from "lucide-react";
import { formatMs, type PhotoVideo, type Song } from "@songmate/shared";
import { api, mediaUrl } from "@/lib/api";
import { fileStem, saveFile } from "@/lib/download";
import { groupSections } from "@/lib/songs";
import type { SingVersion } from "@/lib/versions";
import { Button, LinkButton, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

const WIDE = "(min-width: 640px)";
/** Whether the screen is at least as wide as Tailwind's `sm`; false before the page is in a browser. */
export function useWide(): boolean {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/** The song's own player: play or pause, and a bar to move through it. Hands its audio element on, for the lyrics to follow. */
export function SongPlayer({ song, onAudio, className }: { song: Song; onAudio: (el: HTMLAudioElement | null) => void; className?: string }) {
  const t = useT("songParts");
  const el = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(song.durationMs / 1000 || 0);
  const attach = useCallback(
    (a: HTMLAudioElement | null) => {
      el.current = a;
      onAudio(a);
    },
    [onAudio],
  );
  const src = song.audio?.full;
  if (!src) return null;

  const toggle = () => {
    const a = el.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  };

  return (
    <div className={cx("flex items-center gap-3.5", className)}>
      <audio
        ref={attach}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? t("pause") : t("playSong", { title: song.title })}
        className="grid size-14 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-transform duration-150 hover:bg-accent/90 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:size-11"
      >
        {playing ? <Pause className="size-6 fill-current max-sm:size-5" aria-hidden /> : <Play className="ml-0.5 size-6 fill-current max-sm:size-5" aria-hidden />}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={length || 1}
          step={0.1}
          value={Math.min(at, length || 1)}
          onChange={(e) => {
            const a = el.current;
            if (a) a.currentTime = Number(e.target.value);
            setAt(Number(e.target.value));
          }}
          aria-label={t("whereInSong")}
          aria-valuetext={t("timeOf", { at: formatMs(at * 1000), length: formatMs(length * 1000) })}
          className="block h-6 w-full cursor-pointer accent-fg"
        />
        <div className="flex justify-between text-[13px] text-muted tabular-nums">
          <span>{formatMs(at * 1000)}</span>
          <span>{length ? formatMs(length * 1000) : ""}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * One numbered step after the song is made. Wide screens: a card with everything in it. Phones: a row;
 * tapping it opens the card's body in place, or, with `go`, does the step at once.
 */
function StepCard({
  n,
  title,
  line,
  phoneLine,
  icon,
  go,
  children,
}: {
  n: number;
  title: string;
  line: string;
  phoneLine: string;
  icon: ReactNode;
  go?: { href: string } | { onClick: () => void };
  children: ReactNode;
}) {
  const t = useT("songParts");
  const [open, setOpen] = useState(false);
  const id = `step-${n}`;
  const rowClass = "flex min-h-[72px] w-full items-center gap-3.5 px-4 text-left sm:hidden";
  const row = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-fg/[0.06]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">
          {n} · {title}
        </span>
        <span className="block text-[13px] text-muted">{phoneLine}</span>
      </span>
      {go ? <ChevronRight className="size-4 text-muted" aria-hidden /> : <ChevronDown className={cx("size-4 text-muted transition-transform duration-150", open && "rotate-180")} aria-hidden />}
    </>
  );

  return (
    <section aria-labelledby={id} className="flex flex-col rounded-[18px] bg-card sm:gap-3.5 sm:rounded-[24px] sm:p-[22px]">
      {go && "href" in go ? (
        <Link href={go.href} className={rowClass}>
          {row}
        </Link>
      ) : (
        <button type="button" className={rowClass} aria-expanded={go ? undefined : open} onClick={go ? go.onClick : () => setOpen((o) => !o)}>
          {row}
        </button>
      )}
      <div className="flex items-center gap-2.5 max-sm:hidden">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-fg/[0.08] text-[13px] font-bold">
          {n}
        </span>
        <h3 id={id} className="text-lg font-bold">
          <span className="sr-only">{t("stepN", { n })} </span>
          {title}
        </h3>
      </div>
      <p className="text-sm leading-snug text-muted max-sm:hidden">{line}</p>
      <div className={cx("flex flex-1 flex-col gap-3.5 max-sm:px-4 max-sm:pb-4", (go || !open) && "max-sm:hidden")}>{children}</div>
    </section>
  );
}

/** A file to save, as one row: icon, name, what it is, and the download arrow. */
function FileRow({ icon, name, about, url, file }: { icon: ReactNode; name: string; about: string; url: string; file: string }) {
  const t = useT("songParts");
  const [saving, setSaving] = useState(false);
  return (
    <button
      type="button"
      disabled={saving}
      onClick={() => {
        setSaving(true);
        void saveFile(url, file).finally(() => setSaving(false));
      }}
      aria-label={t("download", { name, about })}
      className="flex min-h-[52px] w-full items-center gap-3 rounded-[14px] bg-fg/[0.06] px-3.5 text-left transition-colors duration-150 hover:bg-fg/[0.1] disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="shrink-0 text-fg">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{name}</span>
        <span className="block text-xs text-muted">{about}</span>
      </span>
      {saving ? <Loader2 className="size-[18px] animate-spin text-accent" aria-hidden /> : <Download className="size-[18px] text-accent" aria-hidden />}
    </button>
  );
}

/** A short label for a version, for a two- or three-way choice. */
function versionLabel(v: SingVersion, duet: boolean): string {
  if (duet) return tr("songParts", v.choice === "male" ? "hisPart" : v.choice === "female" ? "herPart" : "both");
  const who = tr("songParts", v.voice === "male" ? "male" : "female");
  return v.transpose ? `${who} · ${v.transpose > 0 ? "+" : "−"}${Math.abs(v.transpose)}` : who;
}

/** The first line of the chorus (else the first sung line), for the picture card's preview. */
function headline(song: Song): string {
  const groups = groupSections(song.lines.filter((l) => l.text.trim()));
  const g = groups.find((x) => x.section === "chorus") ?? groups[0];
  return g?.items[0]?.line.text.trim() ?? song.title;
}

/** For and From from the picture's saved draft, as "For Maa · from Kirtika". */
function dedication(song: Song): string {
  const d = song.picture ?? {};
  const to = typeof d.to === "string" ? d.to.trim() : "";
  const from = typeof d.from === "string" ? d.from.trim() : "";
  return [to && tr("songParts", "forName", { name: to }), from && tr("songParts", "fromName", { name: from })].filter(Boolean).join(" · ");
}

/**
 * "Your song is ready. What next?": four separate steps, numbered. Download the audio, sing it, make a
 * video (in the video studio), or dedicate a picture.
 */
export function NextSteps({
  song,
  versions,
  version,
  onVersion,
  sing,
  hint,
  dedicate,
}: {
  song: Song;
  versions: SingVersion[];
  version: SingVersion;
  onVersion: (v: SingVersion) => void;
  /** Opens the sing studio with the chosen version. */
  sing: () => void;
  /** A line under the sing button, such as which key suits the singer. */
  hint?: string;
  /** Opens the picture maker. */
  dedicate: () => void;
}) {
  const audio = song.audio ?? {};
  const stem = fileStem(song.title);
  const photos = (song.photos?.list ?? []).slice(0, 3);
  const studio = `/app/songs/${song.id}/video`;
  // No photos but lyrics: the AI makes pictures from them, and the studio starts the video at once.
  const draw = !photos.length && song.lines.some((l) => l.text.trim());
  const auto = `${studio}?auto=1`;
  const length = song.durationMs > 0 ? formatMs(song.durationMs) : "";
  const forWhom = dedication(song);
  const t = useT("songParts");

  return (
    <section aria-labelledby="next-title">
      <h2 id="next-title" className="text-xl font-extrabold tracking-[-0.02em] sm:text-2xl">
        <span className="max-sm:hidden">{t("readyLead")} </span>
        {t("whatNext")}
      </h2>
      <p className="mt-1 mb-5 text-[15px] text-muted max-sm:hidden">{t("eachSeparate")}</p>

      <div className="grid gap-2.5 max-sm:mt-3 sm:grid-cols-2 sm:gap-4 2xl:grid-cols-4">
        <StepCard
          n={1}
          title={t("downloadAudio")}
          line={t("downloadAudioLine")}
          phoneLine={t("downloadAudioPhone")}
          icon={<Download className="size-5" aria-hidden />}
        >
          <div className="mt-auto flex flex-col gap-2">
            {audio.full && <FileRow icon={<Music className="size-5" aria-hidden />} name={t("fullSong")} about={`MP3${length ? ` · ${length}` : ""}`} url={audio.full} file={`${stem}.mp3`} />}
            {audio.instrumental && (
              <FileRow icon={<AudioLines className="size-5" aria-hidden />} name={t("musicOnly")} about={t("musicOnlyAbout")} url={audio.instrumental} file={`${stem} - music only.mp3`} />
            )}
            {!audio.full && !audio.instrumental && <p className="text-sm text-muted">{t("filesNotReady")}</p>}
          </div>
        </StepCard>

        <StepCard n={2} title={t("singIt")} line={t("singItLine")} phoneLine={song.isDuet ? t("singItPhoneDuet") : t("singItPhoneSolo")} icon={<Mic className="size-5" aria-hidden />}>
          {versions.length > 1 && (
            <div role="radiogroup" aria-label={t("version")} className="grid gap-1.5 rounded-[14px] bg-fg/[0.06] p-1" style={{ gridTemplateColumns: `repeat(${versions.length}, minmax(0, 1fr))` }}>
              {versions.map((v) => {
                const on = v.id === version.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    title={v.caption}
                    onClick={() => onVersion(v)}
                    className={cx(
                      "min-h-11 rounded-[10px] px-2 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                      on ? "bg-card text-fg shadow-card" : "text-muted hover:text-fg",
                    )}
                  >
                    {versionLabel(v, song.isDuet)}
                  </button>
                );
              })}
            </div>
          )}
          <Button size="lg" className="mt-auto w-full" onClick={sing}>
            <Mic className="size-5" aria-hidden /> {t("startSinging")}
          </Button>
          {hint && <p className="-mt-1 text-center text-[13px] text-muted">{hint}</p>}
        </StepCard>

        <StepCard
          n={3}
          title={t("makeVideo")}
          line={draw ? t("makeVideoDraw") : t("makeVideoPhotos")}
          phoneLine={draw ? t("makeVideoPhoneDraw") : t("makeVideoPhonePhotos")}
          icon={<Video className="size-5" aria-hidden />}
          go={{ href: draw ? auto : studio }}
        >
          {draw ? (
            <div aria-hidden className="flex h-[76px] items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-[#3b2a55] via-[#7a3e5c] to-[#d08a5a] text-[13px] font-semibold text-white/90">
              <Sparkles className="size-4" /> {t("picturesFromLyrics")}
            </div>
          ) : (
            <div aria-hidden className="flex h-[76px] gap-1.5">
              {photos.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is
                <img key={p.id} src={mediaUrl(p.url)} alt="" className="min-w-0 flex-1 rounded-[10px] object-cover" />
              ))}
              {Array.from({ length: Math.max(0, 3 - photos.length) }, (_, i) => (
                <span key={i} className="flex-1 rounded-[10px] bg-fg/[0.05]" />
              ))}
              <span className="grid flex-1 place-items-center rounded-[10px] bg-fg/[0.06] text-muted">
                <Plus className="size-5" />
              </span>
            </div>
          )}
          {draw ? (
            <div className="mt-auto flex flex-col gap-1">
              <LinkButton href={auto} size="lg" variant="secondary" className="w-full !bg-fg !text-bg hover:!bg-fg/90">
                <Sparkles className="size-5" aria-hidden /> {t("makeVideoFromSong")}
              </LinkButton>
              <Link href={studio} className="mx-auto inline-flex min-h-9 items-center px-2 text-[13px] font-semibold text-muted hover:text-fg">
                {t("orOwnPhotos")}
              </Link>
            </div>
          ) : (
            <LinkButton href={studio} size="lg" variant="secondary" className="mt-auto w-full !bg-fg !text-bg hover:!bg-fg/90">
              <Video className="size-5" aria-hidden /> {t("openStudio")}
            </LinkButton>
          )}
        </StepCard>

        <StepCard
          n={4}
          title={t("dedicate")}
          line={t("dedicateLine")}
          phoneLine={t("dedicatePhone")}
          icon={<Gift className="size-5" aria-hidden />}
          go={{ onClick: dedicate }}
        >
          <div aria-hidden className="flex h-[76px] flex-col items-center justify-center gap-0.5 rounded-xl bg-gradient-to-br from-[#9a4155] to-[#6b6aa0] px-3 text-center">
            <span className="line-clamp-1 text-[15px] font-bold text-[#ffd166]">{headline(song)}</span>
            {forWhom && <span className="text-[11px] text-white/80">{forWhom}</span>}
          </div>
          <Button size="lg" variant="secondary" className="mt-auto w-full" onClick={dedicate}>
            <Gift className="size-5" aria-hidden /> {t("makePicture")}
          </Button>
        </StepCard>
      </div>
    </section>
  );
}

const POLL_MS = 3000;
const finished = (v: PhotoVideo) => v.status === "done" || v.status === "failed";

/** "Made from this song": the videos made in the studio, newest first, each with its own download. Nothing shows until there is one. */
export function MadeFromSong({ song }: { song: Song }) {
  const t = useT("songParts");
  const [videos, setVideos] = useState<PhotoVideo[]>([]);
  const busy = videos.some((v) => !finished(v));

  useEffect(() => {
    let live = true;
    let timer = 0;
    const load = () =>
      api.listPhotoVideos(song.id).then(
        (list) => {
          if (!live) return;
          setVideos(list.filter((v) => v.status !== "failed"));
          // One still being made: look again in a while.
          if (list.some((v) => !finished(v))) timer = window.setTimeout(load, POLL_MS);
        },
        () => {},
      );
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [song.id]);

  if (!videos.length) return null;
  const stem = fileStem(song.title);
  const count = videos.length === 1 ? t("videoOne") : t("videoMany", { count: videos.length });

  return (
    <section aria-labelledby="made-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="made-title" className="text-xl font-extrabold tracking-[-0.02em]">
          {t("madeFromSong")}
        </h2>
        <span className="text-sm text-muted" aria-live={busy ? "polite" : undefined}>
          {count}
        </span>
      </div>
      <ul className="mt-4 flex gap-4 overflow-x-auto pb-1">
        {videos.map((v, i) => (
          <li key={v.id} className="w-[150px] shrink-0">
            <MadeVideo video={v} file={`${stem} - video${videos.length > 1 ? ` ${videos.length - i}` : ""}.mp4`} title={song.title} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function MadeVideo({ video, file, title }: { video: PhotoVideo; file: string; title: string }) {
  const t = useT("songParts");
  const [saving, setSaving] = useState(false);
  const done = video.status === "done" && !!video.url;
  return (
    <figure>
      <div className="relative aspect-[9/16] overflow-hidden rounded-2xl bg-fg/[0.05]">
        {done ? (
          <video src={`${video.url}#t=0.5`} controls playsInline preload="metadata" className="size-full bg-black object-cover" aria-label={t("songVideo", { title })} />
        ) : (
          <div role="status" className="grid size-full place-items-center p-3 text-center text-[13px] text-muted">
            <span>
              <Loader2 className="mx-auto mb-2 size-5 animate-spin text-accent" aria-hidden />
              {t("makingPercent", { percent: video.progress })}
            </span>
          </div>
        )}
        {done && video.durationMs ? (
          <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-xs font-semibold text-white">{t("videoLength", { length: formatMs(video.durationMs) })}</span>
        ) : null}
      </div>
      <figcaption className="mt-2">
        <Button
          variant="secondary"
          size="sm"
          className="h-11 w-full"
          disabled={!done || saving}
          onClick={() => {
            setSaving(true);
            void saveFile(video.url!, file).finally(() => setSaving(false));
          }}
        >
          {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />} {t("downloadMp4")}
        </Button>
      </figcaption>
    </figure>
  );
}
