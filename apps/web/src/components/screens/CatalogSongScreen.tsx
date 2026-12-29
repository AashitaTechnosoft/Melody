"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BadgeCheck, Loader2, Mic } from "lucide-react";
import type { CatalogVoices, Song } from "@songmate/shared";
import { api, ApiError, errorMessage, type JobView } from "@/lib/api";
import { cacheSong, catalogSongFor, keys, useSongs, useVoiceProfile } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { singHref } from "@/lib/songs";
import { defaultVersion, singVersions, soloSinger, type SingVersion } from "@/lib/versions";
import { ErrorState } from "@/components/ApiState";
import { CatalogThumb } from "@/components/catalog/CatalogThumb";
import { Retime } from "@/components/catalog/Retime";
import { earlyVersion } from "@/components/catalog/earlySong";
import { PartsEditor } from "@/components/catalog/PartsEditor";
import { VersionPicker } from "@/components/catalog/VersionPicker";
import { forgetJob, hitFor, importOnce, isSearchOff, jobFor, searchHref, useSearchOff } from "@/components/catalog/session";
import { EmptyCard } from "@/components/songs/EmptyCard";
import { MusicScene } from "@/components/site/MusicScene";
import { Button, LinkButton, Notice, Skeleton } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

const JOB_POLL_MS = 1000;
const SONG_POLL_MS = 2000;
/** "We couldn't get this song ready", in the language on screen when it is asked for. */
const importFailed = () => tr("catalogSong", "importFailed");

/**
 * An existing song from search: imports it when needed and offers the versions to sing and the studio
 * once it is ready. Until then the studio can be opened and waits for it. Opening it afresh starts over; Back shows it as it was left.
 */
export function CatalogSongScreen({ videoId }: { videoId: string }) {
  const { bfcacheId } = useRouter();
  return <CatalogSong key={`${videoId}:${bfcacheId}`} videoId={videoId} />;
}

/** A wrong answer for this video (not a song, too long, gone): trying again can't help. */
const permanent = (err: unknown) => err instanceof ApiError && [400, 404, 422].includes(err.status);
/** Network trouble or a busy server: keep polling. */
const passing = (err: unknown) => !(err instanceof ApiError) || err.unreachable || err.status >= 500 || err.status === 429;

function CatalogSong({ videoId }: { videoId: string }) {
  const t = useT("catalogSong");
  const songs = useSongs();
  const searchOff = useSearchOff();
  const song = catalogSongFor(songs.data, videoId);
  const status = song?.status;
  const [failure, setFailure] = useState<unknown>(null);
  /** The user pressed Retry: import again even though a failed song is in the library. */
  const [forced, setForced] = useState(false);
  /** It was in the library while this page was open, so if it's gone it was deleted. */
  const [seen, setSeen] = useState(false);
  if (song && !seen) setSeen(true);
  if (forced && status === "generating") setForced(false); // one Retry, one import

  // Only once the library is known: importing a song that's already there would make a second copy.
  const libraryKnown = songs.data !== undefined && !songs.fetching;
  const wanted = song ? status === "draft" && forced : forced || !seen;
  const startImport = libraryKnown && !failure && wanted;
  useEffect(() => {
    if (!startImport) return;
    importOnce(videoId).catch(setFailure);
  }, [startImport, videoId]);

  const { job, netError } = useImportProgress(status === "generating" && !failure ? song?.id : undefined, setFailure);

  const retry = async () => {
    // An import whose answer got lost may have reached the server, so look again first.
    await songs.reload();
    setFailure(null);
    setForced(true);
  };

  const hit = hitFor(videoId);
  const title = song?.title ?? hit?.title;
  const artist = song ? song.catalog?.artist : hit?.artist;
  const originalTitle = song ? song.catalog?.originalTitle : hit?.originalTitle;
  const notReady = (
    <NotReady
      videoId={videoId}
      song={song}
      title={title}
      artist={artist}
      originalTitle={originalTitle}
      canStart={!!song || libraryKnown}
      job={status === "generating" ? job : null}
      onFail={setFailure}
    />
  );
  const body = () => {
    if (song && status === "ready") return <Ready song={song} />;
    if (songs.error) return <ErrorState error={songs.error} onRetry={songs.reload} title={t("songsFailed")} />;
    if (failure || (!wanted && status === "draft") || (seen && !song && !wanted && libraryKnown)) {
      const err = failure ?? new Error(song ? t("importFailed") : t("gone"));
      if (isSearchOff(err))
        return (
          <EmptyCard
            art={<MusicScene height={112} disc="sm" />}
            title={t("notAvailable")}
            action={
              <div className="flex flex-wrap gap-2.5">
                <LinkButton href="/app/search">{t("pickSong")}</LinkButton>
                <LinkButton href="/app/create" variant="secondary">
                  {t("createSong")}
                </LinkButton>
              </div>
            }
          />
        );
      return (
        <ErrorState
          error={err}
          onRetry={permanent(err) ? undefined : retry}
          title={t("readyFailed")}
          action={
            <LinkButton href={searchHref()} variant="ghost">
              {t("findAnother")}
            </LinkButton>
          }
        />
      );
    }
    if (status === "generating")
      return (
        <>
          {notReady}
          {netError != null && (
            <Notice tone="warn" className="mt-5">
              {t("stillTrying", { error: errorMessage(netError) })}
            </Notice>
          )}
        </>
      );
    return notReady;
  };

  return (
    <div className="animate-fade-up">
      <Link href={searchHref()} className="-ml-2 inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted transition-colors duration-150 hover:text-fg">
        <ArrowLeft className="size-4" /> {searchOff ? t("songs") : t("search")}
      </Link>
      <div className="mt-2 grid gap-7 lg:grid-cols-2 lg:gap-12">
        <header>
          <CatalogThumb url={song?.catalog?.thumbnailUrl ?? hit?.thumbnailUrl} wide />
          {title ? (
            <h1 className="mt-5 text-[2rem] leading-[1.1] font-bold tracking-[-0.03em] break-words sm:text-[2.5rem]">{title}</h1>
          ) : (
            <>
              <h1 className="sr-only">{t("singThis")}</h1>
              {!failure && <Skeleton className="mt-5 h-8 w-3/5" />}
            </>
          )}
          {artist && <p className="mt-1 text-lg font-medium text-accent">{artist}</p>}
        </header>
        <div>{body()}</div>
      </div>
    </div>
  );
}

/**
 * A song that isn't ready yet: the same page as a ready one, with what there is already. Start singing opens
 * the studio right away; it waits for the karaoke there.
 */
function NotReady({
  videoId,
  song,
  title,
  artist,
  originalTitle,
  canStart,
  job,
  onFail,
}: {
  videoId: string;
  song?: Song;
  title?: string;
  artist?: string;
  originalTitle?: string;
  /** The library is known, so starting an import can't make a second copy. */
  canStart: boolean;
  job: JobView | null;
  onFail: (err: unknown) => void;
}) {
  const t = useT("catalogSong");
  const router = useRouter();
  const [starting, setStarting] = useState(false);
  const heading = useId();
  if (!title)
    return (
      <div aria-hidden className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-24 w-full rounded-[24px]" />
        <Skeleton className="h-14 w-full rounded-full" />
      </div>
    );
  const { kind, version } = earlyVersion(originalTitle ?? title, artist ?? "");
  const label = (
    <>
      {starting ? <Loader2 className="size-5 animate-spin" /> : <Mic className="size-5" />} {t("startSinging")}
    </>
  );
  // Pressed before the song is in the library: take it there first (the same request the page has made).
  const start = () => {
    setStarting(true);
    importOnce(videoId).then(
      (r) => router.push(singHref(r.song, "solo", 0)),
      (err) => {
        setStarting(false);
        onFail(err);
      },
    );
  };
  return (
    <section>
      {artist && (
        <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px]">
          <span className="font-semibold break-words">{artist}</span>
          <span className="text-muted">· {t(kind === "duet" ? "duet" : "solo")}</span>
        </p>
      )}
      <h2 id={heading} className="mb-3 text-xl font-bold tracking-[-0.02em]">
        {t("whichPart")}
      </h2>
      <VersionPicker versions={[version]} value={version.id} onChange={() => {}} labelledBy={heading} />
      {song ? (
        <LinkButton href={singHref(song, "solo", 0)} size="lg" className="mt-5 w-full">
          {label}
        </LinkButton>
      ) : (
        <Button size="lg" className="mt-5 w-full" onClick={start} disabled={!canStart || starting}>
          {label}
        </Button>
      )}
      {job && <KaraokeProgress job={job} />}
      <p className="mt-1 text-[13px] text-muted">{t("waitNote")}</p>
      <div className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold tracking-[-0.02em]">{t("whoSings")}</h2>
          <Button variant="secondary" size="sm" disabled>
            {t("checkLines")}
          </Button>
        </div>
        <p className="text-sm text-muted">{t("checkLater")}</p>
      </div>
    </section>
  );
}

function KaraokeProgress({ job }: { job: JobView }) {
  const t = useT("catalogSong");
  const pct = Math.max(3, Math.min(100, Math.round(job.progress)));
  return <p className="mt-2 text-[13px] text-faint tabular-nums">{t("karaokeComing", { pct })}</p>;
}

/** Follows the import of a `generating` song: its job when started in this tab, else the song itself. */
function useImportProgress(songId: string | undefined, onFail: (err: unknown) => void) {
  const [job, setJob] = useState<JobView | null>(null);
  const [netError, setNetError] = useState<unknown>(null);

  useEffect(() => {
    if (!songId) return;
    const ctrl = new AbortController();
    const gone = () => ctrl.signal.aborted;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const jobId = jobFor(songId);
      let wait = jobId ? JOB_POLL_MS : SONG_POLL_MS;
      try {
        if (jobId) {
          const j = await api.getJob(jobId, ctrl.signal);
          if (gone()) return;
          setJob(j);
          if (j.status === "failed") {
            forgetJob(songId);
            onFail(new Error(j.error || importFailed()));
            // The server puts the song back to draft.
            invalidate(keys.songs, keys.song(songId));
            return;
          }
          if (j.status === "done") {
            forgetJob(songId);
            wait = 0; // read the finished song
          }
        } else {
          const s = await api.getSong(songId);
          if (gone()) return;
          if (s.status === "draft") onFail(new Error(importFailed()));
          cacheSong(s);
          if (s.status !== "generating") return;
        }
        setNetError(null);
      } catch (err) {
        if (gone()) return;
        if (jobId && err instanceof ApiError && err.status === 404) {
          forgetJob(songId); // the server forgot the job: follow the song instead
          wait = 0;
        } else if (err instanceof ApiError && err.status === 404) {
          invalidate(keys.songs); // deleted meanwhile
          return;
        } else if (passing(err)) {
          setNetError(err);
          wait = err instanceof ApiError && err.retryAfterSec ? err.retryAfterSec * 1000 : SONG_POLL_MS;
        } else {
          onFail(err);
          return;
        }
      }
      timer = setTimeout(tick, wait);
    };
    // A timer even for the first tick: a StrictMode re-run then sends it only once.
    timer = setTimeout(tick, 0);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [songId, onFail]);

  return { job: job && job.songId === songId ? job : null, netError };
}

function Ready({ song }: { song: Song }) {
  const t = useT("catalogSong");
  const profile = useVoiceProfile();
  const [picked, setPicked] = useState<SingVersion["id"] | null>(null);
  const voices = song.catalog?.voices;
  // Unchecked songs open the line editor; checked ones keep it behind a button.
  const [editing, setEditing] = useState(voices ? !voices.verified : false);
  const heading = useId();
  const partsHeading = useId();
  const versions = singVersions(song);
  const version = versions.find((v) => v.id === picked) ?? defaultVersion(song, profile);
  const canEdit = song.lines.length > 0;
  return (
    <section>
      <Singers song={song} voices={voices} />
      <h2 id={heading} className="mb-3 text-xl font-bold tracking-[-0.02em]">
        {t("whichPart")}
      </h2>
      <VersionPicker versions={versions} value={version.id} onChange={setPicked} labelledBy={heading} />
      {song.lines.length === 0 && <Notice className="mt-3">{t("noSynced")}</Notice>}
      <LinkButton href={singHref(song, version.choice, version.transpose)} size="lg" className="mt-5 w-full">
        <Mic className="size-5" /> {t("startSinging")}
      </LinkButton>
      <Retime song={song} />
      {canEdit && (
        <div className="mt-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id={partsHeading} className="text-xl font-bold tracking-[-0.02em]">
              {t("whoSings")}
            </h2>
            {!editing && (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                {t("checkLines")}
              </Button>
            )}
          </div>
          {voices && !voices.verified && (
            <Notice tone="warn" className="mb-3">
              {voices.expected === "duet"
                ? t("duetUnsure")
                : t("guessed")}
            </Notice>
          )}
          {editing ? (
            <PartsEditor song={song} onDone={() => setEditing(false)} />
          ) : (
            <p className="text-sm text-muted">{t("linesMarked")}</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Who sings the song: the singers' names, or "Duet" / "Male singer" / "Female singer", and whether it is checked. */
function Singers({ song, voices }: { song: Song; voices?: CatalogVoices }) {
  const t = useT("catalogSong");
  // A duet whose lines aren't split yet is still a duet.
  const kind = voices?.expected ?? voices?.kind ?? (song.isDuet ? "duet" : soloSinger(song));
  const names = voices?.singers ?? [];
  const who = names.length ? names.join(" & ") : kind === "duet" ? t("duet") : kind === "male" ? t("maleSinger") : t("femaleSinger");
  const what = kind === "duet" ? t("duet") : t("solo");
  return (
    <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px]">
      <span className="font-semibold">{who}</span>
      {names.length > 0 && <span className="text-muted">· {what}</span>}
      {voices?.verified && (
        <span className="inline-flex items-center gap-1 text-sm font-medium text-success">
          <BadgeCheck className="size-4" aria-hidden /> {t("checked")}
        </span>
      )}
    </p>
  );
}
