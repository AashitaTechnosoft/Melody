"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Sparkles, Undo2, X } from "lucide-react";
import { isHindi, PHOTO_LIMITS, type Photo, type WriteFromPhotosInput } from "@songmate/shared";

type WriteLanguage = NonNullable<WriteFromPhotosInput["language"]>;
/** The languages Write from photos always offers; the form's own language joins them when it is another. */
const WRITE_IN: WriteLanguage[] = ["english", "hindi", "hinglish"];
const WRITE_IN_LABEL: Partial<Record<WriteLanguage, string>> = { english: "English", hindi: "हिंदी", hinglish: "Hinglish", urdu: "اردو" };

/** The language Write starts on: the box's own (Hindi letters, or Hindi in English letters), else the form's. */
function startingLanguage(text: string, form: WriteLanguage | undefined): WriteLanguage {
  if (text.trim()) {
    if (/\p{Script=Devanagari}/u.test(text)) return "hindi";
    if (/\p{Script=Arabic}/u.test(text)) return "urdu";
    return isHindi(text) ? "hinglish" : "english";
  }
  return form === "roman" ? "hinglish" : (form ?? "english");
}
import { api, ApiError, errorMessage, isApiError } from "@/lib/api";
import { cx } from "@/components/ui";

/** The photos of an idea and the one behind the words, as the song and shayari forms keep them. */
/** What the AI last wrote into the box, for this tab (it outlives a reload, as the saved form does). */
const WRITTEN_KEY = "songmate:photo-written";
const lastWritten = () => {
  try {
    return sessionStorage.getItem(WRITTEN_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
};
const rememberWritten = (text: string) => {
  try {
    sessionStorage.setItem(WRITTEN_KEY, text);
  } catch {}
};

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
export function photoError(err: unknown): string {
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
 * Photos for an idea, all inside the idea box: a button to add them and one to have the AI write the idea
 * from them (beside Speak), and their thumbnails under the text. Tapping a thumbnail puts it behind the
 * lyrics (or shayari), or takes it away. Up to PHOTO_LIMITS.perIdea; each is scaled down here first.
 *
 * `text` is what the box holds now and `setText` changes it from what it is when the answer comes.
 */
export function useIdeaPhotos({
  state,
  update,
  what,
  text,
  setText,
  max,
  language,
}: {
  state: IdeaPhotoState;
  update: UpdatePhotos;
  what: "song" | "shayari";
  text: string;
  setText: (fn: (now: string) => string) => void;
  /** Most characters the box takes. */
  max: number;
  /** The language picked on the form: Write starts on it when the box is empty. */
  language?: WriteFromPhotosInput["language"];
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  /** The box before and after the AI wrote in it, while it still holds what was written: for Undo. */
  const [written, setWritten] = useState<{ before: string; after: string } | null>(null);
  const writeCtrl = useRef<AbortController | null>(null);
  /** The language the person tapped for Write; until then it follows the box and the form. */
  const [picked, setPicked] = useState<WriteLanguage | null>(null);
  const writeIn = picked ?? startingLanguage(text, language);
  const languages = WRITE_IN.includes(writeIn) ? WRITE_IN : [...WRITE_IN, writeIn];
  const { photos, backgroundPhotoId } = state;
  const room = PHOTO_LIMITS.perIdea - photos.length - uploading.length;

  // Local previews are let go when they are no longer shown; a write still on its way is dropped.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
      writeCtrl.current?.abort();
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

  /**
   * The AI reads the photos and writes the idea: into an empty box, or after what the person wrote. What the
   * AI wrote last, still unedited, is written over: pressing Write again gives a new idea, not one more. `rewrite`: the
   * person switched language, so all of the box is written again in it, in one go.
   */
  const write = async ({ language: lang = writeIn, rewrite = false }: { language?: WriteLanguage; rewrite?: boolean } = {}) => {
    if (!photos.length || writing) return;
    writeCtrl.current?.abort();
    const ctrl = new AbortController();
    writeCtrl.current = ctrl;
    setWriting(true);
    setError(null);
    const ours = !rewrite && text.trim() !== "" && text.trim() === lastWritten();
    const typed = ours ? "" : text.trim();
    try {
      const { text: idea } = await api.writeFromPhotos({ photoIds: photos.map((p) => p.id), for: what, ...(typed ? { text: typed } : {}), language: lang, ...(rewrite && typed ? { rewrite: true } : {}) }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!idea.trim()) {
        setError(`Couldn't find anything in ${photos.length === 1 ? "this photo" : "these photos"} to write about. Say what ${photos.length === 1 ? "it shows" : "they show"} in your own words.`);
        return;
      }
      setText((now) => {
        const base = ours && now.trim() === lastWritten() ? "" : now.trimEnd();
        const after = (base && !rewrite ? `${base}\n${idea.trim()}` : idea.trim()).slice(0, max);
        setWritten({ before: now, after });
        rememberWritten(after);
        return after;
      });
    } catch (err) {
      if (!ctrl.signal.aborted) setError(isApiError(err, "sign_in_required") ? "Sign in to use photos." : errorMessage(err));
    } finally {
      if (writeCtrl.current === ctrl) {
        writeCtrl.current = null;
        setWriting(false);
      }
    }
  };

  const undo = () => {
    if (!written) return;
    const { before, after } = written;
    setText((now) => (now === after ? before : now));
    setWritten(null);
  };
  // Undo is offered only while the box still holds what the AI wrote.
  const canUndo = !!written && written.after === text;

  const many = photos.length > 1;
  const button = (
    <>
      {photos.length + uploading.length < PHOTO_LIMITS.perIdea && (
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
            aria-label="Add photos"
            title="Add photos"
            className={cx(TOOL, "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]", photos.length > 0 && "max-sm:w-11 max-sm:justify-center max-sm:px-0")}
          >
            <ImagePlus className="size-[18px] shrink-0" aria-hidden />
            <span className={cx(photos.length > 0 && "max-sm:sr-only")}>Photos</span>
          </button>
        </>
      )}
      {photos.length > 0 && (
        <button
          type="button"
          onClick={() => void write()}
          disabled={writing || uploading.length > 0}
          aria-busy={writing}
          title={`The AI looks at your photo${many ? "s" : ""} and writes the idea for your ${what}`}
          className={cx(TOOL, "bg-accent/12 text-accent hover:bg-accent/20 disabled:opacity-60")}
        >
          {writing ? <Loader2 className="size-[18px] shrink-0 animate-spin" aria-hidden /> : <Sparkles className="size-[18px] shrink-0" aria-hidden />}
          {writing ? `Reading your photo${many ? "s" : ""}…` : `Write from photo${many ? "s" : ""}`}
        </button>
      )}
    </>
  );

  const behind = what === "song" ? "lyrics" : "shayari";
  const strip =
    photos.length || uploading.length || error || canUndo ? (
      <div className="px-5 pb-1 sm:px-6">
        {(photos.length > 0 || uploading.length > 0) && (
          <ul aria-label="Photos added" className="flex flex-wrap gap-2.5 pt-1">
            {photos.map((p, i) => {
              const on = backgroundPhotoId === p.id;
              return (
                <li key={p.id} className="relative">
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Photo ${i + 1}: ${on ? `behind the ${behind}. Tap to take it away` : `tap to put it behind the ${behind}`}`}
                    title={on ? `Behind the ${behind}` : `Put behind the ${behind}`}
                    onClick={() => update((now) => ({ backgroundPhotoId: now.backgroundPhotoId === p.id ? null : p.id }))}
                    className={cx(
                      "relative block size-20 overflow-hidden rounded-xl ring-offset-2 ring-offset-card transition-shadow duration-150 sm:size-[84px]",
                      on ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-fg/20",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                    <img src={p.url} alt="" className="size-full object-cover" />
                    {on && (
                      <span aria-hidden className="absolute inset-x-1 bottom-1 truncate rounded-md bg-black/65 px-1 py-0.5 text-center text-[10px] font-semibold text-white">
                        Behind {behind}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(p.id)}
                    aria-label={`Remove photo ${i + 1}`}
                    className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-fg text-bg shadow-card ring-2 ring-card hover:bg-fg/85"
                  >
                    <X className="size-3.5" strokeWidth={2.5} />
                  </button>
                </li>
              );
            })}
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
        )}
        {photos.length > 0 && (
          <div role="radiogroup" aria-label="Write in" className="flex flex-wrap items-center gap-1.5 pt-2.5 text-[13px]">
            <span className="mr-0.5 text-muted">Write in</span>
            {languages.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={writeIn === l}
                onClick={() => {
                  setPicked(l);
                  // Words already in the box change language with it.
                  if (l !== writeIn && text.trim()) void write({ language: l, rewrite: true });
                }}
                disabled={writing}
                className={cx(
                  "min-h-8 rounded-full px-3 font-semibold transition-colors duration-150",
                  writeIn === l ? "bg-fg text-bg" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]",
                )}
              >
                {WRITE_IN_LABEL[l] ?? l[0].toUpperCase() + l.slice(1)}
              </button>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="pt-2 text-[13px] text-warning">
            {error}
          </p>
        )}
        {canUndo && (
          <p role="status" className="flex items-center gap-2 pt-2 text-[13px] text-muted">
            Written from your photo{many ? "s" : ""}.
            <button type="button" onClick={undo} className="-my-2 inline-flex min-h-11 items-center gap-1 rounded-full px-2 font-semibold text-fg hover:bg-fg/[0.05]">
              <Undo2 className="size-3.5" aria-hidden /> Undo
            </button>
          </p>
        )}
      </div>
    ) : null;

  return { button, strip, busy: uploading.length > 0 || writing };
}

/** A pill in the idea box's bar, as tall as the mic. */
const TOOL = "inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold transition-colors duration-150 active:scale-[0.98]";
