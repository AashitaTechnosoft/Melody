"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play } from "lucide-react";
import { formatMs, type Song, type SongTune } from "@songmate/shared";
import { api } from "@/lib/api";
import { cacheSong, keys } from "@/lib/data";
import { currentLang } from "@/lib/words";
import { useT } from "@/lib/i18n";
import { invalidate, useQuery } from "@/lib/query";
import { InlineError } from "@/components/ApiState";
import { ListGroup } from "@/components/songs/SongRows";
import { Button, SectionTitle } from "@/components/ui";

const POLL_MS = 5000;

const whenOf = (iso: string) => new Date(iso).toLocaleString(currentLang(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The song's other tunes: listen to one and make the song play it. Nothing while there is none. */
export function OtherTunes({ song, onPlay }: { song: Song; onPlay: () => void }) {
  const t = useT("songDetail");
  const q = useQuery<SongTune[]>(keys.songTunes(song.id), () => api.songTunes(song.id));
  const { data: tunes, reload } = q;
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [using, setUsing] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Other music since (made again, or switched elsewhere): the list has changed too.
  const audio = song.audio?.full;
  const listed = useRef(audio);
  useEffect(() => {
    if (listed.current === audio) return;
    listed.current = audio;
    void reload();
  }, [audio, reload]);

  const making = tunes?.some((x) => x.status === "making") ?? false;
  useEffect(() => {
    if (!making) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [making, reload]);

  // The song's own player started: only one plays at a time.
  useEffect(() => {
    if (!playing) return;
    const stop = (e: Event) => e.target !== player.current && player.current?.pause();
    document.addEventListener("play", stop, true);
    return () => document.removeEventListener("play", stop, true);
  }, [playing]);

  if (!tunes?.length) return null;

  const toggle = (tune: SongTune) => {
    const a = player.current;
    if (!a || !tune.audio?.full) return;
    if (playing === tune.id) return a.pause();
    onPlay();
    a.src = tune.audio.full;
    setPlaying(tune.id);
    void a.play().catch(() => setPlaying(null));
  };

  const use = async (tune: SongTune) => {
    setUsing(tune.id);
    setError(null);
    player.current?.pause();
    try {
      cacheSong(await api.useTune(song.id, tune.id));
      invalidate(keys.songTunes(song.id));
    } catch (err) {
      setError(err);
    } finally {
      setUsing(null);
    }
  };

  return (
    <section className="max-w-[720px]">
      <SectionTitle title={t("otherTunes")} sub={t("otherTunesSub")} />
      <audio ref={player} preload="none" onPause={() => setPlaying(null)} onEnded={() => setPlaying(null)} />
      <ListGroup>
        {tunes.map((tune) =>
          tune.status === "making" ? (
            <li key={tune.id} role="status" className="flex items-center gap-3.5 px-4 py-3.5 text-sm text-muted">
              <Loader2 className="size-5 shrink-0 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
              {t("tuneMaking")}
            </li>
          ) : (
            <li key={tune.id} className="flex items-center gap-3.5 px-4 py-3">
              <button
                type="button"
                onClick={() => toggle(tune)}
                aria-label={playing === tune.id ? t("pauseTune") : t("playTune", { when: whenOf(tune.createdAt) })}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-accent/15 text-accent transition-transform duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {playing === tune.id ? <Pause className="size-5 fill-current" aria-hidden /> : <Play className="ml-0.5 size-5 fill-current" aria-hidden />}
              </button>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{whenOf(tune.createdAt)}</span>
                <span className="block text-sm text-muted tabular-nums">
                  {[tune.durationMs && formatMs(tune.durationMs), tune.otherLyrics && t("tuneOtherLyrics")].filter(Boolean).join(" · ")}
                </span>
              </span>
              <Button variant="secondary" size="sm" className="shrink-0" disabled={using !== null} onClick={() => void use(tune)}>
                {using === tune.id && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {t("useTune")}
              </Button>
            </li>
          ),
        )}
      </ListGroup>
      {error != null && <InlineError error={error} />}
    </section>
  );
}
