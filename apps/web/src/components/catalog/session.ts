/** Catalog state kept for this tab: found songs, the last search, and imports in progress. */
import { useSyncExternalStore } from "react";
import type { CatalogHit, CatalogImportResult } from "@songmate/shared";
import { api, getToken, isApiError } from "@/lib/api";
import { importCatalogSong } from "@/lib/data";
import { forgetSavedJob, rememberJob } from "@/components/songs/generation";

const MAX_SEARCHES = 20;
const searches = new Map<string, CatalogHit[]>();
const hits = new Map<string, CatalogHit>();
let lastQuery = "";

/** 503: the server has song search turned off. Any other failure may pass. */
export const isSearchOff = (err: unknown) => isApiError(err, "catalog_unavailable") && err.status === 503;

/** Whether this server can search existing songs: asked once per tab, and learned from each search. */
export type SearchState = "unknown" | "on" | "off";
let searchState: SearchState = "unknown";
const searchListeners = new Set<() => void>();

function setSearchState(next: SearchState) {
  if (next === searchState) return;
  searchState = next;
  for (const l of searchListeners) l();
}

/** Remembers a "search is off" answer until the page reloads or a search works, then passes the error on. */
function noteSearchOff(err: unknown): never {
  if (isSearchOff(err)) setSearchState("off");
  throw err;
}

let asked: Promise<void> | undefined;
/** GET /api/catalog, once per tab (again after a failure). */
export function checkSearch() {
  if (searchState !== "unknown") return;
  asked ??= api.catalogStatus().then(
    (r) => setSearchState(r.search ? "on" : "off"),
    () => {
      asked = undefined;
    },
  );
}

export function useSearchState(): SearchState {
  return useSyncExternalStore(
    (l) => {
      searchListeners.add(l);
      return () => {
        searchListeners.delete(l);
      };
    },
    () => searchState,
    () => "unknown",
  );
}

/** Whether song search is known to be off. */
export const useSearchOff = () => useSearchState() === "off";

/** GET /api/catalog/search. Answers are kept for the session, so Back shows results at once. */
export async function searchCatalog(q: string, signal: AbortSignal): Promise<CatalogHit[]> {
  const known = searches.get(q);
  if (known) return known;
  const found = await api.searchCatalog(q, signal).catch(noteSearchOff);
  setSearchState("on");
  searches.set(q, found);
  if (searches.size > MAX_SEARCHES) searches.delete(searches.keys().next().value!);
  for (const h of found) hits.set(h.videoId, h);
  return found;
}

/** The search result for a video, if it was found in this tab. */
export const hitFor = (videoId: string): CatalogHit | undefined => hits.get(videoId);

export function rememberQuery(q: string) {
  lastQuery = q;
}

/** The Search page as the user left it. */
export const searchHref = () => (lastQuery ? `/app/search?q=${encodeURIComponent(lastQuery)}` : "/app/search");

const importing = new Map<string, Promise<CatalogImportResult>>();
const jobs = new Map<string, string>();

/**
 * Starts the import of a video. The server makes a new song for every request, so while one is
 * on its way this returns the same promise instead of sending another.
 */
export function importOnce(videoId: string): Promise<CatalogImportResult> {
  const key = `${getToken() ?? ""}:${videoId}`;
  const running = importing.get(key);
  if (running) return running;
  const started = importCatalogSong(videoId)
    .then((r) => {
      jobs.set(r.song.id, r.jobId);
      rememberJob(r.song.id, r.jobId);
      return r;
    })
    .catch(noteSearchOff)
    .finally(() => importing.delete(key));
  importing.set(key, started);
  return started;
}

/** The job importing a song, when the import was started in this tab. */
export const jobFor = (songId: string): string | undefined => jobs.get(songId);

export function forgetJob(songId: string) {
  jobs.delete(songId);
  forgetSavedJob(songId);
}
