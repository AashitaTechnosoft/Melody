"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, CircleX, ExternalLink, History, Search, X } from "lucide-react";
import type { CatalogHit, Song } from "@songmate/shared";
import { isApiError } from "@/lib/api";
import { catalogSongFor, deleteSong, ownSongs, songCopies, useSongs } from "@/lib/data";
import { addRecentSearch, clearRecentSearches, removeRecentSearch, useRecentSearches } from "@/lib/recentSearches";
import { songSubtitle } from "@/lib/songs";
import { ErrorState } from "@/components/ApiState";
import { CatalogList, CatalogListSkeleton } from "@/components/catalog/CatalogList";
import { checkSearch, rememberQuery, searchCatalog, useSearchState } from "@/components/catalog/session";
import { DeleteSongDialog } from "@/components/songs/DeleteSongDialog";
import { ListGroup, ListSkeleton, SongRow } from "@/components/songs/SongRows";
import { CatalogThumb } from "@/components/catalog/CatalogThumb";
import { Card, PageHeader, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import type { TrendingSong } from "@/lib/trending";

const PATH = "/app/search";
const DEBOUNCE_MS = 400;
const MIN = 2;
const MAX = 120;

/** What the text asks for: "" when it's too short to search. */
function toQuery(text: string) {
  const q = text.trim().slice(0, MAX);
  return q.length < MIN ? "" : q;
}

/**
 * The Sing tab: one search over all songs in any language. Before typing it shows the recent searches
 * and the latest Bollywood songs, each of which searches for itself. Where the server has no song search, it looks through the user's own songs instead.
 * Opening a song leads to picking a part, then the studio.
 */
export function SearchScreen({ trending }: { trending: TrendingSong[] }) {
  const t = useT("searchScreen");
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={t("title")} sub={t("sub")} />
      {/* useSearchParams isn't known while prerendering. */}
      <Suspense fallback={<SearchField text="" disabled />}>
        <SearchBody trending={trending} />
      </Suspense>
    </div>
  );
}

function SearchBody({ trending }: { trending: TrendingSong[] }) {
  const t = useT("searchScreen");
  const urlQ = useSearchParams().get("q") ?? "";
  const pathname = usePathname();
  const songs = useSongs();
  const search = useSearchState();
  const searchOff = search === "off";
  const [text, setText] = useState(urlQ);
  const [query, setQuery] = useState(() => toQuery(urlQ));
  /** The `q` this screen last read from or wrote to the URL. */
  const known = useRef(urlQ);
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ query: string; hits?: CatalogHit[]; error?: unknown } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const commit = (value: string) => {
    const q = toQuery(value);
    setQuery(q);
    if (!q) setSettled(null);
    // A delayed commit must not rewrite the page the user has moved on to.
    if (window.location.pathname !== PATH || q === known.current) return;
    known.current = q;
    window.history.replaceState(null, "", q ? `${PATH}?q=${encodeURIComponent(q)}` : PATH);
  };

  // The URL changed from outside (Back, or the Search tab pressed again): follow it.
  useEffect(() => {
    if (window.location.pathname !== PATH) return;
    const now = new URLSearchParams(window.location.search).get("q") ?? "";
    if (now === known.current) return;
    known.current = now;
    setText(now);
    setQuery(toQuery(now));
  }, [urlQ, pathname]);

  // Search once typing stops. Text too short clears the results right away.
  useEffect(() => {
    if (toQuery(text) === query) return;
    const timer = setTimeout(() => commit(text), toQuery(text) ? DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
  }, [text, query]);

  useEffect(checkSearch, []);

  useEffect(() => {
    rememberQuery(query);
    if (!query || searchOff) return;
    const ctrl = new AbortController();
    searchCatalog(query, ctrl.signal).then(
      (hits) => !ctrl.signal.aborted && setSettled({ query, hits }),
      (error: unknown) => !ctrl.signal.aborted && setSettled({ query, error }),
    );
    return () => ctrl.abort();
  }, [query, attempt, searchOff]);

  const retry = () => {
    setSettled(null);
    setAttempt((n) => n + 1);
  };

  const loading = query !== "" && !searchOff && settled?.query !== query;
  const hits = query ? settled?.hits : undefined;
  const error = query && !loading ? settled?.error : undefined;
  const typed = text.trim();

  const pickRecent = (q: string) => {
    setText(q);
    commit(q);
    addRecentSearch(q);
  };

  return (
    <>
      <SearchField
        text={text}
        inputRef={input}
        onChange={setText}
        onSubmit={() => {
          if (toQuery(text) === query && settled?.error) retry();
          else commit(text);
          if (toQuery(text)) addRecentSearch(toQuery(text));
          input.current?.blur();
        }}
        onClear={() => {
          setText("");
          commit("");
          input.current?.focus();
        }}
      />

      <div className="flex h-7 items-start pt-2" aria-hidden>
        <div className={cx("h-0.5 w-full rounded-full", loading && hits && "animate-pulse bg-accent")} />
      </div>
      <p role="status" className="sr-only">
        {loading ? t("searching") : hits?.length ? (hits.length === 1 ? t("foundOne") : t("foundMany", { count: hits.length })) : ""}
      </p>

      {/* Opening a song found by a search keeps that search in Recent searches. */}
      <div
        onClickCapture={(e) => {
          const q = toQuery(text);
          if (q && e.target instanceof Element && e.target.closest("a")) addRecentSearch(q);
        }}
      >
        {typed ? (
          <>
            {searchOff && <YourMatches songs={songs} text={typed} />}
            {query && (
              <Section title={t("allSongs")}>
                {searchOff ? (
                  <Hint>{t("searchOffHint", { query })}</Hint>
                ) : error ? (
                  <ErrorState error={error} onRetry={retry} title={isApiError(error, "catalog_unavailable") ? t("searchBroken") : undefined} />
                ) : hits ? (
                  hits.length ? (
                    <CatalogList rows={hits} label={t("songsFound")} imported={(id) => catalogSongFor(songs.data, id)?.status === "ready"} />
                  ) : (
                    <Hint>{t("nothingFound", { query: settled?.query ?? "" })}</Hint>
                  )
                ) : (
                  <CatalogListSkeleton label={t("searching")} />
                )}
              </Section>
            )}
          </>
        ) : (
          <>
            <RecentSearches onPick={pickRecent} />
            {!searchOff && (
              <LatestSongs
                songs={trending}
                onPick={(q) => {
                  setText(q);
                  commit(q);
                  window.scrollTo({ top: 0 });
                }}
              />
            )}
          </>
        )}
      </div>

      {search === "on" && <p className="mt-8 text-center text-[13px] text-faint">{t("privateTest")}</p>}
    </>
  );
}

function Section({ title, count, action, children }: { title: string; count?: number; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-10" aria-label={title}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-xl leading-tight font-bold tracking-[-0.02em]">
          {title}
          {count != null && <span className="ml-2 text-base font-semibold text-faint tabular-nums">{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const Hint = ({ children }: { children: React.ReactNode }) => <p className="rounded-[24px] bg-card px-5 py-4 text-[15px] break-words text-muted">{children}</p>;

const textLink = "-my-2 inline-flex min-h-11 items-center rounded-lg px-1 text-[15px] font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Whether a song matches the words typed: title, artist or style, the thought it came from, or its lyrics. */
function matches(song: Song, text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [song.title, songSubtitle(song), song.mood, song.thoughts, ...song.lines.map((l) => l.text)].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The searches made here before, newest first. */
function RecentSearches({ onPick }: { onPick: (q: string) => void }) {
  const t = useT("searchScreen");
  const recent = useRecentSearches();
  if (!recent.length) return null;
  return (
    <Section
      title={t("recentSearches")}
      action={
        <button type="button" onClick={clearRecentSearches} className={textLink}>
          {t("clear")}
        </button>
      }
    >
      <ul className="flex flex-wrap gap-2">
        {recent.map((q) => (
          <li key={q} className="flex h-11 items-center rounded-full bg-card transition-colors duration-150 hover:bg-card-hover">
            <button type="button" onClick={() => onPick(q)} className="flex h-full max-w-[16rem] items-center gap-2 rounded-full pr-1 pl-4 text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-accent">
              <History className="size-4 shrink-0 text-faint" aria-hidden />
              <span className="truncate">{q}</span>
            </button>
            <button type="button" onClick={() => removeRecentSearch(q)} aria-label={t("removeRecent", { query: q })} className="grid size-11 place-items-center rounded-full text-faint transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">
              <X className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Songs to start from before anything is typed. Picking one searches for it, so its versions can be chosen from. */
function LatestSongs({ songs, onPick }: { songs: TrendingSong[]; onPick: (q: string) => void }) {
  const t = useT("front");
  if (!songs.length) return null;
  return (
    <Section title={t("bollywood")}>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-line">
          {songs.map((s) => (
            <li key={s.id} className="flex items-center transition-colors duration-150 hover:bg-card-hover">
              <button
                type="button"
                // The title and first singer: a soundtrack's full credit list finds nothing.
                onClick={() => onPick(`${s.title.replace(/\s*[([].*$/, "")} ${s.artist.split(/[,&]/)[0]}`.trim())}
                className="flex min-w-0 flex-1 items-center gap-3.5 p-3 text-left focus-visible:-outline-offset-2"
              >
                <CatalogThumb url={s.art} className="[&>img]:!scale-100" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold tracking-[-0.01em]">{s.title}</span>
                  <span className="mt-0.5 block truncate text-sm text-muted">{s.artist}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-faint" strokeWidth={1.75} aria-hidden />
              </button>
              {/* Apple's artwork is there to point people to the song, so each row links to it. */}
              <a href={s.link} target="_blank" rel="noopener noreferrer" aria-label={t("onApple", { title: s.title })} className="mr-2 grid size-11 shrink-0 place-items-center rounded-full text-faint hover:text-fg">
                <ExternalLink className="size-4" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      </Card>
    </Section>
  );
}

/** The user's songs that match what's typed: all there is to find where the server has no song search. */
function YourMatches({ songs, text }: { songs: ReturnType<typeof useSongs>; text: string }) {
  const t = useT("searchScreen");
  /** The song whose delete button was pressed: the popup asks about it. */
  const [doomed, setDoomed] = useState<Song | null>(null);
  // Next keeps a page you leave, hidden: the popup must not still be open on it.
  useLayoutEffect(() => () => setDoomed(null), []);
  const remove = async (song: Song) => {
    for (const copy of songCopies(songs.data, song)) await deleteSong(copy.id);
    setDoomed(null);
  };
  const mine = ownSongs(songs.data);
  const shown = mine.filter((s) => matches(s, text));

  if (songs.data && !shown.length) return null;
  return (
    <Section title={t("yourSongs")} count={songs.data ? shown.length : undefined}>
      {songs.error ? (
        <ErrorState error={songs.error} onRetry={songs.reload} title={t("songsFailed")} />
      ) : songs.loading ? (
        <ListSkeleton rows={3} />
      ) : (
        <ListGroup>
          {shown.map((s) => (
            <SongRow key={s.id} song={s} onDelete={() => setDoomed(s)} />
          ))}
        </ListGroup>
      )}
      {doomed && <DeleteSongDialog key={doomed.id} title={doomed.title} onDelete={() => remove(doomed)} onClose={() => setDoomed(null)} />}
    </Section>
  );
}

function SearchField({
  text,
  disabled,
  inputRef,
  onChange,
  onSubmit,
  onClear,
}: {
  text: string;
  disabled?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onChange?: (text: string) => void;
  onSubmit?: () => void;
  onClear?: () => void;
}) {
  const t = useT("searchScreen");
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
      className="relative"
    >
      <Search className="pointer-events-none absolute top-1/2 left-4 size-[22px] -translate-y-1/2 text-muted" strokeWidth={1.9} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        maxLength={MAX}
        aria-label={t("searchLabel")}
        placeholder={t("searchLabel")}
        value={text}
        disabled={disabled}
        readOnly={!onChange}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text) onClear?.();
        }}
        className="h-14 w-full rounded-[24px] bg-card pr-14 pl-12 text-lg font-medium placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
      />
      {text && onClear && (
        <button type="button" onClick={onClear} aria-label={t("clear")} className="absolute top-1.5 right-1.5 grid size-11 place-items-center rounded-full text-faint transition-colors duration-150 hover:text-fg">
          <CircleX className="size-5" strokeWidth={1.9} />
        </button>
      )}
    </form>
  );
}
