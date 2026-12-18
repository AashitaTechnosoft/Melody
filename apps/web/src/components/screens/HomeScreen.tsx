"use client";

import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { ArrowRight, AudioLines, ChevronRight, Flame, Mic, PlusCircle, Text } from "lucide-react";
import type { Shayari, Song } from "@songmate/shared";
import { useAccount, useShayaris, useSongs } from "@/lib/data";
import { useHydrated } from "@/lib/store";
import { isCatalog, songSubtitle } from "@/lib/songs";
import { ErrorState } from "@/components/ApiState";
import { useSearchOff } from "@/components/catalog/session";
import { useGenerationProgress } from "@/components/songs/generation";
import { relativeDate, songTarget } from "@/components/songs/songTarget";
import { CreateArt, PitchLaneArt } from "@/components/site/art";
import { FounderNote } from "@/components/story/FounderStory";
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
  const searchOff = useSearchOff();
  const songsQ = useSongs();
  const shayarisQ = useShayaris();
  const hello = t(useSyncExternalStore<"lateNight" | "morning" | "afternoon" | "evening" | "hello">(noop, greeting, () => "hello"));
  const streak = account.user?.streakDays ?? 0;

  // The two ways in: the landing-page animation on wider screens, an icon tile on phones.
  const ways = [
    {
      href: "/app/search",
      title: t("singTitle"),
      sub: searchOff ? t("singSubOwn") : t("singSubAny"),
      art: <PitchLaneArt />,
      icon: <Mic className="size-[26px] text-accent" aria-hidden />,
      tile: "bg-accent/15",
    },
    {
      // "Create" rather than "Create a song": the create page makes a song or a shayari.
      href: "/app/create",
      title: t("createTitle"),
      sub: t("createSub"),
      art: <CreateArt />,
      icon: <PlusCircle className="size-[26px] text-accent2" aria-hidden />,
      tile: "bg-accent2/15",
    },
  ];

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
    <div className="animate-fade-up mx-auto max-w-4xl space-y-8 sm:space-y-10">
      <header className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-muted">{hello},</p>
          <h1 className="truncate text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em]">
            {account.loading ? <Skeleton className="inline-block h-9 w-40 align-middle" /> : account.name}
          </h1>
        </div>
        {streak > 0 && (
          <p className="flex shrink-0 items-center gap-1.5 pb-1 text-sm text-muted">
            <Flame className="size-4 text-accent3" aria-hidden />
            <span>
              {t.rich("streak", { count: <span className="font-semibold text-fg tabular-nums">{streak}</span> })}
            </span>
          </p>
        )}
      </header>

      <div className="motion-always grid gap-3 sm:grid-cols-2 sm:gap-4">
        {ways.map(({ href, title, sub, art, icon, tile }) => (
          <Link
            key={href}
            href={href}
            className={`group flex items-center gap-4 overflow-hidden rounded-[22px] bg-card p-5 transition-colors duration-150 hover:bg-card-hover sm:flex-col sm:items-stretch sm:gap-0 sm:rounded-[24px] sm:p-6 ${focusRing}`}
          >
            <span className={`grid size-14 shrink-0 place-items-center rounded-2xl sm:hidden ${tile}`} aria-hidden>
              {icon}
            </span>
            <span className="hidden min-h-32 items-center sm:flex" aria-hidden>
              <span className="w-full">{art}</span>
            </span>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:mt-4">
              <span className="min-w-0">
                <span className="block text-[21px] leading-tight font-bold tracking-[-0.02em] sm:text-2xl">{title}</span>
                <span className="mt-0.5 block text-sm text-muted sm:mt-1 sm:text-[15px]">{sub}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-faint sm:hidden" aria-hidden />
              <span
                className="hidden size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-transform duration-150 group-hover:translate-x-0.5 sm:grid"
                aria-hidden
              >
                <ArrowRight className="size-5" strokeWidth={2.25} />
              </span>
            </span>
          </Link>
        ))}
      </div>

      <FounderNote />

      {wip.length > 0 && (
        <section aria-labelledby="home-wip">
          <h2 id="home-wip" className="mb-3 text-lg font-bold tracking-[-0.02em] sm:text-xl">
            {t("inProgress")}
          </h2>
          <ul className="space-y-2">{wip.map((w) => w.row)}</ul>
          <p className="mt-3 hidden text-sm text-faint sm:block">{t("inProgressNote")}</p>
        </section>
      )}
    </div>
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
