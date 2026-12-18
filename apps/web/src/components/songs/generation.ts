"use client";

import { useEffect, useState } from "react";
import type { Song } from "@songmate/shared";
import { api, ApiError, type JobView } from "@/lib/api";
import { cacheSong, keys } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { isCatalog } from "@/lib/songs";
import { tr } from "@/lib/words";

export interface Step {
  id: string;
  label: string;
}

/**
 * Every job step in the order the server runs them. `converting_voice` is sent for own-voice songs, and
 * `waiting_for_gpu` before it all for an own-voice song asked for while the studio's GPU is off.
 */
const JOB_ORDER: readonly string[] = ["downloading", "waiting_for_gpu", "composing", "recording_voices", "splitting_parts", "converting_voice", "done"];

/** The steps this song goes through (port of generationSteps in apps/mobile/lib/ui/screens/generating_screen.dart). */
export function stepsFor(song: Song): Step[] {
  if (isCatalog(song))
    return [
      { id: "downloading", label: tr("generating", "stepDownloading") },
      { id: "splitting_parts", label: tr("generating", "stepSplitting") },
    ];
  const steps = [
    { id: "composing", label: tr("generating", "stepComposing") },
    { id: "recording_voices", label: tr("generating", song.isDuet ? "stepVoices" : "stepVoice") },
    { id: "splitting_parts", label: tr("generating", "stepSplitting") },
  ];
  if (song.ownVoice) steps.push({ id: "converting_voice", label: tr("generating", "stepOwnVoice") });
  return steps;
}

/** How many of `steps` are behind the job: the index of the running one. */
export const stepIndexOf = (steps: Step[], jobStep: string) => Math.min(steps.length - 1, steps.filter((s) => JOB_ORDER.indexOf(s.id) < JOB_ORDER.indexOf(jobStep)).length);

const JOBS_KEY = "songmate:generation-jobs";
const MAX_JOBS = 20;

function readJobs(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(JOBS_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeJobs(jobs: Record<string, string>) {
  try {
    if (Object.keys(jobs).length) localStorage.setItem(JOBS_KEY, JSON.stringify(jobs));
    else localStorage.removeItem(JOBS_KEY);
  } catch {
    // Full or blocked storage: lists then show the song without its progress.
  }
}

/**
 * Remembers on this device the job making a song, so lists can show its progress by only reading
 * it (GET /api/jobs/:id). Call it wherever a generation or an import is started.
 */
export function rememberJob(songId: string, jobId: string) {
  if (typeof window === "undefined") return;
  const jobs = readJobs();
  delete jobs[songId]; // the newest last, so the oldest go first
  jobs[songId] = jobId;
  writeJobs(Object.fromEntries(Object.entries(jobs).slice(-MAX_JOBS)));
}

/** The job last remembered for a song on this device. */
export function savedJob(songId: string): string | undefined {
  if (typeof window === "undefined") return undefined;
  const id = readJobs()[songId];
  return typeof id === "string" ? id : undefined;
}

/** Forgets a song's job once it has ended (or the server no longer knows it). */
export function forgetSavedJob(songId: string) {
  if (typeof window === "undefined") return;
  const jobs = readJobs();
  if (!(songId in jobs)) return;
  delete jobs[songId];
  writeJobs(jobs);
}

const JOB_POLL_MS = 2000;
const SONG_POLL_MS = 5000;

/**
 * Follows a `generating` song from a list, only reading: its job (GET /api/jobs/:id) when this
 * device remembers it, else the song itself (GET /api/songs/:id) until it is no longer being made.
 * Once it ends the song list is read again. `progress` is 0..1, or null when unknown.
 */
export function useGenerationProgress(song: Song): { label: string; progress: number | null } {
  const [job, setJob] = useState<JobView | null>(null);
  const generating = song.status === "generating";

  useEffect(() => {
    if (!generating) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let jobId = savedJob(song.id);
    const ended = () => invalidate(keys.songs, keys.song(song.id), keys.me);
    const tick = async () => {
      try {
        if (jobId) {
          const j = await api.getJob(jobId, ctrl.signal);
          if (ctrl.signal.aborted) return;
          setJob(j);
          if (j.status === "done" || j.status === "failed") {
            forgetSavedJob(song.id);
            if (j.song) cacheSong(j.song);
            return ended();
          }
        } else {
          const s = await api.getSong(song.id);
          if (ctrl.signal.aborted) return;
          if (s.status !== "generating") {
            cacheSong(s);
            return ended();
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (jobId && err instanceof ApiError && err.status === 404) {
          // The server forgot the job (or it is another account's): follow the song instead.
          forgetSavedJob(song.id);
          jobId = undefined;
          setJob(null);
        } else if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
          // Gone or refused (a deleted song): the list says what became of it.
          return ended();
        }
        // Otherwise a passing problem (network, 5xx): keep trying.
      }
      timer = setTimeout(tick, jobId ? JOB_POLL_MS : SONG_POLL_MS);
    };
    // A timer even for the first tick: a StrictMode re-run then sends it only once.
    timer = setTimeout(tick, 0);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [generating, song.id]);

  const live = job?.songId === song.id ? job : null;
  if (!live) return { label: tr("generating", "makingSong"), progress: null };
  if (live.status === "done") return { label: tr("generating", "done"), progress: 1 };
  const steps = stepsFor(song);
  return { label: steps[stepIndexOf(steps, live.step)].label, progress: live.progress / 100 };
}
