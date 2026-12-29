"use client";

import type { Take } from "@songmate/shared";
import { api } from "./api";
import type { TakeParts } from "./audio/takeMix";

/**
 * Recorded takes (MediaRecorder). The blob URL plays back instantly in this tab; `upload`
 * then sends the audio to the API (PUT /api/takes/:id/audio), which sets the take's
 * `audioUrl` so it plays anywhere. If the upload fails the take still exists, the recording
 * stays playable in this tab, and `uploadState` reports "failed" for a quiet notice.
 */
export type UploadState = "uploading" | "done" | "failed";

const urls = new Map<string, string>();
/** The voice and the music of a take sung in this tab, apart. */
const apart = new Map<string, TakeParts>();
const uploads = new Map<string, UploadState>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const setState = (takeId: string, state: UploadState) => {
  uploads.set(takeId, state);
  emit();
};

export const recordings = {
  get: (takeId: string) => urls.get(takeId),
  set: (takeId: string, url: string) => {
    urls.set(takeId, url);
    emit();
  },
  parts: (takeId: string) => apart.get(takeId),
  setParts: (takeId: string, parts: TakeParts) => {
    apart.set(takeId, parts);
    emit();
  },
  uploadState: (takeId: string): UploadState | undefined => uploads.get(takeId),
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Uploads the recording kept for `takeId`. Never throws: resolves with the updated take, or null. */
  async upload(takeId: string): Promise<Take | null> {
    const url = urls.get(takeId);
    if (!url) return null;
    setState(takeId, "uploading");
    try {
      const blob = await fetch(url).then((r) => r.blob());
      const take = await api.uploadTakeAudio(takeId, blob);
      setState(takeId, "done");
      return take;
    } catch (err) {
      console.warn("[recordings] take audio upload failed", err);
      setState(takeId, "failed");
      return null;
    }
  },
  clear() {
    for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear();
    apart.clear();
    uploads.clear();
    emit();
  },
};
