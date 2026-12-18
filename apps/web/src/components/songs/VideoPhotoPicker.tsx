"use client";

import { useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Sparkles, Undo2, X } from "lucide-react";
import { addByAge, byAge, PHOTO_LIMITS, takenYear, type PhotoRef, type Song } from "@songmate/shared";
import { api, errorMessage, mediaUrl } from "@/lib/api";
import { cacheSong } from "@/lib/data";
import { photoError, uploadPhoto } from "@/components/create/IdeaPhotos";
import { Button, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

/**
 * Takes photos off the song, one at a time, with an undo for the last one: it comes back to the same place
 * in the video (the photo itself is never deleted, only taken off the song).
 */
export function usePhotoRemover(song: Song, chosen: string[] | null, onChoose: (ids: string[] | null) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ id: string; order: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (id: string) => {
    const order = chosen ?? byAge(song.photos?.list ?? []).map((p) => p.id);
    setBusy(id);
    setError(null);
    try {
      const next = await api.removeSongPhoto(song.id, id);
      cacheSong(next);
      if (chosen) onChoose(chosen.filter((x) => x !== id));
      setRemoved({ id, order });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    if (!removed) return;
    setBusy(removed.id);
    setError(null);
    try {
      const next = await api.addSongPhotos(song.id, [removed.id]);
      cacheSong(next);
      const on = new Set((next.photos?.list ?? []).map((p) => p.id));
      onChoose(removed.order.filter((id) => on.has(id)));
      setRemoved(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return { remove, undo, busy, removed: removed?.id ?? null, error };
}

export type PhotoRemover = ReturnType<typeof usePhotoRemover>;

/** "Photo removed from the song. Undo", or why it couldn't be. */
function RemovedNote({ remover }: { remover: PhotoRemover }) {
  const t = useT("songParts");
  if (remover.error) {
    return (
      <p role="alert" className="mt-2 text-[13px] text-warning">
        {remover.error}
      </p>
    );
  }
  if (!remover.removed) return null;
  return (
    <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-muted">
      {t("photoRemoved")}
      <button type="button" disabled={!!remover.busy} onClick={() => void remover.undo()} className="inline-flex min-h-8 items-center gap-1 rounded-full px-2 font-semibold text-fg hover:bg-fg/[0.08] focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">
        {remover.busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Undo2 className="size-3.5" aria-hidden />} {t("undo")}
      </button>
    </p>
  );
}

/**
 * Which of the song's photos go in its video, oldest first (one makes a single-photo video); the strip in
 * the studio changes the order. More can be added from the device, or made from the lyrics by the AI; both
 * are kept with the song. Each can be taken off the song (`remover`).
 *
 * `chosen` null: all of the song's photos, oldest first (byAge).
 */
export function VideoPhotoPicker({
  song,
  chosen,
  onChoose,
  remover,
}: {
  song: Song;
  chosen: string[] | null;
  onChoose: (ids: string[] | null) => void;
  remover: PhotoRemover;
}) {
  const t = useT("songParts");
  const list = byAge(song.photos?.list ?? []);
  const picked = chosen ?? list.map((p) => p.id);
  /** `p` joins the photos in the video: in its place by age while they are oldest first, else after the person's own order. */
  const withPhoto = (ids: string[], p: PhotoRef, pool: PhotoRef[] = list) =>
    addByAge(
      ids.map((id) => pool.find((x) => x.id === id)).filter((x): x is PhotoRef => !!x),
      p,
    ).map((x) => x.id);
  const room = PHOTO_LIMITS.videoMax - list.length;
  const input = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(0);
  const [making, setMaking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sung = song.lines.some((l) => l.text.trim());

  /** New photos join the video too (when some were left out or moved, by withPhoto). */
  const keep = (next: Song, added: PhotoRef[]) => {
    cacheSong(next);
    if (chosen) onChoose(added.reduce((ids, p) => withPhoto(ids, p, [...list, ...added]), chosen));
  };

  const toggle = (p: PhotoRef) => onChoose(picked.includes(p.id) ? picked.filter((x) => x !== p.id) : withPhoto(picked, p));

  const add = async (files: File[]) => {
    setError(null);
    setNote(null);
    const take = files.slice(0, Math.max(0, room));
    if (files.length > take.length) setError(t("songPhotoLimit", { count: PHOTO_LIMITS.videoMax }));
    if (!take.length) return;
    setAdding(take.length);
    try {
      const photos = [];
      for (const file of take) {
        try {
          photos.push(await uploadPhoto(file));
        } catch (err) {
          setError(photoError(err));
        } finally {
          setAdding((n) => n - 1);
        }
      }
      if (photos.length) {
        const next = await api.addSongPhotos(
          song.id,
          photos.map((p) => p.id),
        );
        keep(next, photos);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAdding(0);
    }
  };

  const fromLyrics = async () => {
    setMaking(true);
    setError(null);
    setNote(null);
    try {
      const { song: next, added, painted } = await api.songPictures(song.id, Math.min(PHOTO_LIMITS.picturesMax, list.length ? room : 3));
      keep(next, added);
      setNote(t(painted ? "paintedNote" : "designedNote", { count: added.length }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setMaking(false);
    }
  };

  const picker = (
    <input
      ref={input}
      type="file"
      accept="image/*"
      multiple
      hidden
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        void add(files);
      }}
    />
  );

  if (!list.length && !adding) {
    // No photos yet: pictures from the lyrics, or the person's own.
    return (
      <div>
        {picker}
        <p className="text-[15px]">{t("noPhotosYet")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {sung && (
            <Button variant="secondary" className="flex-1" disabled={making} onClick={() => void fromLyrics()}>
              {making ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
              {making ? t("makingPictures") : t("makePictures")}
            </Button>
          )}
          <Button variant="secondary" className="flex-1" disabled={making} onClick={() => input.current?.click()}>
            <ImagePlus className="size-4" aria-hidden /> {t("addYourPhotos")}
          </Button>
        </div>
        {making && <p role="status" className="mt-3 text-[13px] text-muted">{t("makingWait")}</p>}
        <RemovedNote remover={remover} />
        {error && (
          <p role="alert" className="mt-3 text-[13px] text-warning">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      {picker}
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="video-photos" className="text-[13px] font-semibold text-muted">
          {t("photosInVideo")}
        </h3>
        <span className="text-[13px] text-muted">{picked.length === 1 ? t("onePhoto") : t("manyPhotos", { count: picked.length })}</span>
      </div>
      <ul aria-labelledby="video-photos" className="mt-2 flex flex-wrap gap-2">
        {list.map((p, i) => {
          const n = picked.indexOf(p.id);
          const on = n >= 0;
          return (
            <li key={p.id} className="relative">
              <button
                type="button"
                aria-pressed={on}
                aria-label={p.takenAt ? t(on ? "photoShownTaken" : "photoLeftOutTaken", { n: i + 1, taken: takenLabel(p), pos: n + 1 }) : t(on ? "photoShown" : "photoLeftOut", { n: i + 1, pos: n + 1 })}
                onClick={() => toggle(p)}
                className={cx(
                  "relative block size-16 overflow-hidden rounded-xl ring-offset-2 ring-offset-card transition duration-150",
                  on ? "ring-2 ring-accent" : "opacity-45 hover:opacity-80",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                <img src={mediaUrl(p.url)} alt="" className="size-full object-cover" />
                {p.takenAt && (
                  <span aria-hidden className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-1 pt-2 pb-0.5 text-center text-[10px] font-semibold text-white tabular-nums">
                    {takenLabel(p)}
                  </span>
                )}
                {on && (
                  <span aria-hidden className="absolute top-1 left-1 grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-accent-ink tabular-nums">
                    {n + 1}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={t("removeFromSong", { n: i + 1 })}
                title={t("removeFromSongTitle")}
                disabled={!!remover.busy}
                onClick={() => void remover.remove(p.id)}
                className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-fg text-bg shadow-card transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
              >
                {remover.busy === p.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <X className="size-3.5" strokeWidth={3} aria-hidden />}
              </button>
            </li>
          );
        })}
        {Array.from({ length: adding }, (_, i) => (
          <li key={`adding-${i}`} role="status" className="grid size-16 place-items-center rounded-xl bg-fg/[0.05]">
            <Loader2 className="size-5 animate-spin text-muted" aria-hidden />
            <span className="sr-only">{t("addingPhoto")}</span>
          </li>
        ))}
        {room > 0 && !adding && (
          <li>
            <button
              type="button"
              onClick={() => input.current?.click()}
              aria-label={t("addPhotos")}
              title={t("addPhotos")}
              className="grid size-16 place-items-center rounded-xl border border-dashed border-line-strong text-muted hover:border-fg/40 hover:text-fg"
            >
              <ImagePlus className="size-5" aria-hidden />
            </button>
          </li>
        )}
      </ul>
      <p className="mt-2 text-[13px] text-muted">{t("oldestFirst")}</p>
      <RemovedNote remover={remover} />
      {sung && room > 0 && (
        <Button variant="ghost" size="sm" className="-ml-3 mt-1" disabled={making} onClick={() => void fromLyrics()}>
          {making ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
          {making ? t("makingFromLyrics") : t("addFromLyrics")}
        </Button>
      )}
      {note && (
        <p role="status" className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
          <Check className="size-3.5 text-accent" aria-hidden /> {note}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[13px] text-warning">
          {error}
        </p>
      )}
    </div>
  );
}

/** The year a photo was taken; "about 1998" when the AI guessed it from the picture. */
const takenLabel = (p: PhotoRef) => (p.takenFrom === "camera" ? String(takenYear(p.takenAt!)) : tr("songParts", "takenAbout", { year: takenYear(p.takenAt!) }));

