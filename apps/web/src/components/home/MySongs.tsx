"use client";

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Kalam } from "next/font/google";
import { Disc3, Music, Pause, Play, Plus } from "lucide-react";
import type { Song, Take } from "@songmate/shared";
import { useSamplePlayer } from "@/components/create/useSamplePlayer";
import { lineFont, rangSection } from "@/components/home/RangTitle";
import { rowSubtitle } from "@/components/songs/songTarget";
import { cx, Skeleton } from "@/components/ui";
import { silenceAppSounds } from "@/lib/audio/appSounds";
import { isDemoSong, useSongs, useTakes } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { isCatalog, songHref } from "@/lib/songs";
import "./mySongs.css";

/** The names on the sleeves, as written by hand. */
const hand = Kalam({ weight: "700", subsets: ["latin", "devanagari"], display: "swap" });

/** Records on show before "See all my songs": with the blank one they fill a row on a wide screen. */
const SHOWN = 3;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** One record: a song, and the person's latest recording of it when they have sung it. */
type Disc = { song: Song; take?: Take; at: string };

/**
 * What the person has made or sung, newest first: their own finished songs, and any song (from search
 * too) they have recorded themselves singing.
 */
function records(songs: Song[] | undefined, takes: Take[] | undefined): Disc[] {
  const sung = new Map<string, Take>();
  for (const take of takes ?? []) {
    if (take.audioUrl && take.createdAt > (sung.get(take.songId)?.createdAt ?? "")) sung.set(take.songId, take);
  }
  return (songs ?? [])
    .flatMap((song): Disc[] => {
      const take = sung.get(song.id);
      const made = song.status === "ready" && !isCatalog(song) && !isDemoSong(song);
      if (song.archived || (!take && !made)) return [];
      return [{ song, take, at: take?.createdAt ?? song.createdAt }];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * "Your songs, on record", on the signed-in home: the person's songs as vinyl records, to play right here
 * or open. The blank record goes to the Sing page, to find a song to sing.
 */
export function MySongs() {
  const t = useT("homeScreen");
  const pages = useT("appPages");
  const router = useRouter();
  const songsQ = useSongs();
  const takesQ = useTakes();
  const titleId = useId();
  const listId = useId();
  const [all, setAll] = useState(false);
  const { element, playing, failed, toggle, stop } = useSamplePlayer();
  const section = useRef<HTMLElement>(null);

  // One sound at a time, and none once the page is left (Next keeps it, hidden, where the audio would play on).
  useLayoutEffect(() => {
    const other = (e: Event) => {
      if (!section.current?.contains(e.target as Node)) stop();
    };
    document.addEventListener("play", other, true);
    return () => {
      document.removeEventListener("play", other, true);
      stop();
    };
  }, [stop]);

  const play = (url: string) => {
    if (playing !== url) silenceAppSounds();
    toggle(url);
  };

  // Nothing to show and nothing coming: the rest of the page says what is wrong.
  if (!songsQ.data && songsQ.error) return null;

  const songs = records(songsQ.data, takesQ.data);
  // Without the recordings (they failed to load) the made songs still show.
  const loading = !songsQ.data || (!takesQ.data && !takesQ.error);
  const empty = !loading && !songs.length;
  const second = t("recTitle2");

  return (
    <section ref={section} aria-labelledby={titleId} className={cx(rangSection, "rec")}>
      <p className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent/12 px-3.5 py-1.5 text-[13px] font-semibold text-accent">
        <Disc3 className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0">{t("recEyebrow")}</span>
      </p>
      <h2 id={titleId} className="mt-3 text-center text-[clamp(1.75rem,6vw,2.75rem)] leading-[1.15] font-semibold tracking-[-0.03em] text-balance">
        {t("recTitle1")}
        <br />
        <span className={cx("rang-line", lineFont(second))}>{second}</span>
      </h2>
      <p className="mt-3 max-w-[34rem] text-center text-[15px] text-balance text-muted">{t(empty ? "recEmpty" : "recSub")}</p>

      <ul id={listId} className={cx("rec-grid", empty && "rec-grid-one")}>
        {loading ? (
          Array.from({ length: SHOWN }, (_, i) => (
            <li key={i} className="rec-item" aria-hidden>
              <div className="rec-art">
                <Skeleton className="rec-loading" />
              </div>
            </li>
          ))
        ) : (
          <>
            {(all ? songs : songs.slice(0, SHOWN)).map(({ song, take }) => {
              // A sung one plays the person's own voice.
              const url = take?.audioUrl ?? song.audio?.full ?? song.audio?.instrumental;
              return <SongRecord key={song.id} song={song} take={take} url={url} playing={!!url && playing === url} failed={!!url && failed === url} onPlay={play} />;
            })}
            <li className="rec-item">
              <button type="button" onClick={() => router.push("/app/search")} className={cx("rec-add", focusRing)}>
                <span className="rec-art">
                  <span className="rec-blank">
                    <Plus className="size-8" strokeWidth={1.5} aria-hidden />
                  </span>
                </span>
                <span className="mt-3.5 block text-sm font-bold">{t(empty ? "recFirst" : "recNext")}</span>
                <span className="block text-xs text-muted">{pages("singSong")}</span>
              </button>
            </li>
          </>
        )}
      </ul>

      {songs.length > SHOWN && (
        <button
          type="button"
          aria-expanded={all}
          aria-controls={listId}
          onClick={() => setAll((v) => !v)}
          className={cx("rang-start mt-7 inline-flex min-h-12 max-w-full items-center gap-2.5 rounded-full px-7 py-3 text-[15px] font-bold text-white transition-[filter] hover:brightness-110", focusRing)}
        >
          <Music className="size-[18px] shrink-0" strokeWidth={2.4} aria-hidden />
          {t(all ? "recLess" : "recAll")}
        </button>
      )}
      {element}
    </section>
  );
}

/** One song: its record (tap the sleeve or the name to open it) and the button that plays it here. */
function SongRecord({ song, take, url, playing, failed, onPlay }: { song: Song; take?: Take; url: string | undefined; playing: boolean; failed: boolean; onPlay: (url: string) => void }) {
  const t = useT("homeScreen");
  const tFront = useT("front");
  const [a, b] = song.coverGradient;
  const href = take ? `/app/takes/${take.id}` : songHref(song);
  return (
    <li className="rec-item" style={{ "--a": a, "--b": b } as CSSProperties}>
      <div className="rec-art">
        <span className="rec-disc" data-spin={playing || undefined} aria-hidden />
        {/* The same place as the name below, which is the link for keys and screen readers. */}
        <Link href={href} className="rec-sleeve" tabIndex={-1} aria-hidden>
          <span className="rec-side">{t("recSide")}</span>
          <span dir="auto" className={cx("rec-name", hand.className)}>
            {song.title}
          </span>
        </Link>
      </div>
      <div className="rec-meta">
        {url && (
          // Playing is told by an attribute, not a class: a class written again drops the one the click
          // play (ClickMusic) puts on the button, and its wave then stays inside, pushing the icon aside.
          <button type="button" onClick={() => onPlay(url)} aria-label={tFront(playing ? "pause" : "play", { title: song.title })} className={cx("rec-play", focusRing)} data-on={playing || undefined}>
            {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="ml-0.5 size-4 fill-current" aria-hidden />}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5">
            <Link href={href} dir="auto" className={cx("truncate rounded text-sm font-bold hover:underline", focusRing)}>
              {song.title}
            </Link>
            {playing && (
              <span className="rec-eq" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            )}
          </p>
          <p className="truncate text-xs text-muted">{take ? t("recMine") : rowSubtitle(song)}</p>
        </div>
      </div>
      {failed && (
        <p role="alert" className="mt-1.5 text-xs text-danger">
          {t("recCantPlay")}
        </p>
      )}
    </li>
  );
}
