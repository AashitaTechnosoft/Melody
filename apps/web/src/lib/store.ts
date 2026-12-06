"use client";

/**
 * Local, per-browser preferences. Songs, takes, the voice profile, the coach plan and
 * the account now come from the API (see lib/api.ts + lib/data.ts); only things the
 * server has no endpoint for live here.
 */
import { useSyncExternalStore } from "react";

export interface LocalPrefs {
  version: 2;
  /** Transpose the user last sang each song at (songId → semitones). */
  transposeBySong: Record<string, number>;
  /** Lyrics moved later (+) or earlier (−) to match a song's recording, in ms (songId → ms). */
  lyricsOffsetBySong: Record<string, number>;
  /** Extra delay of this device's headphones in ms (Bluetooth adds about 200), on top of what the browser reports. */
  headphonesDelayMs: number;
}

const STORAGE_KEY = "songmate:web:prefs:v2";
const initial: LocalPrefs = { version: 2, transposeBySong: {}, lyricsOffsetBySong: {}, headphonesDelayMs: 0 };

let state: LocalPrefs | null = null;
const listeners = new Set<() => void>();

function load(): LocalPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalPrefs>;
      // Drops keys we no longer use (e.g. the old `demoPro` switch).
      if (parsed && parsed.version === 2)
        return {
          ...initial,
          transposeBySong: parsed.transposeBySong ?? {},
          lyricsOffsetBySong: parsed.lyricsOffsetBySong ?? {},
          headphonesDelayMs: Number.isFinite(parsed.headphonesDelayMs) ? Number(parsed.headphonesDelayMs) : 0,
        };
    }
  } catch {
    // Corrupt or blocked storage: start fresh.
  }
  return initial;
}

function getState(): LocalPrefs {
  if (typeof window === "undefined") return initial;
  if (!state) state = load();
  return state;
}

function setState(update: (s: LocalPrefs) => LocalPrefs) {
  state = update(getState());
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full / private mode: keep working in memory.
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      state = load();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useLocalPrefs(): LocalPrefs {
  return useSyncExternalStore(subscribe, getState, () => initial);
}

const noopSubscribe = () => () => {};

/** False during SSR + hydration, true afterwards (browser-only data is available). */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

export const localPrefs = {
  setTranspose(songId: string, semitones: number) {
    setState((s) => ({ ...s, transposeBySong: { ...s.transposeBySong, [songId]: semitones } }));
  },
  setLyricsOffset(songId: string, ms: number) {
    setState((s) => {
      const lyricsOffsetBySong = { ...s.lyricsOffsetBySong, [songId]: ms };
      if (!ms) delete lyricsOffsetBySong[songId];
      return { ...s, lyricsOffsetBySong };
    });
  },
  setHeadphonesDelay(ms: number) {
    setState((s) => ({ ...s, headphonesDelayMs: ms }));
  },
  reset() {
    // The headphones belong to the device, not the account: they stay.
    setState((s) => ({ ...initial, headphonesDelayMs: s.headphonesDelayMs }));
    try {
      // The pre-API demo store (mock songs/takes/profile) is obsolete.
      window.localStorage.removeItem("songmate:web:v1");
    } catch {
      // ignore
    }
  },
};
