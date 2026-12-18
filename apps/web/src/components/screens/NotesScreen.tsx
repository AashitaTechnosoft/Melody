"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import type { MidiData } from "@songmate/shared";
import { api, isApiError } from "@/lib/api";
import { cacheRun, runHref, sameSource, useSources, useToolRun } from "@/lib/tools";
import { removeQuery, useQuery } from "@/lib/query";
import { ErrorState } from "@/components/ApiState";
import { NoteEditor } from "@/components/notes/NoteEditor";
import { EmptyState, LinkButton, PageSkeleton } from "@/components/ui";
import { useT } from "@/lib/i18n";

const EMPTY: MidiData = { bpm: 120, notes: [] };

function Frame({ back, backText, title, children }: { back: string; backText: string; title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl">
      <Link href={back} className="-mt-2 mb-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> {backText}
      </Link>
      <h1 className="mb-5 text-2xl font-bold tracking-[-0.02em] break-words">{title}</h1>
      {children}
    </div>
  );
}

/** The notes a run found. */
export function RunNotesScreen({ id, output }: { id: string; output: string }) {
  const t = useT("toolsScreen");
  const key = `toolNotes:${id}:${output}`;
  const runQ = useToolRun(id);
  const notesQ = useQuery<MidiData>(key, () => api.getToolNotes(id, output));
  const choices = useSources();
  // Opening it again starts from what is saved, not from what was here before.
  useEffect(() => () => removeQuery(key), [key]);

  const error = runQ.error ?? notesQ.error;
  if (isApiError(error, "not_found"))
    return <EmptyState icon={<SearchX className="size-6" />} title={t("notesNotFound")} body={t("notesNotFoundBody")} action={<LinkButton href="/app/tools">{t("allTools")}</LinkButton>} />;
  if (error)
    return (
      <ErrorState
        error={error}
        onRetry={() => Promise.all([runQ.reload(), notesQ.reload()])}
        title={t("notesLoadFailed")}
      />
    );
  const run = runQ.data;
  if (!run || !notesQ.data) return <PageSkeleton />;

  const from = [...choices.songs, ...choices.results].find((s) => sameSource(s.source, run.source));
  return (
    <Frame back={runHref(id)} backText={t("result")} title={run.source.name ?? t("myRecording")}>
      <NoteEditor
        initial={notesQ.data}
        name={`${run.source.name ?? "Melody"} - ${run.outputs.find((o) => o.id === output)?.label ?? t("notes")}`}
        songUrl={from?.url}
        onSave={async (data) => cacheRun(await api.saveToolNotes(id, output, data))}
      />
    </Frame>
  );
}

/** A MIDI file from the user's computer, or an empty page. Nothing is uploaded. */
export function LooseNotesScreen() {
  const t = useT("toolsScreen");
  return (
    <Frame back="/app/tools" backText={t("back")} title={t("noteEditor")}>
      <NoteEditor initial={EMPTY} name={t("myNotes")} />
    </Frame>
  );
}
