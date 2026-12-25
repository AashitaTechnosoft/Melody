"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Mic, Pencil, Trash2 } from "lucide-react";
import type { Song } from "@songmate/shared";
import { deleteSong, useTakes, useVoiceProfile } from "@/lib/data";
import { InlineError } from "@/components/ApiState";
import { isCatalog, keyAfter, languageLabel, moodLabel, singHref, songDuration, songHref, songSubtitle, suggestedTranspose } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";
import { defaultVersion, singVersions, type SingVersion } from "@/lib/versions";
import { WithSong } from "@/components/WithSong";
import { SongArt } from "@/components/songs/SongArt";
import { ListGroup, OwnVoiceBadge, StatusBadge, TakeRow } from "@/components/songs/SongRows";
import { LyricPicture } from "@/components/songs/LyricPicture";
import { SongLyrics } from "@/components/songs/SongLyrics";
import { backgroundOf, BackgroundPicker, PhotoBackdrop } from "@/components/songs/SongPhotos";
import { OtherTunes } from "@/components/songs/OtherTunes";
import { MadeFromSong, NextSteps, SongPlayer, useWide } from "@/components/songs/SongNext";
import { EmptyCard } from "@/components/songs/EmptyCard";
import { CreateArt } from "@/components/site/art";
import { MusicScene } from "@/components/site/MusicScene";
import { Badge, Button, Card, LinkButton, SectionTitle } from "@/components/ui";
import { partColor } from "@/lib/theme";

export function SongDetailScreen({ id }: { id: string }) {
  return <WithSong id={id}>{(song) => <Detail song={song} />}</WithSong>;
}

function notReady(song: Song): string {
  if (isCatalog(song)) return tr("songDetail", song.status === "draft" ? "notReadyYet" : "gettingReady");
  return tr("songDetail", song.status === "draft" ? "stillDraft" : "makingMusic");
}

function Detail({ song }: { song: Song }) {
  const t = useT("songDetail");
  const router = useRouter();
  const profile = useVoiceProfile();
  const takesQ = useTakes(song.id);
  const [picked, setPicked] = useState<SingVersion["id"] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const wide = useWide();
  const [dedicating, setDedicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);

  const catalog = isCatalog(song);
  const ready = song.status === "ready";
  const versions = singVersions(song);
  const version = versions.find((v) => v.id === picked) ?? defaultVersion(song, profile);
  const choice = version.choice;
  const songTakes = (takesQ.data ?? []).filter((take) => take.songId === song.id);
  // A duet opens in the key that suits this voice (or the last one used); a solo version has its own key.
  const suggested = song.isDuet ? suggestedTranspose(song, choice, profile) : 0;
  const meta = [
    !catalog && moodLabel(song.mood),
    !catalog && languageLabel(song.language),
    song.key,
    t("bpm", { count: song.bpm }),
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

  const singNow = () => router.push(singHref(song, choice, song.isDuet ? undefined : version.transpose));

  return (
    <div className="animate-fade-up mx-auto max-w-[1120px]">
      <Link href="/app/search" className="-mt-2 mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-full text-sm font-medium text-muted transition-colors duration-150 hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> {t("sing")}
      </Link>

      <header className="flex items-center gap-3.5 sm:gap-8">
        <SongArt song={song} size="lg" className="!size-[84px] !rounded-2xl sm:!size-[184px] sm:!rounded-[24px]" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[1.625rem] leading-[1.12] font-extrabold tracking-[-0.03em] break-words sm:text-[3.25rem]">{song.title}</h1>
          <p className="mt-1 text-sm font-semibold text-accent sm:mt-2 sm:text-lg">{songSubtitle(song)}</p>
          <p className="mt-0.5 text-[13px] text-muted tabular-nums sm:mt-1 sm:text-[15px]">{meta.join(" · ")}</p>
          {(song.isDuet || song.ownVoice || !ready) && (
            <div className="mt-2 flex flex-wrap gap-2 sm:mt-3">
              {song.isDuet && <Badge color={partColor.both}>{t("duet")}</Badge>}
              {song.ownVoice && <OwnVoiceBadge />}
              <StatusBadge song={song} />
            </div>
          )}
          {ready && wide && <SongPlayer song={song} onAudio={setAudio} className="mt-5 max-w-[560px]" />}
        </div>
      </header>
      {/* On a phone the player sits under the header, in a card of its own. */}
      {ready && !wide && song.audio?.full && (
        <div className="mt-3.5 rounded-[18px] bg-card px-3 py-2.5">
          <SongPlayer song={song} onAudio={setAudio} />
        </div>
      )}

      <div className="mt-7 space-y-10 sm:mt-14 sm:space-y-12">
        {catalog ? (
          song.catalog && (
            <LinkButton href={songHref(song)} size="lg" className="w-full sm:w-auto">
              <Mic className="size-5" aria-hidden /> {ready ? t("chooseVersion") : t("openSong")}
            </LinkButton>
          )
        ) : ready ? (
          <NextSteps
            song={song}
            versions={versions}
            version={version}
            onVersion={(v) => setPicked(v.id)}
            sing={singNow}
            hint={suggested !== 0 ? t("suitsVoice", { key: keyAfter(song, suggested) }) : undefined}
            dedicate={() => setDedicating(true)}
          />
        ) : (
          <div className="max-w-xl space-y-4">
            <EmptyCard
              role="status"
              art={song.status === "draft" ? <CreateArt /> : <MusicScene height={112} disc="sm" notes />}
              title={notReady(song)}
            />
            <LinkButton href={song.status === "draft" ? `/app/songs/${song.id}/edit` : `/app/songs/${song.id}/generating`} size="lg" className="w-full">
              {song.status === "draft" ? t("finishLyrics") : t("viewProgress")}
            </LinkButton>
          </div>
        )}

        {ready && !catalog && <OtherTunes song={song} onPlay={() => audio?.pause()} />}

        {ready && !catalog && <MadeFromSong song={song} />}

        {takesQ.error != null && <InlineError error={takesQ.error} onRetry={takesQ.reload} />}
        {songTakes.length > 0 && (
          <section className="max-w-[720px]">
            <SectionTitle title={t("yourTakes")} />
            <ListGroup>
              {songTakes.slice(0, 5).map((take) => (
                <TakeRow key={take.id} take={take} />
              ))}
            </ListGroup>
          </section>
        )}

        <section className="max-w-[720px] min-w-0">
          <SectionTitle
            title={t("lyrics")}
            action={
              !catalog && (
                <LinkButton href={`/app/songs/${song.id}/edit`} variant="ghost" className="-my-2.5 -mr-3 !px-3">
                  <Pencil className="size-4" aria-hidden /> {t("editLyrics")}
                </LinkButton>
              )
            }
          />
          {song.lines.length === 0 && <p className="text-muted">{t("noLyrics")}</p>}
          <PhotoBackdrop url={backgroundOf(song)} className="py-3 sm:px-2 sm:py-5">
            <SongLyrics song={song} choice={choice} audio={audio} onPhoto={!!backgroundOf(song)} />
          </PhotoBackdrop>
          {!catalog && (
            <div className="mt-4">
              <BackgroundPicker song={song} />
            </div>
          )}

          <div className="mt-12">
            {confirming ? (
              <Card className="space-y-4 p-5">
                <p>
                  {t.rich("deleteConfirm", { title: <span className="font-semibold">“{song.title}”</span> })}
                </p>
                {deleteError != null && <InlineError error={deleteError} />}
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" disabled={deleting} onClick={() => setConfirming(false)}>
                    {t("cancel")}
                  </Button>
                  <Button variant="danger" className="flex-1" disabled={deleting} onClick={() => void remove()}>
                    {deleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {t("delete")}
                  </Button>
                </div>
              </Card>
            ) : (
              <Button variant="ghost" className="-ml-3 !px-3 !text-danger" onClick={() => setConfirming(true)}>
                <Trash2 className="size-4" aria-hidden /> {t("deleteSong")}
              </Button>
            )}
          </div>
        </section>
      </div>

      {song.lines.length > 0 && <LyricPicture song={song} open={dedicating} onClose={() => setDedicating(false)} />}
    </div>
  );
}
