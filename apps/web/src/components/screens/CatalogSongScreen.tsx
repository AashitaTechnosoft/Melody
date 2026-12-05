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
import { ImportProgress } from "@/components/catalog/ImportProgress";
import { Retime } from "@/components/catalog/Retime";
import { PartsEditor } from "@/components/catalog/PartsEditor";
import { VersionPicker } from "@/components/catalog/VersionPicker";
import { forgetJob, hitFor, importOnce, isSearchOff, jobFor, searchHref, useSearchOff } from "@/components/catalog/session";
import { EmptyCard } from "@/components/songs/EmptyCard";
import { MusicScene } from "@/components/site/MusicScene";
import { Button, LinkButton, Notice, Skeleton } from "@/components/ui";

const JOB_POLL_MS = 1000;
const SONG_POLL_MS = 2000;
const IMPORT_FAILED = "We couldn't get this song ready. Please try again.";
const GONE = "This song is no longer in your songs. Retry to get it again.";

/**
 * An existing song from search: imports it when needed (with progress), then offers the versions to
 * sing and opens the studio. Opening it afresh starts over; Back shows it as it was left.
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

  const body = () => {
    if (song && status === "ready") return <Ready song={song} />;
    if (songs.error) return <ErrorState error={songs.error} onRetry={songs.reload} title="Couldn't load your songs" />;
    if (failure || (!wanted && status === "draft") || (seen && !song && !wanted && libraryKnown)) {
      const err = failure ?? new Error(song ? IMPORT_FAILED : GONE);
      if (isSearchOff(err))
        return (
          <EmptyCard
            art={<MusicScene height={112} disc="sm" />}
            title="This song isn't available here"
            action={
              <div className="flex flex-wrap gap-2.5">
                <LinkButton href="/app/search">Pick a song</LinkButton>
                <LinkButton href="/app/create" variant="secondary">
                  Create a song
                </LinkButton>
              </div>
            }
          />
        );
      return (
        <ErrorState
          error={err}
          onRetry={permanent(err) ? undefined : retry}
          title="Couldn't get this song ready"
          action={
            <LinkButton href={searchHref()} variant="ghost">
              Find another song
            </LinkButton>
          }
        />
      );
    }
    if (status === "generating")
      return (
        <>
          <ImportProgress job={job} />
          {netError != null && (
            <Notice tone="warn" className="mt-5">
              {errorMessage(netError)} Still trying…
            </Notice>
          )}
        </>
      );
    return (
      <div role="status" className="flex min-h-11 items-center gap-3 py-6 text-muted">
        <Loader2 className="size-5 animate-spin text-accent" aria-hidden /> Getting the song…
      </div>
    );
  };

  const hit = hitFor(videoId);
  const title = song?.title ?? hit?.title;
  const artist = song ? song.catalog?.artist : hit?.artist;
  return (
    <div className="animate-fade-up">
      <Link href={searchHref()} className="-ml-2 inline-flex h-11 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-muted transition-colors duration-150 hover:text-fg">
        <ArrowLeft className="size-4" /> {searchOff ? "Songs" : "Search"}
      </Link>
      <div className="mt-2 grid gap-7 lg:grid-cols-2 lg:gap-12">
        <header>
          <CatalogThumb url={song?.catalog?.thumbnailUrl ?? hit?.thumbnailUrl} wide />
          {title ? (
            <h1 className="mt-5 text-[2rem] leading-[1.1] font-bold tracking-[-0.03em] break-words sm:text-[2.5rem]">{title}</h1>
          ) : (
            <>
              <h1 className="sr-only">Sing this song</h1>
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
            onFail(new Error(j.error || IMPORT_FAILED));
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
          if (s.status === "draft") onFail(new Error(IMPORT_FAILED));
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
        Which part will you sing?
      </h2>
      <VersionPicker versions={versions} value={version.id} onChange={setPicked} labelledBy={heading} />
      {song.lines.length === 0 && <Notice className="mt-3">No synced lyrics yet. You can still sing along.</Notice>}
      <LinkButton href={singHref(song, version.choice, version.transpose)} size="lg" className="mt-5 w-full">
        <Mic className="size-5" /> Start singing
      </LinkButton>
      <Retime song={song} />
      {canEdit && (
        <div className="mt-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id={partsHeading} className="text-xl font-bold tracking-[-0.02em]">
              Who sings which line?
            </h2>
            {!editing && (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                Check the lines
              </Button>
            )}
          </div>
          {voices && !voices.verified && (
            <Notice tone="warn" className="mb-3">
              {voices.expected === "duet"
                ? "This sounds like a duet, but Melody couldn't tell whose lines are whose. Mark who sings each line, then save."
                : "Melody guessed who sings each line. Play a line if you're not sure, fix any that are wrong, then save."}
            </Notice>
          )}
          {editing ? (
            <PartsEditor song={song} onDone={() => setEditing(false)} />
          ) : (
            <p className="text-sm text-muted">Each line is marked with who sings it. If any are wrong, you can fix them.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Who sings the song: the singers' names, or "Duet" / "Male singer" / "Female singer", and whether it is checked. */
function Singers({ song, voices }: { song: Song; voices?: CatalogVoices }) {
  // A duet whose lines aren't split yet is still a duet.
  const kind = voices?.expected ?? voices?.kind ?? (song.isDuet ? "duet" : soloSinger(song));
  const names = voices?.singers ?? [];
  const who = names.length ? names.join(" & ") : kind === "duet" ? "Duet" : kind === "male" ? "Male singer" : "Female singer";
  const what = kind === "duet" ? "Duet" : "Solo";
  return (
    <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px]">
      <span className="font-semibold">{who}</span>
      {names.length > 0 && <span className="text-muted">· {what}</span>}
      {voices?.verified && (
        <span className="inline-flex items-center gap-1 text-sm font-medium text-success">
          <BadgeCheck className="size-4" aria-hidden /> Checked
        </span>
      )}
    </p>
  );
}
