/**
 * Saving picture drafts and archiving, for the shayari card and the song picture. Goes through the same
 * session as the rest of the app (lib/api), and keeps the cached copies up to date.
 */
import type { Shayari, Song } from "@songmate/shared";
import { API_URL, ApiError, getToken, UNREACHABLE_MESSAGE } from "@/lib/api";
import { cacheSong, keys } from "@/lib/data";
import { invalidate, setQueryData } from "@/lib/query";
import { tr } from "@/lib/words";

const enc = encodeURIComponent;

async function put<T>(path: string, body: unknown): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: "PUT",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "network_error", UNREACHABLE_MESSAGE);
  }
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    const e = data?.error;
    const fallback = tr("commonUi", res.status === 413 ? "tooLarge" : res.status === 404 ? "notFound" : "tryAgain");
    throw new ApiError(res.status, e?.code ?? `http_${res.status}`, e?.message || fallback);
  }
  return data as T;
}

function cacheShayari(s: Shayari) {
  setQueryData<Shayari>(keys.shayari(s.id), s);
  setQueryData<Shayari[]>(keys.shayaris, (prev) => (prev ? prev.map((x) => (x.id === s.id ? s : x)) : prev));
}

/** PUT /api/shayari/:id/archive. */
export async function archiveShayari(id: string, archived: boolean): Promise<Shayari> {
  const s = await put<Shayari>(`/api/shayari/${enc(id)}/archive`, { archived });
  cacheShayari(s);
  invalidate(keys.shayaris);
  return s;
}

/** PUT /api/songs/:id/picture: the song picture's design (never the photo). */
export async function saveSongPicture(id: string, picture: Record<string, unknown>): Promise<Song> {
  const song = await put<Song>(`/api/songs/${enc(id)}/picture`, { picture });
  cacheSong(song);
  return song;
}

/** PUT /api/songs/:id/archive. */
export async function archiveSong(id: string, archived: boolean): Promise<Song> {
  const song = await put<Song>(`/api/songs/${enc(id)}/archive`, { archived });
  cacheSong(song);
  invalidate(keys.songs);
  return song;
}
