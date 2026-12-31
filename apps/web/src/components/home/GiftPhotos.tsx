"use client";

import { useRef } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { TOOL } from "@/components/create/IdeaPhotos";
import type { useGiftPhotos } from "@/components/dedication/useGiftPhotos";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

type Photos = ReturnType<typeof useGiftPhotos>;

/** "Photos" in the home box's bar, as on the Music tab. */
export function GiftPhotoButton({ photos }: { photos: Photos }) {
  const t = useT("createParts");
  const input = useRef<HTMLInputElement>(null);
  if (photos.full) return null;
  const some = photos.photos.length > 0;
  return (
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
          void photos.add(files);
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        aria-label={t("addPhotos")}
        title={t("addPhotos")}
        className={cx(TOOL, "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]", some && "max-sm:w-11 max-sm:justify-center max-sm:px-0")}
      >
        <ImagePlus className="size-[18px] shrink-0" aria-hidden />
        <span className={cx(some && "max-sm:sr-only")}>{t("photos")}</span>
      </button>
    </>
  );
}

/** Their thumbnails inside the box, under the text. */
export function GiftPhotoStrip({ photos }: { photos: Photos }) {
  const t = useT("createParts");
  if (!photos.photos.length && !photos.uploading.length && !photos.note) return null;
  return (
    <div className="px-5 pb-1 sm:px-6">
      <ul aria-label={t("photosAdded")} className="flex flex-wrap gap-2.5 pt-1">
        {photos.photos.map((p, i) => (
          <li key={p.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
            <img src={p.url} alt="" className="size-20 rounded-xl object-cover sm:size-[84px]" />
            <button
              type="button"
              onClick={() => photos.remove(p.id)}
              aria-label={t("removePhoto", { n: i + 1 })}
              className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-fg text-bg shadow-card ring-2 ring-card hover:bg-fg/85"
            >
              <X className="size-3.5" strokeWidth={2.5} />
            </button>
          </li>
        ))}
        {photos.uploading.map((u) => (
          <li key={u.key} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local preview */}
            <img src={u.preview} alt="" className="size-20 rounded-xl object-cover opacity-45 sm:size-[84px]" />
            <span role="status" className="absolute inset-0 grid place-items-center">
              <Loader2 className="size-5 animate-spin text-fg" aria-hidden />
              <span className="sr-only">{t("addingPhoto")}</span>
            </span>
          </li>
        ))}
      </ul>
      {photos.note && (
        <p role="alert" className="pt-2 text-[13px] text-warning">
          {photos.note}
        </p>
      )}
    </div>
  );
}
