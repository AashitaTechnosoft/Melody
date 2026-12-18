"use client";

import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { Song } from "@songmate/shared";
import { api, mediaUrl } from "@/lib/api";
import { cacheSong } from "@/lib/data";
import { InlineError } from "@/components/ApiState";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** The photo behind a song's lyrics, as a URL the page can load; null when it has none. */
export function backgroundOf(song: Song): string | null {
  const id = song.photos?.background;
  const photo = id ? song.photos?.list.find((p) => p.id === id) : undefined;
  return photo ? mediaUrl(photo.url) : null;
}

/**
 * The lyrics on their photo: the photo stays in view while long lyrics scroll past it, dimmed so the
 * words stay readable. Always dark, whatever the theme. Without a photo the children are shown as they are.
 */
export function PhotoBackdrop({ url, className, children }: { url: string | null; className?: string; children: ReactNode }) {
  if (!url) return <>{children}</>;
  return (
    <div data-theme="dark" className={cx("relative isolate overflow-clip rounded-[24px] bg-bg text-fg", className)}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="sticky top-0 overflow-hidden" style={{ height: "min(100dvh, 100%)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
          <img src={url} alt="" className="size-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/60 to-black/75" />
        </div>
      </div>
      {children}
    </div>
  );
}

/** Behind the lyrics: one of the song's photos, or none. Saved at once. */
export function BackgroundPicker({ song }: { song: Song }) {
  const t = useT("songParts");
  const [saving, setSaving] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const list = song.photos?.list ?? [];
  if (!list.length) return null;
  const current = song.photos?.background ?? null;

  const pick = async (id: string | null) => {
    if (id === current || saving !== undefined) return;
    setSaving(id);
    setError(null);
    try {
      cacheSong(await api.setSongBackground(song.id, id));
    } catch (err) {
      setError(err);
    } finally {
      setSaving(undefined);
    }
  };

  const choice = (id: string | null, label: string, body: ReactNode) => {
    const on = (saving !== undefined ? saving : current) === id;
    return (
      <button
        key={id ?? "none"}
        type="button"
        role="radio"
        aria-checked={on}
        aria-label={label}
        disabled={saving !== undefined}
        onClick={() => void pick(id)}
        className={cx(
          "relative grid size-11 shrink-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-[10px] p-0.5 transition-colors duration-150 disabled:cursor-wait",
          on ? "bg-accent text-accent-ink" : "bg-fg/[0.06] text-muted hover:bg-fg/[0.1] hover:text-fg",
        )}
      >
        {body}
        {saving === id && <Loader2 className="absolute size-4 animate-spin text-white" aria-hidden />}
      </button>
    );
  };

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <span id="song-behind" className="mr-1 text-[13px] font-semibold text-muted">
          {t("photoBehind")}
        </span>
        <div role="radiogroup" aria-labelledby="song-behind" className="flex flex-wrap gap-1.5">
          {choice(null, t("noPhoto"), <span className="text-[11px] font-semibold">{t("none")}</span>)}
          {list.map((p, i) =>
            // eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is
            choice(p.id, t("photoN", { n: i + 1 }), <img src={mediaUrl(p.url)} alt="" className="size-full rounded-[8px] object-cover" />),
          )}
        </div>
      </div>
      {error != null && <InlineError className="mt-2" error={error} />}
    </div>
  );
}
