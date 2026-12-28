import { cacheLife } from "next/cache";

/** A song on the front page's cards while the visitor has none of their own. */
export interface TrendingSong {
  id: string;
  title: string;
  artist: string;
  art: string;
  /** Apple's 30-second preview. */
  preview: string;
  /** The song on Apple Music. */
  link: string;
}

/**
 * Apple's public chart of the most played Bollywood songs in India: no key needed. Its artwork and
 * previews are there to point people to the songs, so each card links to its song on Apple Music.
 */
const FEED = "https://itunes.apple.com/in/rss/topsongs/limit=100/genre=1263/json";
/** Few enough that the row stays recent: further down the dates, the chart's picks are years old. */
const SHOWN = 9;

interface Label {
  label?: string;
}
interface Entry {
  id?: { attributes?: { "im:id"?: string } };
  "im:name"?: Label;
  "im:collection"?: { "im:name"?: Label };
  "im:artist"?: Label;
  "im:image"?: Label[];
  "im:releaseDate"?: Label;
  link?: { attributes?: { type?: string; href?: string } } | { attributes?: { type?: string; href?: string } }[];
}

/** The film (or album) a song is from: `(From "KING")` on a single, else its soundtrack's name. */
function filmOf(name: string, album: string): string {
  const from = /\(From "([^"]+)"\)/i.exec(`${name} ${album}`)?.[1];
  // "Namit Malhotra’s Ramayana (Original Motion Picture Soundtrack)" is the film "Ramayana".
  return (from ?? album.replace(/\s*\(.*$/, "").replace(/^.*?[’']s\s+/, "")).toLowerCase();
}

/**
 * The newest releases on the chart, one per film: a film's songs share their poster and often come out
 * on one day, which would fill the row with the same picture.
 */
function newest(entries: Entry[]): TrendingSong[] {
  const seen = new Set<string>();
  return [...entries]
    .sort((a, b) => (b["im:releaseDate"]?.label ?? "").localeCompare(a["im:releaseDate"]?.label ?? ""))
    .flatMap((e): TrendingSong[] => {
      const links = [e.link ?? []].flat();
      const href = (type: string) => links.find((l) => l.attributes?.type === type)?.attributes?.href;
      const id = e.id?.attributes?.["im:id"];
      const title = e["im:name"]?.label?.replace(/\s*\(From [^)]*\)/i, "").trim();
      const art = e["im:image"]?.at(-1)?.label?.replace(/\/\d+x\d+bb\.\w+$/, "/600x600bb.jpg");
      const preview = href("audio/x-m4a");
      const link = href("text/html");
      if (!id || !title || !art || !preview || !link) return [];
      const film = filmOf(e["im:name"]?.label ?? "", e["im:collection"]?.["im:name"]?.label ?? "") || id;
      if (seen.has(film)) return [];
      seen.add(film);
      return [{ id, title, artist: e["im:artist"]?.label ?? "", art, preview, link }];
    })
    .slice(0, SHOWN);
}

/** The latest Bollywood songs, kept for an hour. None when Apple can't be reached: the page shows without them. */
export async function latestBollywood(): Promise<TrendingSong[]> {
  "use cache";
  try {
    const res = await fetch(FEED, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { feed?: { entry?: Entry[] } };
    const songs = newest(data.feed?.entry ?? []);
    if (songs.length) cacheLife("hours");
    else cacheLife("minutes");
    return songs;
  } catch (err) {
    console.warn("[trending]", err instanceof Error ? err.message : err);
    cacheLife("minutes");
    return [];
  }
}
