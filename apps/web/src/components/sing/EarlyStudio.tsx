"use client";

import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { Song } from "@songmate/shared";
import { errorMessage, isApiError } from "@/lib/api";
import { useSongQuery } from "@/lib/data";
import { singHref } from "@/lib/songs";
import { earlyLines, earlyVersion, useWords } from "@/components/catalog/earlySong";
import { importOnce } from "@/components/catalog/session";
import { useGenerationProgress } from "@/components/songs/generation";
import { Button } from "@/components/ui";
import { useT } from "@/lib/i18n";

/**
 * The studio while the karaoke is made: the same screen, its words running on the song's clock without music,
 * and the singer's voice recorded.
 */
export interface Preparing {
  /** How far the karaoke is, for the line above the stage; null once it can't come. */
  status: ReactNode;
  /** Over the pitch lane when the karaoke can't come: why, and Retry. */
  panel: ReactNode;
  /** Which version it is, for the line under the title. */
  version: string;
  findingWords: boolean;
  /** The song can't be got ready: there is nothing to sing to. */
  stopped: boolean;
  /** Set once the karaoke is ready: switches to the full studio. */
  onReady?: () => void;
}

/**
 * A searched song before it is ready: the studio at once. The words and the lane run without music, so the
 * singer can already record; the music, notes and score come with the karaoke.
 */
export function EarlyStudio({ song, onReady, Studio }: { song: Song; onReady: () => void; Studio: ComponentType<{ song: Song; preparing: Preparing }> }) {
  const t = useT("singScreen");
  const tc = useT("catalogSong");
  const tu = useT("commonUi");
  const router = useRouter();
  const { videoId, artist, originalTitle } = song.catalog!;
  const { kind, version } = earlyVersion(originalTitle ?? song.title, artist);
  const part = kind === "male" || kind === "female" ? kind : "both";
  const words = useWords(song.title, artist, song.durationMs);
  const lines = useMemo(() => (words ? earlyLines(words, song.id, part, song.durationMs) : []), [words, song.id, part, song.durationMs]);
  const { progress } = useGenerationProgress(song);
  const { refetchError } = useSongQuery(song.id);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  // Gone: a server that keeps songs in memory was restarted, or the song was deleted elsewhere.
  const gone = isApiError(refetchError, "not_found");
  // A failed import leaves the song a draft.
  const stopped = gone || song.status === "draft";
  const pct = progress === null ? null : Math.max(3, Math.min(100, Math.round(progress * 100)));

  const retry = () => {
    setRetrying(true);
    setRetryError(null);
    importOnce(videoId).then(
      (r) => {
        setRetrying(false);
        if (r.song.id !== song.id) router.replace(singHref(r.song, "solo", 0));
      },
      (err) => {
        setRetrying(false);
        setRetryError(errorMessage(err));
      },
    );
  };

  const status = stopped ? null : (
    <span role="status">
      <span className="block font-semibold text-fg tabular-nums">{pct === null ? t("gettingReady") : t("gettingReadyPct", { pct })}</span>
      {t("joinsByItself")}
    </span>
  );

  const panel = stopped && (
    // Scrolls when the lane is squeezed on a short phone.
    <div className="absolute inset-0 flex overflow-y-auto bg-bg/90 px-5 py-2 text-center">
      <div className="m-auto w-full max-w-xs">
        <p role="alert" className="text-sm font-semibold">
          {tc(gone ? "gone" : "importFailed")}
        </p>
        {retryError && <p className="mt-1 text-xs text-muted">{retryError}</p>}
        <Button size="sm" className="mt-3" onClick={retry} disabled={retrying}>
          {retrying && <Loader2 className="size-4 animate-spin" />} {tu("retry")}
        </Button>
      </div>
    </div>
  );

  // Its words and no notes; no music of its own even once it is ready, as switching to that is the full studio's.
  const early: Song = { ...song, audio: undefined, isDuet: false, bpm: 0, lines };

  return (
    <Studio
      song={early}
      preparing={{ status, panel, version: version.label, findingWords: words === undefined, stopped, onReady: song.status === "ready" ? onReady : undefined }}
    />
  );
}
