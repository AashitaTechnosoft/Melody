"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, Mic, Repeat, Share2 } from "lucide-react";
import { formatMs, type LineScore, type SectionKind, type SingChoice, type Song, type Take } from "@songmate/shared";
import { isApiError } from "@/lib/api";
import { useSongQuery, useTake } from "@/lib/data";
import { ErrorState } from "@/components/ApiState";
import { recordings } from "@/lib/recordings";
import { MixPanel } from "@/components/sing/MixPanel";
import { formatDate, scoreColor, singHref, songHref, songSubtitle } from "@/lib/songs";
import { Button, Card, EmptyState, LinkButton, PageSkeleton, PartDot, PartTag, ScoreRing, SectionTitle, StatBar } from "@/components/ui";
import { practiseQuery, shiftInRange } from "@/components/sing/key";
import { verdictColor } from "@/lib/theme";
import { useT, type T } from "@/lib/i18n";

const CHOICE_KEY = { male: "malePart", female: "femalePart", both: "bothParts", solo: "soloPart" } as const satisfies Record<SingChoice, string>;
const SECTION_KEY = { intro: "intro", verse: "verse", prechorus: "prechorus", chorus: "chorus", bridge: "bridge", outro: "outro" } as const satisfies Record<SectionKind, string>;

const noop = () => () => {};

export function TakeReviewScreen({ id }: { id: string }) {
  const t = useT("takeReview");
  const takeQ = useTake(id);
  const take = takeQ.data;
  if (take) return <WithTakeSong take={take} />;
  if (isApiError(takeQ.error, "not_found")) return <TakeNotFound />;
  if (takeQ.error) return <ErrorState error={takeQ.error} onRetry={takeQ.reload} title={t("loadFailed")} />;
  return <PageSkeleton />;
}

function WithTakeSong({ take }: { take: Take }) {
  const t = useT("takeReview");
  const songQ = useSongQuery(take.songId);
  if (songQ.data) return <Review take={take} song={songQ.data} />;
  if (isApiError(songQ.error, "not_found")) return <TakeNotFound />;
  if (songQ.error) return <ErrorState error={songQ.error} onRetry={songQ.reload} title={t("songLoadFailed")} />;
  return <PageSkeleton />;
}

function TakeNotFound() {
  const t = useT("takeReview");
  return (
    <EmptyState
      icon={<Mic className="size-6" />}
      title={t("notFound")}
      body={t("notFoundBody")}
      action={<LinkButton href="/app/search">{t("goToSing")}</LinkButton>}
    />
  );
}

function headline(t: T<"takeReview">, score: number): string {
  if (score >= 85) return t("stageReady");
  if (score >= 70) return t("niceTake");
  if (score >= 50) return t("gettingThere");
  return t("warmUpDone");
}

/** The score ring fills and counts up from 0 when the page opens. Screen readers get the final score only. */
function FillingScore({ score, size }: { score: number; size: number }) {
  const tt = useT("takeReview");
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1400);
      setShown(Math.round(score * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [score]);
  return (
    <div className="motion-always" role="img" aria-label={tt("overall", { score })}>
      <div aria-hidden>
        <ScoreRing score={shown} size={size} />
      </div>
    </div>
  );
}

function centsInfo(t: T<"takeReview">, ls: LineScore): string {
  if (ls.verdict === "missed") return t("notHeard");
  const off = Math.round(ls.avgCentsOff);
  return Math.abs(off) <= 15 ? t("rightOnPitch") : t(off > 0 ? "sharpAvg" : "flatAvg", { cents: Math.abs(off) });
}

function Review({ take, song }: { take: Take; song: Song }) {
  const t = useT("takeReview");
  const tl = useT("practiceLib");
  const score = take.score;
  const lineById = new Map(song.lines.map((l) => [l.id, l]));
  // Same part, same key as this take (the API stores the key with it).
  const again = singHref(song, take.choice, shiftInRange((take as Take & { transpose?: number }).transpose));
  // A line without notes can't be sung right or wrong, so it isn't shown as missed.
  const lines = (score?.lines ?? []).filter((ls) => lineById.get(ls.lineId)?.notes.length !== 0);
  const scored = !!score && lines.length > 0;
  const tricky = (score?.trickySpots ?? []).flatMap((lid) => {
    const line = lineById.get(lid);
    return line?.notes.length ? [{ line, ls: lines.find((x) => x.lineId === lid) }] : [];
  });
  // A take sung with the original video, before the karaoke was ready, has nothing to be scored against.
  const [title, sub] = scored ? [headline(t, score.overall), null] : [t("noScore"), score ? t("noLines") : t(song.status === "ready" ? "notScored" : "notReady")];

  return (
    <div className="animate-fade-up">
      <div className="mb-4 flex items-center gap-1">
        <Link href={songHref(song)} className="-ml-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg" aria-label={t("backToSong")}>
          <ChevronLeft className="size-6" />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold tracking-[-0.01em]">{song.title}</p>
          <p className="truncate text-sm text-muted">{songSubtitle(song)}</p>
        </div>
        <span className="shrink-0 text-sm text-faint">{formatDate(take.createdAt)}</span>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-3">
          <Card className="px-5 py-8 text-center">
            {scored && (
              <div className="mb-5 grid place-items-center">
                <FillingScore score={score.overall} size={188} />
              </div>
            )}
            <h1 className="text-[2rem] leading-[1.1] font-bold tracking-[-0.04em]">{title}</h1>
            {sub && <p className="mt-1.5 text-[15px] text-muted">{sub}</p>}
            <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted tabular-nums">
              <PartDot part={take.choice === "solo" ? "both" : take.choice} className="size-1.5" />
              {t(CHOICE_KEY[take.choice])} · {formatMs(take.durationMs)}
            </p>
            {scored && (
              <div className="mt-5 space-y-3.5 border-t border-line pt-5 text-left">
                <StatBar label={t("pitch")} value={score.pitch} />
                <StatBar label={t("timing")} value={score.timing} />
                <StatBar label={t("stability")} value={score.stability} />
              </div>
            )}
          </Card>
          <Recording take={take} title={song.title} />
          <LinkButton href={again} size="lg" className="w-full">
            <Mic className="size-5" /> {t("singAgain")}
          </LinkButton>
        </div>

        {score && (
          <div className="space-y-8">
            {tricky.length > 0 && (
              <section>
                <SectionTitle title={t("trickySpots")} />
                <Rows>
                  {tricky.map(({ line, ls }) => (
                    <li key={line.id} className="px-4 py-4">
                      <div className="flex items-center gap-2 text-sm text-muted">
                        {song.isDuet && <PartTag part={line.part} />}
                        {tl(SECTION_KEY[line.section])}
                        {ls && (
                          <span className="ml-auto font-semibold tabular-nums" style={{ color: scoreColor(ls.accuracy) }}>
                            {ls.accuracy}%
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-[15px] font-medium">{line.text}</p>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
                        <span className="text-sm text-muted tabular-nums">{ls && centsInfo(t, ls)}</span>
                        <Link href={again + practiseQuery(line.id)} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
                          <Repeat className="size-4" /> {t("practiceLine")}
                        </Link>
                      </div>
                    </li>
                  ))}
                </Rows>
              </section>
            )}

            {scored && score.tips.length > 0 && (
              <section>
                <SectionTitle title={t("coachTips")} />
                <Card className="p-4">
                  <ul className="space-y-2.5 text-[15px] leading-relaxed text-muted">
                    {score.tips.map((tip) => (
                      <li key={tip} className="flex gap-2.5">
                        <span className="mt-2.5 size-1 shrink-0 rounded-full bg-faint" />
                        {tip}
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            )}

            {scored && (
              <section>
                <SectionTitle title={t("lineByLine")} />
                <Rows>
                  {lines.map((ls) => (
                    <li key={ls.lineId}>
                      <Link href={again + practiseQuery(ls.lineId)} className="flex min-h-11 items-center gap-3 px-4 py-3 -outline-offset-2! transition-colors duration-150 hover:bg-card-hover">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px]">{lineById.get(ls.lineId)?.text ?? t("line")}</span>
                          <span className="block truncate text-sm text-muted tabular-nums">
                            {t("lineTiming", { info: centsInfo(t, ls), timing: ls.timing })}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block font-semibold tabular-nums" style={{ color: scoreColor(ls.accuracy) }}>
                            {ls.accuracy}%
                          </span>
                          <span className="block text-xs font-medium" style={{ color: verdictColor[ls.verdict] }}>
                            {t(ls.verdict)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </Rows>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** One grey card, thin dividers. */
function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-line overflow-hidden rounded-[24px] bg-card">{children}</ul>;
}

/** The phone's share sheet with the recording itself; where there is none, the file is downloaded. Nothing is made public. */
async function shareRecording(url: string, title: string) {
  const blob = await fetch(url).then((r) => {
    if (!r.ok) throw new Error(`Audio ${r.status}`);
    return r.blob();
  });
  const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
  const file = new File([blob], `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "take"}.${ext}`, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
    } catch (err) {
      if ((err as Error).name !== "AbortError") throw err;
    }
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function Recording({ take, title }: { take: Take; title: string }) {
  const t = useT("takeReview");
  const parts = useSyncExternalStore(recordings.subscribe, () => recordings.parts(take.id), () => undefined);
  const [shareFailed, setShareFailed] = useState(false);
  // The recording blob only lives in this tab's memory; read it on the client only.
  const audioUrl = useSyncExternalStore(
    recordings.subscribe,
    () => recordings.get(take.id) ?? take.audioUrl ?? null,
    () => null,
  );
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const uploadFailed = useSyncExternalStore(recordings.subscribe, () => recordings.uploadState(take.id) === "failed", () => false);
  const [broken, setBroken] = useState<string | null>(null);
  // Next keeps the page alive (hidden) after leaving it: stop the sound.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useLayoutEffect(() => () => audioRef.current?.pause(), []);
  // Browser recordings often don't say how long they are, so the player shows no length until it has reached the end.
  const [known, setKnown] = useState<{ url: string; ms: number } | null>(null);
  const measuring = useRef(false);
  const onLoaded = (el: HTMLAudioElement) => {
    // Jumping past the end makes the browser work it out. Only for a recording in this tab: any other would have to be downloaded whole.
    if (el.duration !== Infinity || !audioUrl?.startsWith("blob:") || !el.paused) return;
    measuring.current = true;
    el.currentTime = 1e7;
  };
  const onDuration = (el: HTMLAudioElement) => {
    if (!audioUrl || !Number.isFinite(el.duration) || el.duration <= 0) return;
    setKnown({ url: audioUrl, ms: el.duration * 1000 });
    if (!measuring.current) return;
    measuring.current = false;
    el.currentTime = 0;
  };
  const length = known && known.url === audioUrl ? known.ms : take.durationMs;
  const playable = audioUrl && broken !== audioUrl;
  return (
    <>
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-bold tracking-[-0.01em]">{t("playTake")}</h2>
        {playable && length > 0 && (
          <span className="text-sm text-muted tabular-nums">
            <span className="sr-only">{t("length")} </span>
            {formatMs(length)}
          </span>
        )}
      </div>
      {playable ? (
        <>
          <audio
            ref={audioRef}
            controls
            preload="metadata"
            src={audioUrl}
            onLoadedMetadata={(e) => {
              onDuration(e.currentTarget);
              onLoaded(e.currentTarget);
            }}
            onDurationChange={(e) => onDuration(e.currentTarget)}
            onError={() => setBroken(audioUrl)}
            className="mt-3 w-full"
          />
          {uploadFailed && <p className="mt-2 text-sm text-muted">{t("notUploaded")}</p>}
          <Button
            variant="secondary"
            className="mt-3 w-full"
            onClick={() => {
              setShareFailed(false);
              shareRecording(audioUrl, title).catch(() => setShareFailed(true));
            }}
          >
            <Share2 className="size-4" /> {t("shareTake")}
          </Button>
          {shareFailed && <p className="mt-2 text-sm text-danger">{t("shareFailed")}</p>}
        </>
      ) : (
        <p className="mt-1 text-sm text-muted">
          {!mounted ? " " : audioUrl ? t("cantPlay") : t("noRecording")}
        </p>
      )}
    </Card>
    {parts && <MixPanel takeId={take.id} parts={parts} />}
    </>
  );
}
