"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, Feather, History, Lightbulb, Loader2, Music } from "lucide-react";
import type { AppKey, Generation, Shayari, Song } from "@songmate/shared";
import { api, errorMessage, isApiError } from "@/lib/api";
import { archiveShayari, archiveSong, useArchivedShayaris, useArchivedSongs, useShayaris } from "@/lib/data";
import { ShayariTile } from "@/components/screens/ShayariListScreen";
import { songSubtitle } from "@/lib/songs";
import { useHydrated } from "@/lib/store";
import { ErrorState, InlineError } from "@/components/ApiState";
import { LyricsPreview } from "@/components/create/SuggestionPicker";
import { asLyrics, asShayari, describePrompt, outputList, promptShayariLanguage, PromptSummary, ShayariView } from "@/components/history/PromptView";
import { useHistory } from "@/components/history/useHistory";
import { SongArt } from "@/components/songs/SongArt";
import { ListGroup, ListSkeleton } from "@/components/songs/SongRows";
import { relativeDate, songTarget } from "@/components/songs/songTarget";
import { IdeaHistory } from "@/components/history/IdeaHistory";
import { Badge, Button, Card, EmptyState, LinkButton, PageHeader, Segmented, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

export type HistoryKind = Generation["kind"];
/** "ideas" is only on song history: what was written on Create but not sent. */
export type HistoryView = "recent" | "ideas" | "archived";
type Kind = HistoryKind;
type View = HistoryView;

type Word = AppKey<"historyScreen">;
/** Each kind's history is its own page, reached from where that kind is made (words: keys in the historyScreen area). */
const PAGE: Record<Kind, { title: Word; sub: Word; back: { href: string; label: Word } }> = {
  lyrics: { title: "lyricsTitle", sub: "lyricsSub", back: { href: "/app/create", label: "backCreate" } },
  shayari: { title: "shayariTitle", sub: "shayariSub", back: { href: "/app/create/shayari", label: "backShayari" } },
};

const KIND_ICON = { lyrics: Music, shayari: Feather } as const;

/** What the AI gave, as lyrics or shayari, skipping anything that isn't. */
function outputsOf(g: Generation) {
  const list = outputList(g.output);
  return g.kind === "lyrics"
    ? { lyrics: list.flatMap((o) => asLyrics(o) ?? []), shayari: [] }
    : { lyrics: [], shayari: list.flatMap((o) => asShayari(o) ?? []) };
}

/** The first title that came back, else the thought, else `fallback`. */
function titleOf(g: Generation, fallback: string): string {
  const out = outputsOf(g);
  const first = (out.lyrics[0]?.title || out.shayari[0]?.title || "").trim();
  return first || describePrompt(g.kind, g.prompt).thoughts || fallback;
}

/** The songs or the shayari asked of the AI: what was written, what came back. Archived ones on their own tab. */
export function HistoryScreen({ kind, view: firstView }: { kind: Kind; view?: View }) {
  const t = useT("historyScreen");
  const [view, setView] = useState<View>(kind === "shayari" && firstView === "ideas" ? "recent" : (firstView ?? "recent"));
  const archived = view === "archived";
  const h = useHistory(kind, archived ? "only" : undefined);
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function setArchived(g: Generation, to: boolean) {
    setBusy(g.id);
    setActionError(null);
    try {
      await api.archiveGeneration(g.id, to);
      h.remove(g.id);
      setNote({
        text: to ? t("movedToArchived") : t("backInHistory"),
        undo: () => {
          setNote(null);
          void api.archiveGeneration(g.id, !to).then(
            () => h.restore({ ...g, archived: !to }),
            (err: unknown) => setActionError(err),
          );
        },
      });
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const switchView = (v: View) => {
    setView(v);
    setNote(null);
    setActionError(null);
  };

  const signInNeeded = isApiError(h.error, "sign_in_required");

  return (
    <div className="mx-auto max-w-4xl animate-fade-up">
      <Link href={PAGE[kind].back.href} className="-mt-2 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-full text-sm font-medium text-muted transition-colors duration-150 hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> {t(PAGE[kind].back.label)}
      </Link>
      <PageHeader title={t(PAGE[kind].title)} sub={t(PAGE[kind].sub)} />

      <div className="mb-5 max-w-sm">
        <Segmented
          label={t("whichHistory")}
          value={view}
          onChange={switchView}
          options={[
            { value: "recent", label: t("tabHistory") },
            ...(kind === "lyrics" ? [{ value: "ideas" as const, label: t("tabIdeas"), icon: <Lightbulb className="size-4" aria-hidden /> }] : []),
            { value: "archived", label: t("archived"), icon: <Archive className="size-4" aria-hidden /> },
          ]}
        />
      </div>
      {view === "ideas" ? (
        <IdeaHistory />
      ) : (
        <>

      <div aria-live="polite">
        {note && (
          <p className="mb-4 flex min-h-11 flex-wrap items-center gap-x-3 rounded-[14px] bg-card px-4 py-2 text-sm">
            {note.text}
            {note.undo && (
              <button type="button" onClick={note.undo} className="inline-flex min-h-9 items-center font-semibold text-accent hover:underline">
                {t("undo")}
              </button>
            )}
          </p>
        )}
      </div>
      {actionError != null && <InlineError className="mb-4" error={actionError} />}

      {archived && <ArchivedItems kind={kind} />}
      {kind === "shayari" && !archived && <MadeShayari />}

      {archived && <h2 className="mt-8 mb-3 text-[15px] font-semibold">{t("archivedPrompts")}</h2>}

      {h.loading ? (
        <ListSkeleton />
      ) : signInNeeded ? (
        <EmptyState
          icon={<History className="size-6" />}
          title={t("signInTitle")}
          body={t("signInBody")}
          action={<LinkButton href="/signin">{t("signIn")}</LinkButton>}
        />
      ) : h.error ? (
        <ErrorState error={h.error} onRetry={h.reload} title={t("loadFailed")} />
      ) : h.items.length === 0 ? (
        archived ? (
          <p className="text-sm text-muted">{kind === "lyrics" ? t("noArchivedSongPrompts") : t("noArchivedShayariPrompts")}</p>
        ) : (
          <EmptyState
            icon={<History className="size-6" />}
            title={kind === "shayari" ? t("emptyShayariTitle") : t("emptyLyricsTitle")}
            body={kind === "shayari" ? t("emptyShayariBody") : t("emptyLyricsBody")}
            action={kind === "shayari" ? <LinkButton href="/app/create/shayari">{t("writeShayari")}</LinkButton> : <LinkButton href="/app/create">{t("writeSong")}</LinkButton>}
          />
        )
      ) : (
        <>
          <ul className="space-y-3">
            {h.items.map((g) => (
              <GenerationCard key={g.id} g={g} busy={busy === g.id} onArchive={(to) => void setArchived(g, to)} />
            ))}
          </ul>
          {h.moreError != null && <InlineError className="mt-4" error={h.moreError} onRetry={h.loadMore} />}
          {h.more && (
            <div className="mt-5 flex justify-center">
              <Button variant="secondary" disabled={h.loadingMore} onClick={() => void h.loadMore()}>
                {h.loadingMore && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("showOlder")}
              </Button>
            </div>
          )}
        </>
      )}
        </>
      )}
    </div>
  );
}

function GenerationCard({ g, busy, onArchive }: { g: Generation; busy: boolean; onArchive: (archived: boolean) => void }) {
  const t = useT("historyScreen");
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICON[g.kind];
  const out = outputsOf(g);
  const count = out.lyrics.length + out.shayari.length;
  const { thoughts } = describePrompt(g.kind, g.prompt);
  const kindLabel = g.kind === "lyrics" ? t("songLyrics") : t("shayari");
  const meta = [kindLabel, hydrated && relativeDate(g.createdAt), count === 1 ? t("takeOne") : t("takeMany", { count })]
    .filter(Boolean)
    .join(" · ");
  const panel = `gen-${g.id}`;
  const isDuet = (g.prompt as { isDuet?: unknown }).isDuet !== false;
  const language = promptShayariLanguage(g.prompt);
  return (
    <li>
      <Card className="p-4 sm:p-5">
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-fg/[0.06] text-accent">
            <Icon className="size-[18px]" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold break-words">
              <bdi>{titleOf(g, kindLabel)}</bdi>
            </p>
            <p className="mt-0.5 text-[13px] text-muted">{meta}</p>
            {!open && thoughts && (
              <p className="mt-1.5 line-clamp-2 text-sm break-words text-muted">
                &ldquo;<bdi>{thoughts}</bdi>&rdquo;
              </p>
            )}
            {g.archived && (
              <Badge className="mt-2">
                <Archive className="size-3" aria-hidden /> {t("archived")}
              </Badge>
            )}
          </div>
        </div>

        {open && (
          <div id={panel} className="mt-4 grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-6">
            <section aria-label={t("yourPrompt")} className="min-w-0">
              <h3 className="mb-2 text-[13px] font-semibold text-muted">{t("yourPrompt")}</h3>
              <PromptSummary kind={g.kind} prompt={g.prompt} />
            </section>
            <section aria-label={t("whatMelodyWrote")} className="min-w-0">
              <h3 className="mb-2 text-[13px] font-semibold text-muted">{t("whatMelodyWrote")}</h3>
              {count === 0 ? (
                <p className="text-sm text-muted">{t("nothingBack")}</p>
              ) : (
                <div className={cx("grid gap-3", count > 1 && "sm:grid-cols-2")}>
                  {out.lyrics.map((l, i) => (
                    <div key={i} className="max-h-96 overflow-hidden rounded-[14px] bg-bg [&>div]:max-h-96 [&>div]:p-4">
                      <LyricsPreview lyrics={l} isDuet={isDuet} />
                    </div>
                  ))}
                  {out.shayari.map((s, i) => (
                    <ShayariView key={i} text={s} language={language} className="rounded-[14px] bg-bg p-4" />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        <div className="mt-3 -mb-1 flex flex-wrap items-center gap-1 sm:pl-[3.375rem]">
          <Button variant="ghost" size="sm" className="-ml-2 h-11!" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
            <ChevronDown className={cx("size-4 transition-transform duration-150", open && "rotate-180")} aria-hidden />
            {open ? t("hide") : t("promptAndResult")}
          </Button>
          {g.songId && (
            <LinkButton href={`/app/songs/${g.songId}`} variant="ghost" size="sm" className="h-11!">
              <Music className="size-4" aria-hidden /> {t("openSong")}
            </LinkButton>
          )}
          <Button variant="ghost" size="sm" className="ml-auto h-11!" disabled={busy} onClick={() => onArchive(!g.archived)}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : g.archived ? (
              <ArchiveRestore className="size-4" aria-hidden />
            ) : (
              <Archive className="size-4" aria-hidden />
            )}
            {g.archived ? t("unarchive") : t("archive")}
          </Button>
        </div>
      </Card>
    </li>
  );
}

// ---------- archived songs and shayari ----------

function ArchivedItems({ kind }: { kind: Kind }) {
  const t = useT("historyScreen");
  const songsQ = useArchivedSongs(kind !== "shayari");
  const shayariQ = useArchivedShayaris(kind !== "lyrics");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function unarchive(id: string, run: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await run();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  const button = (id: string, run: () => Promise<unknown>, label: string | null) => (
    <Button
      variant="secondary"
      size="sm"
      className="h-11! shrink-0"
      disabled={busy === id}
      aria-label={label ? t("unarchiveNamed", { name: label }) : t("unarchiveShayari")}
      onClick={() => void unarchive(id, run)}
    >
      {busy === id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ArchiveRestore className="size-4" aria-hidden />}
      <span className="max-sm:sr-only">{t("unarchive")}</span>
    </Button>
  );

  return (
    <div className="space-y-8">
      {error != null && <InlineError error={error} />}
      {kind !== "shayari" && (
        <ArchivedGroup title={t("archivedSongs")} loading={songsQ.loading} error={songsQ.error} onRetry={songsQ.reload} empty={t("noArchivedSongs")}>
          {songsQ.data?.map((s: Song) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
              <Link
                href={songTarget(s)}
                className="flex min-w-0 flex-1 items-center gap-3.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <SongArt song={s} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{s.title}</span>
                  <span className="block truncate text-sm text-muted">{songSubtitle(s)}</span>
                </span>
              </Link>
              {button(s.id, () => archiveSong(s.id, false), s.title)}
            </li>
          ))}
        </ArchivedGroup>
      )}
      {kind !== "lyrics" && (
        <ArchivedGroup title={t("archivedShayari")} loading={shayariQ.loading} error={shayariQ.error} onRetry={shayariQ.reload} empty={t("noArchivedShayari")}>
          {shayariQ.data?.map((s: Shayari) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
              <Link
                href={`/app/shayari/${s.id}`}
                className="flex min-w-0 flex-1 items-center gap-3.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-fg/[0.06] text-accent">
                  <Feather className="size-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    <bdi>{s.title || s.lines[0] || t("shayari")}</bdi>
                  </span>
                  <span className="block truncate text-sm text-muted">
                    <bdi>{s.title ? s.lines[0] : s.lines[1]}</bdi>
                  </span>
                </span>
              </Link>
              {button(s.id, () => archiveShayari(s.id, false), s.title || null)}
            </li>
          ))}
        </ArchivedGroup>
      )}
    </div>
  );
}

function ArchivedGroup({
  title,
  loading,
  error,
  onRetry,
  empty,
  children,
}: {
  title: string;
  loading: boolean;
  error: unknown;
  onRetry: () => unknown;
  empty: string;
  children: ReactNode[] | undefined;
}) {
  const t = useT("historyScreen");
  return (
    <section>
      <h2 className="mb-3 text-[15px] font-semibold">{title}</h2>
      {loading ? (
        <ListSkeleton rows={2} />
      ) : error ? (
        <p className="text-sm text-muted">
          {errorMessage(error)}{" "}
          <button type="button" onClick={() => void onRetry()} className="font-semibold text-accent hover:underline">
            {t("retry")}
          </button>
        </p>
      ) : children?.length ? (
        <ListGroup>{children}</ListGroup>
      ) : (
        <p className="text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

/** The shayari saved from Create (drafts too), above what was asked for. Nothing while there are none. */
function MadeShayari() {
  const t = useT("historyScreen");
  const q = useShayaris();
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-[15px] font-semibold">{t("yourShayari")}</h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((s) => (
          <ShayariTile key={s.id} s={s} />
        ))}
      </ul>
      <h2 className="mt-8 text-[15px] font-semibold">{t("whatYouAsked")}</h2>
    </section>
  );
}
