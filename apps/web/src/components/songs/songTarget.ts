import { isCatalog, songHref, songSubtitle } from "@/lib/songs";
import { currentLang, tr } from "@/lib/words";
import type { Song } from "@songmate/shared";

/** Where a song in a list opens: a found song to its versions, a draft to its lyrics, a song in the making to its progress. */
export function songTarget(song: Song): string {
  if (isCatalog(song)) return songHref(song);
  if (song.status === "draft") return `/app/songs/${song.id}/edit`;
  if (song.status === "generating") return `/app/songs/${song.id}/generating`;
  return songHref(song);
}

/** "Draft" or "Making…" for a song that can't be sung yet. */
export function statusLabel(song: Song): string | null {
  return song.status === "ready" ? null : tr("songParts", song.status === "draft" ? "draft" : "making");
}

/** The muted line under a title in a list: "Filmi ghazal · Duet". */
export function rowSubtitle(song: Song): string {
  return [songSubtitle(song), song.isDuet && tr("songParts", "duet")].filter(Boolean).join(" · ");
}

/** "just now", "5 min ago", "yesterday", "3 days ago", then "4 Nov". Browser only: it depends on the time now. */
export function relativeDate(iso: string): string {
  const d = new Date(iso);
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (Number.isNaN(min)) return "";
  if (min < 1) return tr("songParts", "justNow");
  if (min < 60) return tr("songParts", "minAgo", { count: min });
  const hours = Math.floor(min / 60);
  if (hours < 24) return tr("songParts", "hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days === 1) return tr("songParts", "yesterday");
  if (days < 7) return tr("songParts", "daysAgo", { count: days });
  // Day before month, as in "4 Nov", in the language on screen.
  return d.toLocaleDateString(currentLang() === "en" ? "en-GB" : currentLang(), { day: "numeric", month: "short" });
}
