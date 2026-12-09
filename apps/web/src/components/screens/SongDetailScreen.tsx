"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Mic, Pencil, Trash2 } from "lucide-react";
import type { Song } from "@songmate/shared";
import { deleteSong, useTakes, useVoiceProfile } from "@/lib/data";
import { InlineError } from "@/components/ApiState";
import { cap, isCatalog, keyAfter, singHref, songDuration, songHref, songSubtitle, suggestedTranspose } from "@/lib/songs";
import { defaultVersion, singVersions, type SingVersion } from "@/lib/versions";
import { WithSong } from "@/components/WithSong";
import { SongArt } from "@/components/songs/SongArt";
import { ListGroup, OwnVoiceBadge, StatusBadge, TakeRow } from "@/components/songs/SongRows";
import { LyricPicture } from "@/components/songs/LyricPicture";
import { SongLyrics } from "@/components/songs/SongLyrics";
import { backgroundOf, BackgroundPicker, PhotoBackdrop, PhotoVideoSection } from "@/components/songs/SongPhotos";
import { VersionList } from "@/components/songs/VersionList";
import { EmptyCard } from "@/components/songs/EmptyCard";
import { CreateArt, PitchLaneArt } from "@/components/site/art";
import { MusicScene } from "@/components/site/MusicScene";
import { Badge, Button, Card, LinkButton, SectionTitle } from "@/components/ui";
import { partColor } from "@/lib/theme";

export function SongDetailScreen({ id }: { id: string }) {
  return <WithSong id={id}>{(song) => <Detail song={song} />}</WithSong>;
}

function notReady(song: Song): string {
  if (isCatalog(song)) return song.status === "draft" ? "Not ready yet" : "Getting it ready…";
  return song.status === "draft" ? "Still a draft" : "Making the music…";
}

function Detail({ song }: { song: Song }) {
  const router = useRouter();
  const profile = useVoiceProfile();
  const takesQ = useTakes(song.id);
  const [picked, setPicked] = useState<SingVersion["id"] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);

  const catalog = isCatalog(song);
  const ready = song.status === "ready";
  const versions = singVersions(song);
  const version = versions.find((v) => v.id === picked) ?? defaultVersion(song, profile);
  const choice = version.choice;
  const songTakes = (takesQ.data ?? []).filter((t) => t.songId === song.id);
  // A duet opens in the key that suits this voice (or the last one used); a solo version has its own key.
  const suggested = song.isDuet ? suggestedTranspose(song, choice, profile) : 0;
  const meta = [
    !catalog && cap(song.mood),
    !catalog && cap(song.language),
    song.key,
    `${song.bpm} bpm`,
    songDuration(song),
  ].filter(Boolean);

  const remove = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSong(song.id);
      router.push("/app/search");
    } catch (err) {
      setDeleteError(err);
      setDeleting(false);
    }
  };

  return (
    <div className="animate-fade-up mx-auto max-w-5xl">
      <Link href="/app/search" className="-mt-2 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-full text-sm font-medium text-muted transition-colors duration-150 hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> Sing
      </Link>

      <header className="flex flex-col items-center gap-6 text-center sm:flex-row sm:items-center sm:gap-8 sm:text-left">
        <SongArt song={song} size="lg" className="!rounded-[24px]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] break-words sm:text-5xl">{song.title}</h1>
          <p className="mt-2 text-lg font-medium text-accent">{songSubtitle(song)}</p>
          <p className="mt-1 text-sm text-muted tabular-nums">{meta.join(" · ")}</p>
          {(song.isDuet || song.ownVoice || !ready) && (
            <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
              {song.isDuet && <Badge color={partColor.both}>Duet</Badge>}
              {song.ownVoice && <OwnVoiceBadge />}
              <StatusBadge song={song} />
            </div>
          )}
        </div>
      </header>

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-14">
        <div className="space-y-8 lg:order-2">
          {!ready && (
            <EmptyCard
              role="status"
              art={song.status === "draft" ? <CreateArt /> : <MusicScene height={112} disc="sm" notes />}
              title={notReady(song)}
            />
          )}

          {catalog ? (
            song.catalog && (
              <LinkButton href={songHref(song)} size="lg" className="w-full">
                <Mic className="size-5" aria-hidden /> {ready ? "Choose your version" : "Open song"}
              </LinkButton>
            )
          ) : ready ? (
            <section>
              <SectionTitle title="Which part will you sing?" />
              <VersionList song={song} versions={versions} selected={version} onChange={(v) => setPicked(v.id)} />
              <div className="mt-4 overflow-hidden rounded-[24px] bg-card p-5">
                <div className="motion-always" aria-hidden>
                  <PitchLaneArt />
                </div>
                <Button size="lg" className="mt-4 w-full" onClick={() => router.push(singHref(song, choice, song.isDuet ? undefined : version.transpose))}>
                  <Mic className="size-5" aria-hidden /> Start singing
                </Button>
                {suggested !== 0 && <p className="mt-3 text-center text-sm text-muted">{keyAfter(song, suggested)} suits your voice.</p>}
              </div>
            </section>
          ) : (
            <LinkButton href={song.status === "draft" ? `/app/songs/${song.id}/edit` : `/app/songs/${song.id}/generating`} size="lg" className="w-full">
              {song.status === "draft" ? "Finish lyrics" : "View progress"}
            </LinkButton>
          )}

          {takesQ.error != null && <InlineError error={takesQ.error} onRetry={takesQ.reload} />}
          {songTakes.length > 0 && (
            <section>
              <SectionTitle title="Your takes" />
              <ListGroup>
                {songTakes.slice(0, 5).map((t) => (
                  <TakeRow key={t.id} take={t} />
                ))}
              </ListGroup>
            </section>
          )}

          <PhotoVideoSection song={song} />

          {/* Last, and kept in view on wide screens: the lyrics follow it. */}
          {ready && song.audio?.full && (
            <section className="bg-bg lg:sticky lg:top-6 lg:py-2">
              <SectionTitle title="Listen" />
              <audio ref={setAudio} controls preload="none" src={song.audio.full} className="h-11 w-full" aria-label={`${song.title}, full song`} />
            </section>
          )}
        </div>

        <section className="min-w-0 lg:order-1">
          <SectionTitle
            title="Lyrics"
            action={
              <div className="-my-2.5 -mr-3 flex">
                {song.lines.length > 0 && <LyricPicture song={song} />}
                {!catalog && (
                  <LinkButton href={`/app/songs/${song.id}/edit`} variant="ghost" className="!px-3">
                    <Pencil className="size-4" aria-hidden /> Edit
                  </LinkButton>
                )}
              </div>
            }
          />
          {song.lines.length === 0 && <p className="text-muted">No lyrics yet.</p>}
          {!catalog && <BackgroundPicker song={song} />}
          <PhotoBackdrop url={backgroundOf(song)} className="py-3 sm:px-2 sm:py-5">
            <SongLyrics song={song} choice={choice} audio={audio} onPhoto={!!backgroundOf(song)} />
          </PhotoBackdrop>

          <div className="mt-12">
            {confirming ? (
              <Card className="space-y-4 p-5">
                <p>
                  Delete <span className="font-semibold">“{song.title}”</span> and all its takes? This can&apos;t be undone.
                </p>
                {deleteError != null && <InlineError error={deleteError} />}
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" disabled={deleting} onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                  <Button variant="danger" className="flex-1" disabled={deleting} onClick={() => void remove()}>
                    {deleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} Delete
                  </Button>
                </div>
              </Card>
            ) : (
              <Button variant="ghost" className="-ml-3 !px-3 !text-danger" onClick={() => setConfirming(true)}>
                <Trash2 className="size-4" aria-hidden /> Delete song
              </Button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
