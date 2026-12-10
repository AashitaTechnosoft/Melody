"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ImagePlus, Loader2, Pencil, X } from "lucide-react";
import { PHOTO_LIMITS, type Photo } from "@songmate/shared";
import { api, ApiError, isApiError } from "@/lib/api";
import { cx } from "@/components/ui";

/** The photos of an idea and the one behind the words, as the song and shayari forms keep them. */
export interface IdeaPhotoState {
  photos: Photo[];
  backgroundPhotoId: string | null;
}

/** Changes the photos from what they are now (uploads finish at any time, so never from a stale copy). */
export type UpdatePhotos = (fn: (now: IdeaPhotoState) => Partial<IdeaPhotoState>) => void;

/**
 * A photo as the server takes it: a JPEG at most PHOTO_LIMITS.uploadSide on its longer side, turned the
 * right way up. Throws when the browser can't open it (HEIC on most desktops, for one).
 */
export async function scalePhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, PHOTO_LIMITS.uploadSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
    if (!blob) throw new Error("no jpeg");
    return blob;
  } finally {
    bitmap.close();
  }
}

/** What went wrong with one photo, in plain words. */
function photoError(err: unknown): string {
  if (isApiError(err, "too_many_photos")) return "You have too many photos saved. Remove some from older ideas and try again.";
  if (isApiError(err, "sign_in_required")) return "Sign in to add photos.";
  if (err instanceof ApiError && err.status === 413) return "That photo is too big to send.";
  if (isApiError(err, "bad_image")) return "That file isn't a photo we can read. Try a JPEG or PNG.";
  if (err instanceof ApiError) return err.unreachable ? "Can't reach the server, so the photo wasn't added. Try again." : err.message;
  return "This photo couldn't be opened here. Try a JPEG or PNG.";
}

interface Uploading {
  key: string;
  /** A local copy to show while it goes up. */
  preview: string;
}

let nextKey = 0;

/**
 * Photos for an idea: a button to add them (beside Speak), thumbnails inside the idea box, and under it
 * what the AI saw in them, which photo sits behind the words, and a word about the video. Up to
 * PHOTO_LIMITS.perIdea; each is scaled down here and described by the server.
 */
export function useIdeaPhotos({ state, update, what }: { state: IdeaPhotoState; update: UpdatePhotos; what: "song" | "shayari" }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const { photos, backgroundPhotoId } = state;
  const room = PHOTO_LIMITS.perIdea - photos.length - uploading.length;

  // Local previews are let go when they are no longer shown.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
    };
  }, []);

  const add = async (files: File[]) => {
    setError(null);
    const take = files.slice(0, Math.max(0, room));
    if (files.length > take.length) setError(`Up to ${PHOTO_LIMITS.perIdea} photos for one idea.`);
    await Promise.all(
      take.map(async (file) => {
        const key = `up-${nextKey++}`;
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        setUploading((u) => [...u, { key, preview }]);
        try {
          const photo = await api.uploadPhoto(await scalePhoto(file));
          update((now) => {
            if (now.photos.length >= PHOTO_LIMITS.perIdea) return {};
            const list = [...now.photos, photo];
            // The first photo goes behind the words; the person can change that or take it away.
            return { photos: list, ...(now.photos.length === 0 && !now.backgroundPhotoId ? { backgroundPhotoId: photo.id } : {}) };
          });
        } catch (err) {
          setError(photoError(err));
        } finally {
          setUploading((u) => u.filter((x) => x.key !== key));
          URL.revokeObjectURL(preview);
          previews.current.delete(preview);
        }
      }),
    );
  };

  const remove = (id: string) => {
    update((now) => {
      const list = now.photos.filter((p) => p.id !== id);
      return { photos: list, backgroundPhotoId: now.backgroundPhotoId === id ? (list[0]?.id ?? null) : now.backgroundPhotoId };
    });
    // Best effort: an idea's photo nobody uses any more.
    void api.deletePhoto(id).catch(() => {});
  };

  const describe = (id: string, description: string) => update((now) => ({ photos: now.photos.map((p) => (p.id === id ? { ...p, description } : p)) }));

  const button =
    photos.length + uploading.length < PHOTO_LIMITS.perIdea ? (
      <>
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
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-fg/[0.06] px-4 text-[15px] font-semibold text-fg transition-colors duration-150 hover:bg-fg/[0.1] active:scale-[0.98]"
        >
          <ImagePlus className="size-[18px]" aria-hidden />
          Photos
        </button>
      </>
    ) : null;

  const strip =
    photos.length || uploading.length ? (
      <ul aria-label="Photos added" className="flex flex-wrap gap-2.5 px-5 pb-3 sm:px-6">
        {photos.map((p, i) => (
          <li key={p.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
            <img src={p.url} alt={p.description || `Photo ${i + 1}`} className="size-20 rounded-xl object-cover sm:size-[84px]" />
            <button
              type="button"
              onClick={() => remove(p.id)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-fg text-bg shadow-card ring-2 ring-card hover:bg-fg/85"
            >
              <X className="size-3.5" strokeWidth={2.5} />
            </button>
          </li>
        ))}
        {uploading.map((u) => (
          <li key={u.key} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local preview */}
            <img src={u.preview} alt="" className="size-20 rounded-xl object-cover opacity-45 sm:size-[84px]" />
            <span role="status" className="absolute inset-0 grid place-items-center">
              <Loader2 className="size-5 animate-spin text-fg" aria-hidden />
              <span className="sr-only">Adding a photo</span>
            </span>
          </li>
        ))}
      </ul>
    ) : null;

  // One sentence: a later one that starts with "A", "The" and so on goes on in lower case (names keep their capital).
  const seen = photos
    .map((p) => p.description.trim())
    .filter(Boolean)
    .map((d, i) => (i > 0 && /^(A|An|The|Two|Three|Some)\s/.test(d) ? d[0].toLowerCase() + d.slice(1) : d));
  const behind = what === "song" ? "Photo behind the lyrics" : "Photo behind the shayari";

  const notes =
    error || photos.length ? (
      <div className="mt-3 space-y-3">
        {error && (
          <p role="alert" className="px-1 text-[13px] text-warning">
            {error}
          </p>
        )}
        {photos.length > 0 && (
          <div className="rounded-[20px] border border-line bg-card/60 p-4">
            {editing ? (
              <ul className="space-y-2.5">
                {photos.map((p, i) => (
                  <DescriptionRow key={p.id} photo={p} n={i + 1} onSaved={(d) => describe(p.id, d)} />
                ))}
              </ul>
            ) : (
              <p className="text-[15px] leading-relaxed">
                {seen.length ? (
                  <>
                    <span className="font-semibold">Seen in your photo{photos.length === 1 ? "" : "s"}:</span> {seen.map((d) => d.replace(/[.!?]$/, "")).join(". ")}.{" "}
                    <span className="text-muted">Added to your idea.</span>
                  </>
                ) : (
                  <span className="text-muted">Nothing from your photo{photos.length === 1 ? "" : "s"} is added to your idea yet. Say what&apos;s in them, if you like.</span>
                )}
              </p>
            )}
            <button
              type="button"
              onClick={() => setEditing((e) => !e)}
              className="-ml-2 mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm font-semibold text-accent hover:bg-fg/[0.05]"
            >
              {editing ? <Check className="size-4" aria-hidden /> : <Pencil className="size-4" aria-hidden />}
              {editing ? "Done" : seen.length ? "Change what's added" : "Describe them"}
            </button>
            <div className="mt-3 border-t border-line pt-3">
              <p id={`${what}-behind`} className="mb-2 text-[13px] font-semibold text-muted">
                {behind}
              </p>
              <div role="radiogroup" aria-labelledby={`${what}-behind`} className="flex flex-wrap gap-2">
                <BehindChoice on={!backgroundPhotoId} label="None" onPick={() => update(() => ({ backgroundPhotoId: null }))}>
                  <span className="text-[13px] font-semibold">None</span>
                </BehindChoice>
                {photos.map((p, i) => (
                  <BehindChoice key={p.id} on={backgroundPhotoId === p.id} label={`Photo ${i + 1}`} onPick={() => update(() => ({ backgroundPhotoId: p.id }))}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                    <img src={p.url} alt="" className="size-full rounded-[10px] object-cover" />
                  </BehindChoice>
                ))}
              </div>
              {what === "song" && photos.length >= PHOTO_LIMITS.videoMin && (
                <p className="mt-3 text-[13px] text-muted">Once the song is ready, you can make a short video from these {photos.length} photos on its page.</p>
              )}
            </div>
          </div>
        )}
      </div>
    ) : null;

  return { button, strip, notes, busy: uploading.length > 0 };
}

function BehindChoice({ on, label, onPick, children }: { on: boolean; label: string; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      onClick={onPick}
      className={cx(
        // One fixed cell, so a tall photo fills the square instead of growing the row past it.
        "grid size-14 shrink-0 grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-xl p-0.5 transition-colors duration-150",
        on ? "bg-accent text-accent-ink" : "bg-fg/[0.06] text-muted hover:bg-fg/[0.1] hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

/** One photo's words, edited in place and saved when the box is left. */
function DescriptionRow({ photo, n, onSaved }: { photo: Photo; n: number; onSaved: (d: string) => void }) {
  const [value, setValue] = useState(photo.description);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const save = async (next: string) => {
    const clean = next.replace(/\s+/g, " ").trim().slice(0, PHOTO_LIMITS.descriptionMax);
    if (clean === photo.description) return;
    setState("saving");
    try {
      const saved = await api.updatePhoto(photo.id, clean);
      onSaved(saved.description);
      setValue(saved.description);
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <li className="flex items-start gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
      <img src={photo.url} alt="" className="mt-0.5 size-12 shrink-0 rounded-lg object-cover" />
      <div className="min-w-0 flex-1">
        <div className="relative">
          <input
            value={value}
            maxLength={PHOTO_LIMITS.descriptionMax}
            onChange={(e) => setValue(e.target.value)}
            onBlur={(e) => void save(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            aria-label={`What photo ${n} shows`}
            placeholder="What's in it, e.g. rain on a train window"
            enterKeyHint="done"
            className={cx("block h-12 w-full rounded-xl bg-bg pl-3 text-[15px] placeholder:text-faint", value ? "pr-11" : "pr-3")}
          />
          {value && (
            <button
              type="button"
              aria-label={`Leave photo ${n} out of the idea`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setValue("");
                void save("");
              }}
              className="absolute top-1/2 right-0.5 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-fg"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        <p className="mt-1 px-1 text-[12px] text-muted" role={state === "failed" ? "alert" : undefined}>
          {state === "saving" ? "Saving…" : state === "failed" ? "Not saved. Check your connection and try again." : value ? "Added to your idea." : "Left out of your idea."}
        </p>
      </div>
    </li>
  );
}
