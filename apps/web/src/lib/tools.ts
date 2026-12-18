"use client";

/** Data hooks and helpers for the studio tools. */
import { useEffect, useMemo } from "react";
import type { Song, ToolId, ToolRun, ToolSource, ToolUpload } from "@songmate/shared";
import { api, type ToolsInfo } from "./api";
import { keys, useSongs } from "./data";
import { invalidate, removeQuery, setQueryData, useQuery } from "./query";
import { tr } from "./words";

export const isActiveRun = (r: Pick<ToolRun, "status">) => r.status === "queued" || r.status === "running";

const POLL_MS = 1500;
const LIST_POLL_MS = 4000;

/** Calls `reload` every `ms` while `on`. */
function usePolling(on: boolean, reload: () => Promise<unknown>, ms: number) {
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      await reload();
      if (!stopped) timer = setTimeout(tick, ms);
    };
    timer = setTimeout(tick, ms);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [on, reload, ms]);
}

export const useToolsInfo = () => useQuery<ToolsInfo>(keys.tools, api.toolsInfo);

export function useToolRuns() {
  const q = useQuery<ToolRun[]>(keys.toolRuns, api.listToolRuns);
  usePolling(!!q.data?.some(isActiveRun), q.reload, LIST_POLL_MS);
  return q;
}

/** One run, followed until it is finished. */
export function useToolRun(id: string) {
  const q = useQuery<ToolRun>(keys.toolRun(id), () => api.getToolRun(id));
  const run = q.data;
  const active = !!run && isActiveRun(run);
  usePolling(active, q.reload, POLL_MS);
  // The lists are out of date once it ends; a saved song is new in the library.
  const status = run?.status;
  const songId = run?.songId;
  useEffect(() => {
    if (status !== "done" && status !== "failed") return;
    invalidate(keys.toolRuns);
    if (songId) invalidate(keys.songs);
  }, [status, songId]);
  return q;
}

export function cacheRun(run: ToolRun) {
  setQueryData<ToolRun>(keys.toolRun(run.id), run);
  setQueryData<ToolRun[]>(keys.toolRuns, (prev) => (prev ? (prev.some((r) => r.id === run.id) ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev]) : prev));
}

export async function startTool(tool: ToolId, source: ToolSource, params: Record<string, unknown>): Promise<ToolRun> {
  const run = await api.startTool(tool, source, params);
  cacheRun(run);
  return run;
}

export async function deleteRun(id: string) {
  await api.deleteToolRun(id);
  setQueryData<ToolRun[]>(keys.toolRuns, (prev) => prev?.filter((r) => r.id !== id));
  removeQuery(keys.toolRun(id));
}

// ---------- sources ----------

/** Something a tool can work on, with what the forms need to know about it. */
export interface PickedSource {
  source: ToolSource;
  name: string;
  durationMs: number;
  url?: string;
  /** The song it came from, when known. */
  song?: Song;
}

const sourceId = (s: ToolSource) => (s.kind === "song" ? `song:${s.songId}` : s.kind === "upload" ? `upload:${s.uploadId}` : `run:${s.runId}:${s.output}`);
export const sameSource = (a: ToolSource | undefined, b: ToolSource | undefined) => !!a && !!b && sourceId(a) === sourceId(b);

export function fromSong(song: Song): PickedSource {
  return { source: { kind: "song", songId: song.id }, name: song.title, durationMs: song.durationMs, url: song.audio?.full, song };
}

export function fromUpload(u: ToolUpload): PickedSource {
  return { source: { kind: "upload", uploadId: u.uploadId, name: u.name }, name: u.name, durationMs: u.durationMs, url: u.url };
}

/** The song a run started from, through any runs in between. */
export function originSong(run: ToolRun, runs: readonly ToolRun[], songs: readonly Song[]): Song | undefined {
  let source = run.source;
  for (let hop = 0; hop < 50; hop++) {
    if (source.kind === "song") {
      const { songId } = source;
      return songs.find((s) => s.id === songId);
    }
    if (source.kind !== "run") return undefined;
    const { runId } = source;
    const parent = runs.find((r) => r.id === runId);
    if (!parent) return undefined;
    source = parent.source;
  }
  return undefined;
}

/** "Teri Yaadein (Mastered)". */
export const resultName = (run: ToolRun, label: string) => tr("toolForms", "resultName", { name: run.source.name ?? tr("toolForms", "myRecording"), label });

export interface SourceChoices {
  songs: PickedSource[];
  results: PickedSource[];
  loading: boolean;
  error: unknown;
  reload: () => void;
}

/** Everything that can be worked on: finished songs, and the sound files earlier runs made. */
export function useSources(): SourceChoices {
  const songsQ = useSongs();
  const runsQ = useToolRuns();
  const songs = songsQ.data;
  const runs = runsQ.data;
  return useMemo(() => {
    const results = (runs ?? [])
      .filter((r) => r.status === "done")
      .flatMap((r) =>
        r.outputs
          .filter((o) => o.kind === "audio")
          .map((o): PickedSource => ({
            source: { kind: "run", runId: r.id, output: o.id },
            name: resultName(r, o.label),
            durationMs: o.durationMs ?? 0,
            url: o.url,
            song: originSong(r, runs ?? [], songs ?? []),
          })),
      );
    return {
      songs: (songs ?? []).filter((s) => s.status === "ready" && s.audio?.full).map(fromSong),
      results,
      loading: songsQ.loading || runsQ.loading,
      error: songsQ.error ?? runsQ.error,
      reload: () => {
        void songsQ.reload();
        void runsQ.reload();
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the query objects are new on every render
  }, [songs, runs, songsQ.loading, runsQ.loading, songsQ.error, runsQ.error]);
}

/** A tool's page, with something to work on already chosen. */
export function toolHref(tool: ToolId, source?: ToolSource): string {
  const q = new URLSearchParams();
  if (source?.kind === "song") q.set("song", source.songId);
  if (source?.kind === "run") {
    q.set("run", source.runId);
    q.set("output", source.output);
  }
  return `/app/tools/${tool}${q.size ? `?${q}` : ""}`;
}

export const runHref = (id: string) => `/app/tools/runs/${encodeURIComponent(id)}`;

// ---------- files ----------

/** Saves a file to the user's computer. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Melody";
  document.body.append(a);
  a.click();
  a.remove();
  // Some browsers read the file a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Audio types by file ending, for files the browser gives no (or an unusual) type. */
const TYPE_BY_ENDING: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  opus: "audio/opus",
  webm: "audio/webm",
};

/** The file with the audio type its ending says, or null when it is no audio file we take. */
export function asAudio(file: File): Blob | null {
  const type = TYPE_BY_ENDING[file.name.split(".").pop()?.toLowerCase() ?? ""];
  return type ? file.slice(0, file.size, type) : null;
}

export const AUDIO_ENDINGS = Object.keys(TYPE_BY_ENDING)
  .map((e) => `.${e}`)
  .join(",");
