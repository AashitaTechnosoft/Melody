"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, Mic, Trash2 } from "lucide-react";
import type { Song, Take } from "@songmate/shared";
import { useHydrated } from "@/lib/store";
import { CHOICE_LABEL, scoreColor } from "@/lib/songs";
import { c, tint } from "@/lib/theme";
import { Badge, Card, Skeleton, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { SongArt } from "./SongArt";
import { relativeDate, rowSubtitle, songTarget, statusLabel } from "./songTarget";

/** One grey card of rows with thin dividers. */
export function ListGroup({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card className={cx("overflow-hidden", className)}>
      <ul className="divide-y divide-line">{children}</ul>
    </Card>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return <Skeleton className={rows > 3 ? "h-80 rounded-[24px]" : "h-60 rounded-[24px]"} />;
}

export function OwnVoiceBadge() {
  const t = useT("songParts");
  return (
    <Badge color={c.accent}>
      <Mic className="size-3" aria-hidden /> {t("inYourVoice")}
    </Badge>
  );
}

export function StatusBadge({ song }: { song: Song }) {
  const label = statusLabel(song);
  return label && <Badge color={song.status === "draft" ? undefined : c.warning}>{label}</Badge>;
}

const rowClass =
  "flex min-h-[72px] items-center gap-4 px-4 py-3 transition-colors duration-150 hover:bg-card-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** `onDelete` puts a delete button at the end of the row, where the arrow is otherwise. */
export function SongRow({ song, onDelete }: { song: Song; onDelete?: () => void }) {
  const t = useT("songDetail");
  return (
    <li className={cx(!!onDelete && "flex items-center pe-1.5")}>
      <Link href={songTarget(song)} className={cx(rowClass, !!onDelete && "min-w-0 flex-1 pe-2")}>
        <SongArt song={song} className="!size-14 !rounded-[14px]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold tracking-[-0.01em]">{song.title}</span>
          <span className="block truncate text-sm text-muted">{rowSubtitle(song)}</span>
          {(song.ownVoice || song.status !== "ready") && (
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              <StatusBadge song={song} />
              {song.ownVoice && <OwnVoiceBadge />}
            </span>
          )}
        </span>
        {!onDelete && <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />}
      </Link>
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          aria-label={`${t("deleteSong")}: ${song.title}`}
          className="grid size-11 shrink-0 place-items-center rounded-xl text-muted transition-colors duration-150 hover:bg-danger/[0.08] hover:text-danger focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Trash2 className="size-[18px]" aria-hidden />
        </button>
      )}
    </li>
  );
}

/** `title` is the song's name; leave it out on that song's own page. */
export function TakeRow({ take, title }: { take: Take; title?: string }) {
  const t = useT("songParts");
  const hydrated = useHydrated();
  const score = take.score?.overall;
  const tone = score == null ? c.muted : scoreColor(score);
  const when = hydrated ? relativeDate(take.createdAt) : "";
  return (
    <li>
      <Link href={`/app/takes/${take.id}`} className={rowClass}>
        <span className="grid size-12 shrink-0 place-items-center rounded-full font-semibold tabular-nums" style={{ color: tone, background: tint(tone, 12) }}>
          <span className="sr-only">{t("score")} </span>
          {score ?? "–"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title ?? CHOICE_LABEL[take.choice]}</span>
          <span className="block truncate text-sm text-muted">{[title && CHOICE_LABEL[take.choice], when].filter(Boolean).join(" · ")}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
      </Link>
    </li>
  );
}
