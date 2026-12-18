"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Music, Search, Trash2 } from "lucide-react";
import type { Idea } from "@songmate/shared";
import { refreshIdeas, useIdeas } from "@/lib/ideas";
import { useAccountToken } from "@/lib/data";
import { useHydrated } from "@/lib/store";
import { ErrorState, InlineError } from "@/components/ApiState";
import { openIdea, parseForm, removeIdea, type CreateForm } from "@/components/create/useCreateForm";
import { EmptyCard } from "@/components/songs/EmptyCard";
import { ListGroup, ListSkeleton } from "@/components/songs/SongRows";
import { CreateArt } from "@/components/site/art";
import { MusicScene } from "@/components/site/MusicScene";
import { relativeDate } from "@/components/songs/songTarget";
import { Button, LinkButton, Notice } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { songOptionLabel } from "@/components/history/PromptView";

interface Entry {
  idea: Idea;
  form: CreateForm;
  /** Lower case, with the lyrics. */
  search: string;
}

function toEntry(idea: Idea): Entry {
  const form = parseForm(idea.form);
  const lyrics = [form.own, ...(form.suggestions ?? []).map((s) => s.lyrics), ...form.older.map((s) => s.lyrics)];
  const search = [form.thoughts, ...lyrics.flatMap((l) => (l ? [l.title, ...l.lines.map((x) => x.text)] : []))].join("\n").toLowerCase();
  return { idea, form, search };
}

const titleOf = (f: CreateForm, fallback: string) => f.thoughts.trim() || f.own?.title.trim() || f.own?.lines.find((l) => l.text.trim())?.text.trim() || fallback;

/** Everything written on the Create screen, shown on Song history: search it, open it again, delete it. */
export function IdeaHistory() {
  const t = useT("historyParts");
  const router = useRouter();
  const hydrated = useHydrated();
  const signedIn = useAccountToken() !== null;
  const { ideas, loading, error } = useIdeas();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => {
    void refreshIdeas();
  }, []);

  const entries = useMemo(() => ideas.map(toEntry), [ideas]);
  const q = query.trim().toLowerCase();
  const found = q ? entries.filter((e) => e.search.includes(q)) : entries;

  const list = () => {
    if (!entries.length) {
      if (!hydrated || loading) return <ListSkeleton />;
      if (error != null) return <ErrorState error={error} onRetry={() => void refreshIdeas()} title={t("loadFailed")} />;
      return (
        <EmptyCard art={<CreateArt />} title={t("emptyTitle")} action={<LinkButton href="/app/create">{t("writeIdea")}</LinkButton>} />
      );
    }
    return (
      <>
        {error != null && <InlineError className="mb-4" error={error} onRetry={() => void refreshIdeas()} />}
        {loading && <p className="mb-3 text-sm text-muted">{t("loading")}</p>}
        {found.length ? (
          <ListGroup>
            {found.map((e) => (
              <IdeaRow
                key={e.idea.id}
                entry={e}
                when={hydrated ? relativeDate(e.idea.updatedAt) : ""}
                asking={asking === e.idea.id}
                onAsk={(on) => setAsking(on ? e.idea.id : null)}
                onOpen={() => {
                  if (openIdea(e.idea.id)) router.push("/app/create");
                }}
                onDelete={() => {
                  setAsking(null);
                  removeIdea(e.idea.id);
                }}
              />
            ))}
          </ListGroup>
        ) : (
          <EmptyCard art={<MusicScene height={96} disc="sm" />} title={t("nothingFound", { query: query.trim() })} />
        )}
      </>
    );
  };

  return (
    <div className="max-w-3xl">
      {hydrated && !signedIn && entries.length > 0 && (
        <Notice className="mb-4">
          {t("onlyBrowser")}
        </Notice>
      )}
      {entries.length > 0 && (
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            aria-label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            className="h-14 w-full rounded-[24px] bg-card pr-4 pl-12 text-lg font-medium placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
          />
        </div>
      )}
      {list()}
    </div>
  );
}

function IdeaRow({
  entry: { idea, form },
  when,
  asking,
  onAsk,
  onOpen,
  onDelete,
}: {
  entry: Entry;
  when: string;
  asking: boolean;
  onAsk: (on: boolean) => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const t = useT("historyParts");
  const title = titleOf(form, t("noIdeaTitle"));
  const takes = (form.suggestions?.length ?? 0) + form.older.length + (form.own ? 1 : 0);
  const meta = [when, songOptionLabel("language", form.language), songOptionLabel("mood", form.mood), takes > 0 && (takes === 1 ? t("lyricOne") : t("lyricMany", { count: takes }))]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      <div className="flex items-start gap-1 pr-2">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-card-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <span className="line-clamp-2 font-semibold tracking-[-0.01em] break-words">{title}</span>
          <span className="mt-0.5 block text-sm text-muted">{meta}</span>
        </button>
        {idea.songId && (
          <Link href={`/app/songs/${idea.songId}`} aria-label={t("openSongLabel")} title={t("openSongTitle")} className="mt-2.5 grid size-11 shrink-0 place-items-center rounded-full text-accent transition-colors duration-150 hover:bg-fg/[0.06]">
            <Music className="size-5" />
          </Link>
        )}
        <button type="button" onClick={() => onAsk(true)} aria-label={t("deleteLabel", { title: title.slice(0, 60) })} title={t("delete")} className="mt-2.5 grid size-11 shrink-0 place-items-center rounded-full text-faint transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg">
          <Trash2 className="size-5" />
        </button>
      </div>
      {asking && (
        <div role="group" aria-label={t("deleteGroup")} className="px-4 pb-4">
          <p className="text-sm">{idea.songId ? t("deleteAskSong") : t("deleteAsk")}</p>
          <div className="mt-3 flex gap-2">
            <Button variant="danger" onClick={onDelete}>
              {t("delete")}
            </Button>
            <Button variant="ghost" autoFocus onClick={() => onAsk(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
