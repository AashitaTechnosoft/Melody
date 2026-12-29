"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Pause, Play } from "lucide-react";
import type { Song } from "@songmate/shared";
import { useSamplePlayer, type SamplePlayer } from "@/components/create/useSamplePlayer";
import { ArrowButton } from "@/components/home/ArrowButton";
import { useScroller } from "@/components/home/useScroller";
import { SongArt } from "@/components/songs/SongArt";
import { rowSubtitle, songTarget, statusLabel } from "@/components/songs/songTarget";
import { api, mediaUrl } from "@/lib/api";
import { isDemoSong, keys, ownSongs, useAccountToken } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { useQuery } from "@/lib/query";
import { songDuration } from "@/lib/songs";
import type { TrendingSong } from "@/lib/trending";

const pill = "flex h-6 items-center justify-center gap-1 rounded-full bg-black/55 text-[10px] font-semibold text-white backdrop-blur-md";

/** One card: the picture (tap to play), a length and one action over it, the title and a line under it. `initial`: that line names a singer, so their initial goes beside it. */
function Card({ art, name, sound, player, badge, action, heading, by, initial }: { art: ReactNode; name: string; sound?: string; player: SamplePlayer; badge: string | null; action: ReactNode; heading: ReactNode; by: string; initial?: boolean }) {
  const t = useT("front");
  const playing = !!sound && player.playing === sound;
  const Icon = playing ? Pause : Play;
  return (
    <li className="w-[150px] shrink-0 snap-start sm:w-[183px]">
      <div className="relative h-[204px] overflow-hidden rounded-[14px] bg-card sm:h-[249px]">
        {art}
        {sound && (
          <button type="button" aria-label={t(playing ? "pause" : "play", { title: name })} onClick={() => player.toggle(sound)} className="absolute inset-0 flex items-start p-3.5 text-white">
            <Icon className="size-4 fill-current drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]" aria-hidden />
          </button>
        )}
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex flex-wrap items-center gap-1">
          {badge && (
            <span className={`${pill} shrink-0 px-2 tabular-nums`}>
              <Play className="size-2 fill-current" aria-hidden />
              {badge}
            </span>
          )}
          {/* Takes a line of its own, at the card's width, when a language's words don't fit beside the length. */}
          <span className="pointer-events-auto grow">{action}</span>
        </div>
      </div>
      <p className="mt-3 truncate text-sm font-bold">{heading}</p>
      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
        {initial && (
          <span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-card-hover text-[10px] font-bold text-fg uppercase" aria-hidden>
            {[...by][0]}
          </span>
        )}
        <span className="truncate">{by}</span>
      </p>
    </li>
  );
}

/**
 * The cards under the idea box: the person's songs as "Your songs" on the Sing page lists them (made here
 * or picked from search, newest first); until they have made or picked one (or signed out), the latest
 * Bollywood songs.
 */
export function SongShelf({ trending, onMakeLike }: { trending: TrendingSong[]; onMakeLike: (title: string) => void }) {
  const t = useT("front");
  // Only for a signed-in account: asking without one would make a guest account for every visitor.
  const token = useAccountToken();
  const songs = useQuery<Song[]>(token ? keys.songs : null, () => api.listSongs());
  const theirs = ownSongs(songs.data).filter((s) => !s.archived);
  // The demo songs on their own aren't a list of the person's songs.
  const mine = theirs.some((s) => !isDemoSong(s)) ? theirs.slice(0, 15) : [];
  const waiting = !!token && !songs.data && !songs.error;
  const showMine = mine.length > 0;
  const player = useSamplePlayer();
  const { ref, back, forward, step } = useScroller<HTMLDivElement>();

  if (!waiting && !showMine && !trending.length) return null;

  return (
    <section aria-labelledby="front-songs" className="mt-16">
      {player.element}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 id="front-songs" className="text-[clamp(2rem,6vw,2.75rem)] leading-[1.1] tracking-[-0.01em]" style={{ fontFamily: "var(--font-shelf), var(--font-serif-deva), Georgia, serif" }}>
            {waiting || showMine ? t("mine") : t("bollywood")}
          </h2>
          {!waiting && !showMine && <p className="mt-1 text-xs text-faint">{t("fromApple")}</p>}
        </div>
        <div className="hidden gap-2 sm:flex">
          <ArrowButton way="back" label={t("back")} disabled={!back} onClick={() => step(-1)} className="grid" />
          <ArrowButton way="forward" label={t("forward")} disabled={!forward} onClick={() => step(1)} className="grid" />
        </div>
      </div>

      {player.failed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t("playFailed")}
        </p>
      )}

      <div ref={ref} className="mt-5 snap-x overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="flex w-max gap-4 sm:gap-[29px]">
          {waiting
            ? Array.from({ length: 5 }, (_, i) => <li key={i} className="h-[204px] w-[150px] animate-pulse rounded-[14px] bg-card sm:h-[249px] sm:w-[183px]" />)
            : showMine
              ? mine.map((s) => {
                  const url = s.audio?.full ?? s.audio?.instrumental;
                  return (
                    <Card
                      key={s.id}
                      name={s.title}
                      sound={s.status === "ready" && url ? mediaUrl(url) : undefined}
                      player={player}
                      // A found song's picture, else the colour cover, its initial moved down to clear the play button.
                      art={<SongArt song={s} size="fill" className="!aspect-auto !h-full !rounded-none [&>span]:!top-11" />}
                      badge={statusLabel(s) ? null : songDuration(s)}
                      action={
                        <Link href={songTarget(s)} className={`${pill} w-full hover:bg-black/75`}>
                          {statusLabel(s) ?? t("open")}
                        </Link>
                      }
                      heading={<Link href={songTarget(s)}>{s.title}</Link>}
                      by={rowSubtitle(s)}
                    />
                  );
                })
              : trending.map((s) => (
                  <Card
                    key={s.id}
                    name={s.title}
                    sound={s.preview}
                    player={player}
                    // Apple's own artwork, already sized; next/image would need its host in the config.
                    // eslint-disable-next-line @next/next/no-img-element
                    art={<img src={s.art} alt="" loading="lazy" className="size-full object-cover" />}
                    badge="0:30"
                    action={
                      // Two lines where a language needs them: the card is narrow.
                      <button type="button" onClick={() => onMakeLike(s.title)} className={`${pill} !h-auto min-h-6 w-full px-1.5 py-0.5 text-center leading-[1.25] break-words hover:bg-black/75`}>
                        {t("makeLike")}
                      </button>
                    }
                    heading={
                      <a href={s.link} target="_blank" rel="noopener noreferrer" aria-label={t("onApple", { title: s.title })} className="hover:underline">
                        {s.title}
                      </a>
                    }
                    by={s.artist}
                    initial
                  />
                ))}
        </ul>
      </div>
    </section>
  );
}
