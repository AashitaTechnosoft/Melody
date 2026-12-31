"use client";

import { useEffect, useRef, useState } from "react";
import { DEDICATION_INPUT_LIMITS, PHOTO_LIMITS, type Photo } from "@songmate/shared";
import { api } from "@/lib/api";
import { photoError, uploadPhoto } from "@/components/create/IdeaPhotos";

/** The most photos a video takes (the form allows no more than that). */
export const MAX_GIFT_PHOTOS = Math.min(PHOTO_LIMITS.videoMax, DEDICATION_INPUT_LIMITS.photos);

let nextKey = 0;

/** A dedication's photos as they are added and taken away: on its form and on home. */
export function useGiftPhotos() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  /** Still going up, each with a local copy to show. */
  const [uploading, setUploading] = useState<{ key: string; preview: string }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
    };
  }, []);

  const add = async (files: File[]) => {
    setNote(null);
    const take = files.slice(0, Math.max(0, MAX_GIFT_PHOTOS - photos.length - uploading.length));
    await Promise.all(
      take.map(async (file) => {
        const key = `up-${nextKey++}`;
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        setUploading((u) => [...u, { key, preview }]);
        try {
          const photo = await uploadPhoto(file);
          setPhotos((now) => (now.length >= MAX_GIFT_PHOTOS ? now : [...now, photo]));
        } catch (err) {
          setNote(photoError(err));
        } finally {
          setUploading((u) => u.filter((x) => x.key !== key));
          URL.revokeObjectURL(preview);
          previews.current.delete(preview);
        }
      }),
    );
  };

  const remove = (id: string) => {
    setPhotos((now) => now.filter((p) => p.id !== id));
    // Best effort: a photo nobody uses any more.
    void api.deletePhoto(id).catch(() => {});
  };

  /** Lets them go without deleting them: a dedication holds them now. */
  const clear = () => {
    setPhotos([]);
    setNote(null);
  };

  return { photos, uploading, note, add, remove, clear, full: photos.length + uploading.length >= MAX_GIFT_PHOTOS };
}
