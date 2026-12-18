"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  byAge,
  PHOTO_LIMITS,
  PHOTO_RETURNS_MAX,
  photoOrder,
  videoTurns,
  wordKey,
  type LyricBack,
  type LyricEffect,
  type LyricPlace,
  type LyricSize,
  type MakePhotoVideoInput,
  type PhotoGroup,
  type PhotoRef,
  type PhotoVideo,
  type Song,
  type VideoFont,
  type VideoLength,
  type VideoMotion,
  type VideoRange,
  type VideoTextColor,
  type VideoTransition,
} from "@songmate/shared";
import { api } from "@/lib/api";
import { cacheSong } from "@/lib/data";
import { usePlan } from "./usePlan";

/** Everything the person sets in the video studio. Kept on this device, per song, so nothing is lost on leaving. */
export interface StudioSettings {
  /** The photos in the video, in order; null: all of the song's photos, oldest first. */
  chosen: string[] | null;
  /** Photos that open the video (over the song's start) or close it, by id; any other is in the story. */
  groups: Record<string, Exclude<PhotoGroup, "story">>;
  /** Times an opening photo comes back in the middle of the story. */
  returns: number;
  length: VideoLength;
  /** The part of the song picked for length 'custom', in ms from the song's start; null until picked. */
  range: VideoRange | null;
  lyrics: boolean;
  touchUp: boolean;
  motion: VideoMotion;
  /** Between photos, unless a gap has its own. */
  transition: VideoTransition;
  /** A gap's own transition, keyed `before>after` by photo id, so it stays with the two photos when they move. */
  gaps: Record<string, VideoTransition>;
  font: VideoFont;
  textColor: VideoTextColor;
  lyricEffect: LyricEffect;
  lyricSize: LyricSize;
  lyricPlace: LyricPlace;
  lyricBack: LyricBack;
  /** Lines (by id) that stand out. */
  standOut: string[];
  standOutColor: VideoTextColor;
  /** Words with their own colour, by wordKey. */
  wordColors: Record<string, VideoTextColor>;
  dedication: { to: string; from: string; message: string };
}

export const STUDIO_DEFAULTS: StudioSettings = {
  chosen: null,
  groups: {},
  returns: 0,
  length: "clip",
  range: null,
  lyrics: true,
  touchUp: true,
  motion: "zoom",
  transition: "fade",
  gaps: {},
  font: "sans",
  textColor: "gold",
  lyricEffect: "colour",
  lyricSize: "medium",
  lyricPlace: "bottom",
  lyricBack: "band",
  standOut: [],
  standOutColor: "rose",
  wordColors: {},
  dedication: { to: "", from: "", message: "" },
};

/** The video last made here, and the settings it was made with (as the request's JSON). */
interface Made {
  id: string;
  key: string;
}

const storeKey = (songId: string) => `melody:video-studio:${songId}`;

function load(songId: string): { settings: StudioSettings; made: Made | null } {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey(songId)) ?? "null");
    if (raw && typeof raw === "object") {
      const s = raw.settings ?? {};
      return {
        settings: { ...STUDIO_DEFAULTS, ...s, range: rangeOf(s.range), dedication: { ...STUDIO_DEFAULTS.dedication, ...s.dedication }, gaps: { ...s.gaps }, groups: groupsOf(s.groups), returns: Math.max(0, Math.min(PHOTO_RETURNS_MAX, Math.floor(Number(s.returns) || 0))), standOut: Array.isArray(s.standOut) ? s.standOut : [], wordColors: { ...s.wordColors } },
        made: typeof raw.made?.id === "string" && typeof raw.made?.key === "string" ? raw.made : null,
      };
    }
  } catch {
    // A broken or old entry: start afresh.
  }
  return { settings: STUDIO_DEFAULTS, made: null };
}

const rangeOf = (r: unknown): VideoRange | null => {
  const { startMs, endMs } = (r ?? {}) as Partial<VideoRange>;
  return typeof startMs === "number" && typeof endMs === "number" && endMs > startMs ? { startMs, endMs } : null;
};

const groupsOf = (g: unknown): StudioSettings["groups"] =>
  Object.fromEntries(Object.entries(g && typeof g === "object" ? g : {}).filter((e): e is [string, "opening" | "closing"] => e[1] === "opening" || e[1] === "closing"));

/** One turn of the video in the studio: its photo, its group, and whether it is an opening photo coming back. */
export interface StudioTurn {
  photo: PhotoRef;
  group: PhotoGroup;
  again?: boolean;
}

export const gapKey = (a: PhotoRef, b: PhotoRef) => `${a.id}>${b.id}`;

const POLL_MS = 2000;
const finished = (v: PhotoVideo | null) => !v || v.status === "done" || v.status === "failed";

/**
 * The studio's state: the settings (kept on this device), the photos and the plan they make, and the
 * video being made or last made here. `current` is that video when it is done and nothing was changed since.
 */
export function useStudio(song: Song) {
  const [{ settings, made }, setStore] = useState(() => load(song.id));
  const set = (patch: Partial<StudioSettings>) => setStore((s) => ({ ...s, settings: { ...s.settings, ...patch } }));

  useEffect(() => {
    try {
      localStorage.setItem(storeKey(song.id), JSON.stringify({ settings, made }));
    } catch {
      // Storage full or off: the settings last as long as the page.
    }
  }, [song.id, settings, made]);

  const all = song.photos?.list ?? [];
  const photos = useMemo(() => {
    const list = song.photos?.list ?? [];
    const picked = settings.chosen ? settings.chosen.map((id) => list.find((p) => p.id === id)).filter((p): p is PhotoRef => !!p) : byAge(list);
    return picked.slice(0, PHOTO_LIMITS.videoMax);
  }, [song.photos, settings.chosen]);
  // The groups of the photos in the video; an opening photo comes back only when there is one.
  const opening = photos.filter((p) => settings.groups[p.id] === "opening").map((p) => p.id);
  const closing = photos.filter((p) => settings.groups[p.id] === "closing").map((p) => p.id);
  const returns = opening.length ? settings.returns : 0;
  const groupKey = `${opening.join(",")}|${closing.join(",")}|${returns}`;
  /** The video's turns in order: opening, story (with returns), closing. */
  const seq = useMemo<StudioTurn[]>(() => {
    const [o, c, r] = groupKey.split("|");
    const order = photoOrder(
      photos.map((p) => p.id),
      { opening: o ? o.split(",") : [], closing: c ? c.split(",") : [], returns: Number(r) },
    );
    return videoTurns(order).map((t) => ({ photo: photos[t.photoIndex], group: t.group, ...(t.again && { again: true }) }));
  }, [photos, groupKey]);
  const transitions = seq.slice(1).map((t, i) => settings.gaps[gapKey(seq[i].photo, t.photo)] ?? settings.transition);

  // A custom length with nothing picked yet is the clip.
  const range = settings.length === "custom" ? settings.range : null;
  const length: VideoLength = settings.length === "custom" && !range ? "clip" : settings.length;
  const groups = { ...(opening.length && { opening }), ...(closing.length && { closing }), ...(returns && { returns }) };
  const plan = usePlan(photos, song.id, length, range, groups);

  const sung = song.lines.some((l) => l.text.trim());
  // Only marks on the song's lines as they are now (a line or word since gone is left out).
  const lineIds = new Set(song.lines.map((l) => l.id));
  const standOut = settings.standOut.filter((id) => lineIds.has(id));
  const wordColors = Object.fromEntries(
    song.lines.flatMap((l) =>
      l.text
        .trim()
        .split(/\s+/)
        .flatMap((_, k) => {
          const c = settings.wordColors[wordKey(l.id, k)];
          return c ? [[wordKey(l.id, k), c] as const] : [];
        }),
    ),
  );
  const lyricLook = settings.lyrics && {
    ...(settings.lyricEffect !== "colour" && { lyricEffect: settings.lyricEffect }),
    ...(settings.lyricSize !== "medium" && { lyricSize: settings.lyricSize }),
    ...(settings.lyricPlace !== "bottom" && { lyricPlace: settings.lyricPlace }),
    ...(settings.lyricBack !== "band" && { lyricBack: settings.lyricBack }),
    ...(standOut.length && { standOut, standOutColor: settings.standOutColor }),
    ...(Object.keys(wordColors).length && { wordColors }),
  };
  const d = settings.dedication;
  const dedication = { to: d.to.trim(), from: d.from.trim(), message: d.message.trim() };
  const input: MakePhotoVideoInput = {
    photoIds: photos.map((p) => p.id),
    songId: song.id,
    length,
    ...groups,
    ...(range && { range: { startMs: Math.round(range.startMs), endMs: Math.round(range.endMs) } }),
    lyrics: sung && settings.lyrics,
    touchUp: settings.touchUp,
    motion: settings.motion,
    transition: settings.transition,
    ...(transitions.some((t) => t !== settings.transition) && { transitions }),
    font: settings.font,
    textColor: settings.textColor,
    ...lyricLook,
    ...((dedication.to || dedication.from || dedication.message) && { dedication }),
  };
  const key = JSON.stringify(input);

  // The video: the one made here last, or one still being made for this song.
  const [video, setVideo] = useState<PhotoVideo | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const madeId = useRef(made?.id);
  useEffect(() => {
    let live = true;
    api.listPhotoVideos(song.id).then(
      (list) => {
        if (!live) return;
        setVideo(list.find((v) => !finished(v)) ?? list.find((v) => v.id === madeId.current) ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [song.id]);

  const following = video && !finished(video) ? video.id : null;
  useEffect(() => {
    if (!following) return;
    const ctrl = new AbortController();
    let timer = 0;
    let misses = 0;
    const tick = async () => {
      try {
        const v = await api.getPhotoVideo(following, ctrl.signal);
        if (ctrl.signal.aborted) return;
        misses = 0;
        setVideo(v);
        if (finished(v)) return;
      } catch (err) {
        if (ctrl.signal.aborted) return;
        // A passing problem: keep trying for a while, then say so.
        if (++misses > 15) return setError(err);
      }
      timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [following]);

  /** Starts the video; `photoIds` for photos that are on the song but not on screen yet (just made), `patch` for settings just changed. */
  const make = async (photoIds = input.photoIds, patch: Partial<MakePhotoVideoInput> = {}) => {
    const body = { ...input, ...patch, photoIds };
    setStarting(true);
    setError(null);
    try {
      const v = await api.makePhotoVideo(body);
      setVideo(v);
      setStore((s) => ({ ...s, made: { id: v.id, key: JSON.stringify(body) } }));
    } catch (err) {
      setError(err);
    } finally {
      setStarting(false);
    }
  };

  /**
   * A song without photos: the AI makes pictures from its lyrics (one for each part; more for the whole
   * song), and the video of them starts at once, each picture brought to life by an AI video model.
   */
  const [drawing, setDrawing] = useState(false);
  const fromSong = async () => {
    setDrawing(true);
    setError(null);
    try {
      const { song: next } = await api.songPictures(song.id, settings.length === "full" ? PHOTO_LIMITS.picturesMax : 3);
      cacheSong(next);
      set({ chosen: null, motion: "animate" });
      setDrawing(false);
      await make((next.photos?.list ?? []).slice(0, PHOTO_LIMITS.videoMax).map((p) => p.id), { motion: "animate" });
    } catch (err) {
      setError(err);
      setDrawing(false);
    }
  };

  const making = !!video && !finished(video);
  const current = video?.status === "done" && video.url && made?.id === video.id && made.key === key ? video : null;
  const failed = video?.status === "failed" && made?.id === video.id ? video : null;

  return { settings, set, all, photos, seq, transitions, plan, sung, input, video, making, current, failed, starting, error, make, drawing, fromSong };
}

export type Studio = ReturnType<typeof useStudio>;
