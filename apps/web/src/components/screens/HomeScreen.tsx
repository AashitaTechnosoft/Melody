"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { AudioLines, ChevronDown, Flame, Text } from "lucide-react";
import type { Shayari, Song } from "@songmate/shared";
import { useAccount, useShayaris, useSongs } from "@/lib/data";
import { useHydrated } from "@/lib/store";
import { isCatalog, songSubtitle } from "@/lib/songs";
import { ErrorState } from "@/components/ApiState";
import { MySongs } from "@/components/home/MySongs";
import { MyVoiceCard } from "@/components/home/MyVoiceCard";
import { HomeCreate } from "@/components/screens/HomeCreate";
import { useGenerationProgress } from "@/components/songs/generation";
import { relativeDate, songTarget } from "@/components/songs/songTarget";
import { storyFontVars, storySans } from "@/components/story/fonts";
import { FounderThought } from "@/components/story/FounderStory";
import { StoryForWhom } from "@/components/story/StoryForWhom";
import { StoryHeroD } from "@/components/story/StoryHeroD";
import { Skeleton, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

const noop = () => () => {};
/** The greeting's key for the hour now. */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "lateNight" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function HomeScreen() {
  const t = useT("homeScreen");
  const account = useAccount();
  const songsQ = useSongs();
  const shayarisQ = useShayaris();
  const hello = t(useSyncExternalStore<"lateNight" | "morning" | "afternoon" | "evening" | "hello">(noop, greeting, () => "hello"));
  const streak = account.user?.streakDays ?? 0;

  // Songs being made, song drafts (catalog drafts are failed imports, not lyrics) and shayari drafts, newest first.
  const songs = (songsQ.data ?? []).filter((s) => s.status === "generating" || (s.status === "draft" && !isCatalog(s)));
  const shayaris = (shayarisQ.data ?? []).filter((s) => s.status === "draft");
  const wip = [
    ...songs.map((song) => ({ at: song.createdAt, row: song.status === "generating" ? <MakingRow key={song.id} song={song} /> : <DraftRow key={song.id} song={song} /> })),
    ...shayaris.map((s) => ({ at: s.updatedAt, row: <ShayariRow key={s.id} shayari={s} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  if (songsQ.error && account.error) {
    // Nothing loads: most likely the server is down. One clear message beats five.
    return <ErrorState error={songsQ.error} onRetry={() => Promise.all([songsQ.reload(), account.reload(), shayarisQ.reload()])} />;
  }

  return (
    <>
    <div className="animate-fade-up mx-auto max-w-4xl space-y-12 sm:space-y-16">
      <div>
        <div className="relative z-10 mb-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-sm text-muted">
          <span>
            {hello}, {account.loading ? <Skeleton className="inline-block h-4 w-24 align-middle" /> : <span className="font-semibold text-fg">{account.name}</span>}
          </span>
          {streak > 0 && (
            <span className="flex items-center gap-1.5">
              <Flame className="size-4 text-accent3" aria-hidden />
              <span>{t.rich("streak", { count: <span className="font-semibold text-fg tabular-nums">{streak}</span> })}</span>
            </span>
          )}
        </div>
        <HomeCreate />
      </div>

      {wip.length > 0 && (
        <section aria-labelledby="home-wip">
          <h2 id="home-wip" className="mb-3 text-lg font-bold tracking-[-0.02em] sm:text-xl">
            {t("inProgress")}
          </h2>
          <ul className="space-y-2">{wip.map((w) => w.row)}</ul>
          <p className="mt-3 hidden text-sm text-faint sm:block">{t("inProgressNote")}</p>
        </section>
      )}

      {/* Why Melody exists: his line and photo, and his whole thought for who wants it. */}
      <div>
        <StoryHeroD inApp />
        <details className="group mt-2">
          <summary className={`mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted hover:text-fg [&::-webkit-details-marker]:hidden ${focusRing}`}>
            {t("fullThought")}
            <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" aria-hidden />
          </summary>
          <FounderThought className="mt-2 rounded-[24px] bg-card p-6 sm:px-7" />
        </details>
      </div>

      <MyVoiceCard />

      <MySongs />
    </div>

      {/* How Melody works, under his thought: the story page's moving sections, wider than the column above. */}
      <div className={`${storyFontVars} mt-12 overflow-x-clip`} style={{ fontFamily: storySans }}>
        <div className="overflow-hidden rounded-[32px]">
          <StoryForWhom />
        </div>
      </div>
    </>
  );
}

/** One "In progress" row: a coloured tile, the title, one muted line, and on wider screens a label or action on the right. */
function WipRow({ href, tile, icon, title, line, extra, end }: { href: string; tile: string; icon: ReactNode; title: string; line: ReactNode; extra?: ReactNode; end: ReactNode }) {
  return (
    <li>
      <Link href={href} className={`flex items-center gap-3 rounded-2xl bg-card p-3 transition-colors duration-150 hover:bg-card-hover sm:gap-4 sm:rounded-[18px] sm:px-4 sm:py-3.5 ${focusRing}`}>
        <span className={`grid size-11 shrink-0 place-items-center rounded-[10px] sm:size-14 sm:rounded-xl ${tile}`} aria-hidden>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title}</span>
          <span className="block truncate text-[13px] text-muted sm:mt-0.5 sm:text-sm">{line}</span>
          {extra}
        </span>
        <span className="hidden shrink-0 sm:inline-flex">{end}</span>
      </Link>
    </li>
  );
}

const pill = "inline-flex min-h-11 items-center rounded-full px-4 text-[15px] font-semibold";

function MakingRow({ song }: { song: Song }) {
  const t = useT("homeScreen");
  const { label, progress } = useGenerationProgress(song);
  const pct = progress == null ? null : Math.round(progress * 100);
  return (
    <WipRow
      href={songTarget(song)}
      tile="bg-accent/15 text-accent"
      icon={<AudioLines className="size-5 sm:size-6" strokeWidth={2} />}
      title={song.title || t("untitled")}
      line={pct == null ? label : `${label} · ${pct}%`}
      extra={
        <span
          className="mt-1.5 block h-[3px] max-w-80 overflow-hidden rounded-full bg-line sm:mt-2 sm:h-1"
          role="progressbar"
          aria-label={song.title ? t("making", { title: song.title }) : t("makingYourSong")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
        >
          {pct == null ? (
            // Progress unknown (no job remembered on this device): a piece slides across instead.
            <span className="block h-full w-1/4 animate-bar-slide rounded-full bg-accent" />
          ) : (
            <span className="block h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(3, pct)}%` }} />
          )}
        </span>
      }
      end={<span className="rounded-full bg-accent/12 px-2.5 py-1.5 text-[13px] font-semibold text-accent">{t("song")}</span>}
    />
  );
}

function DraftRow({ song }: { song: Song }) {
  const t = useT("homeScreen");
  return (
    <WipRow
      href={songTarget(song)}
      tile="bg-accent2/15 text-accent2"
      icon={<Text className="size-5 sm:size-6" strokeWidth={2} />}
      title={song.title || t("untitled")}
      line={
        <>
          <span className="sm:hidden">{t("lyricsReadyTap")}</span>
          <span className="hidden sm:inline">{t("lyricsReadyWide", { sub: songSubtitle(song) })}</span>
        </>
      }
      end={<span className={cx(pill, "bg-fg text-bg")}>{t("makeSong")}</span>}
    />
  );
}

function ShayariRow({ shayari: s }: { shayari: Shayari }) {
  const t = useT("homeScreen");
  const hydrated = useHydrated();
  return (
    <WipRow
      href={`/app/shayari/${s.id}`}
      tile="bg-accent3/15 text-accent3"
      icon={<span className="translate-y-[0.22em] font-serif text-[32px] leading-none sm:text-[38px]">&ldquo;</span>}
      title={s.title || s.lines.find((l) => l.trim()) || t("untitledShayari")}
      line={hydrated ? t("shayariDraftEdited", { when: relativeDate(s.updatedAt) }) : t("shayariDraft")}
      end={<span className={cx(pill, "bg-fg/[0.08] text-fg")}>{t("open")}</span>}
    />
  );
}
