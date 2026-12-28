"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { tidyLyrics, type SongLyrics } from "@songmate/shared";
import { useIdeaPhotos } from "@/components/create/IdeaPhotos";
import { makeSong } from "@/components/create/making";
import { useThoughtReading } from "@/components/create/ThoughtReading";
import {
  canSuggest,
  choose,
  currentForm,
  EMPTY_FORM,
  lyricsOf,
  newIdea,
  pastedKey,
  readsAs,
  setForm,
  suggestBody,
  suggestKey,
  withReading,
  withThoughts,
  type CreateForm,
  type Suggestion,
} from "@/components/create/useCreateForm";
import { api, isApiError } from "@/lib/api";
import { keys, useAccount, useHasVoiceRecording } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { newId } from "@/lib/ideas";
import { LIMITS, lyricsProblem } from "@/lib/lyrics";
import { invalidate } from "@/lib/query";
import { lyricsTooLongText } from "@/lib/songs";
import { readingOf } from "@/lib/thought";

/**
 * The home box as the idea that is open (the Create page's store), so a song made from home is in History like
 * one made there. Lyrics already written for the same words and photos stay with it.
 */
function openAsIdea(box: CreateForm) {
  const now = currentForm();
  const same = now.thoughts.trim() === box.thoughts.trim() && now.photos.map((p) => p.id).join() === box.photos.map((p) => p.id).join();
  if (!same) newIdea();
  setForm((f) => ({ ...box, step: f.step, suggestions: f.suggestions, older: f.older, askedFor: f.askedFor, shown: f.shown, own: f.own, ownFrom: f.ownFrom, editing: f.editing, picked: f.picked }));
}

/** The person's own lyrics in lines and sections, tidied as on the Create page. Their words are never cut or changed. */
async function ownLyrics(box: CreateForm, noLines: string, signal: AbortSignal): Promise<SongLyrics> {
  const rules = tidyLyrics(box.thoughts, box.isDuet);
  // Longer than one song: the person takes lines out.
  if (rules.report.cut) throw new Error(lyricsTooLongText(rules.report.cut));
  let lyrics = rules.lyrics;
  if (rules.messy) {
    try {
      lyrics = (await api.tidyLyrics({ text: box.thoughts.trim(), isDuet: box.isDuet }, signal)).lyrics;
    } catch (err) {
      if (signal.aborted) throw err;
      // Offline or the server failed: the rules' lines are still the person's words.
      console.warn("[tidy]", err);
    }
  }
  if (!lyrics.lines.length) throw new Error(noLines);
  return lyrics;
}

/** The id of lyrics for the open idea: those already written for exactly this (a press after a failure), else new ones. */
async function writtenLyrics(none: string, signal: AbortSignal): Promise<string> {
  const now = currentForm();
  const askedFor = suggestKey(now);
  const ready = now.askedFor === askedFor ? (now.suggestions?.find((s) => s.id === now.shown) ?? now.suggestions?.[0]) : undefined;
  if (ready) return ready.id;
  const { suggestions, generationId } = await api.suggestLyrics({ ...suggestBody(now), count: 1 }, signal);
  signal.throwIfAborted();
  if (!suggestions.length) throw new Error(none);
  const fresh: Suggestion = { id: newId(), lyrics: suggestions[0], edited: false, generationId };
  setForm((f) => ({
    ...f,
    suggestions: [fresh, ...(f.suggestions?.filter((s) => s.edited) ?? [])],
    older: [...(f.suggestions?.filter((s) => !s.edited) ?? []), ...f.older],
    askedFor,
  }));
  return fresh.id;
}

/**
 * The song started on home: its box, photos and options, and `make`, which makes the song from here: the
 * lyrics are written (or the person's own tidied), then the music is started. The Create page is not opened.
 */
export function useHomeSong({ shown, dictating }: { shown: boolean; dictating: boolean }) {
  const t = useT("createScreen");
  const router = useRouter();
  const account = useAccount();
  const hasRecording = useHasVoiceRecording();

  const [form, setBox] = useState<CreateForm>(EMPTY_FORM);
  const [error, setError] = useState<unknown>(null);
  /** "writing": the lyrics are being written, which can still be called off. "creating": the song is being made. */
  const [making, setMaking] = useState<"writing" | "creating" | null>(null);
  const writing = useRef<AbortController | null>(null);
  const here = useRef(false);
  const made = useRef(false);

  // What went wrong was about the box as it was.
  const setWords = (words: string) => {
    setError(null);
    setBox((f) => ({ ...f, ...withThoughts(f, words) }));
  };
  /** A choice in More options: a mood, style or tempo in it is the person's from now on. */
  const patch = (p: Partial<CreateForm>) => {
    setError(null);
    setBox((f) => choose(f, p));
  };

  const photos = useIdeaPhotos({
    state: form,
    update: (fn) => setBox((f) => ({ ...f, ...fn(f) })),
    what: "song",
    text: form.thoughts,
    setText: (fn) => setBox((f) => ({ ...f, ...withThoughts(f, fn(f.thoughts)) })),
    max: LIMITS.boxMax,
    language: form.language,
  });
  const reader = useThoughtReading({
    text: form.thoughts,
    enabled: shown && readsAs(form) === "thought" && canSuggest(form) && !dictating,
    has: readingOf(form) !== null,
    onReading: (thoughts, reading) => setBox((f) => withReading(f, thoughts, reading)),
  });

  const words = form.thoughts.trim();
  const asLyrics = words.length > 0 && readsAs(form) === "lyrics";
  /** Why the words can't be used as they are. */
  const hint = asLyrics || !words ? null : words.length < LIMITS.thoughtsMin ? ("thin" as const) : words.length > LIMITS.thoughtsMax ? ("tooLong" as const) : null;
  /** There is something to make a song from. */
  const filled = words.length > 0 || form.photos.length > 0;

  function cancel() {
    writing.current?.abort();
    writing.current = null;
    setMaking(null);
  }

  // Leaving (Next keeps the page alive but hidden): stop writing lyrics, and empty the box once its song is made.
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      if (writing.current) {
        writing.current.abort();
        writing.current = null;
        setMaking(null);
      }
      if (made.current) {
        made.current = false;
        setMaking(null);
        setBox(EMPTY_FORM);
      }
    };
  }, []);

  async function make() {
    if (making || !filled || hint || photos.busy) return;
    const ctrl = new AbortController();
    writing.current = ctrl;
    setError(null);
    setMaking("writing");
    window.scrollTo({ top: 0, behavior: "instant" });
    try {
      let box = form;
      // Photos and no words: the words are written from the photos first.
      if (!words) {
        const written = await photos.write();
        if (ctrl.signal.aborted) return;
        // Why there are none is said under the photos.
        if (!written) return cancel();
        box = { ...box, ...withThoughts(box, written.slice(0, LIMITS.boxMax)) };
      }
      // The mood, style and tempo that suit the thought, where the person picked none.
      if (readsAs(box) === "thought" && !readingOf(box)) {
        const reading = await reader.readNow(box.thoughts);
        ctrl.signal.throwIfAborted();
        if (reading) box = withReading(box, box.thoughts.trim(), reading);
      }
      openAsIdea(box);
      let picked = "own";
      if (readsAs(box) === "lyrics") {
        const own = await ownLyrics(box, t("noLines"), ctrl.signal);
        ctrl.signal.throwIfAborted();
        setForm((f) => ({ ...f, own, ownFrom: pastedKey(f), editing: "own" }));
      } else picked = await writtenLyrics(t("noLyricsTitle"), ctrl.signal);
      // As if chosen on the Create page: should making the song fail, it is ready there too.
      setForm((f) => ({ ...f, picked, shown: picked === "own" ? f.shown : picked, step: "style" }));

      const idea = currentForm();
      const lyrics = lyricsOf(idea, picked);
      const problem = lyricsProblem(lyrics);
      if (!lyrics || problem) throw new Error(problem ?? t("noLines"));
      writing.current = null;
      setMaking("creating");
      const path = await makeSong({ form: idea, lyrics, hasRecording, profile: account.data?.voiceProfile ?? null });
      // The song is made: the Create page starts its next idea empty.
      newIdea();
      if (here.current) {
        made.current = true;
        router.push(path);
      } else {
        setMaking(null);
        setBox(EMPTY_FORM);
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      writing.current = null;
      setMaking(null);
      setError(err);
      if (isApiError(err, "no_voice_recording")) {
        setBox((f) => ({ ...f, ownVoice: false }));
        invalidate(keys.me);
      }
    }
  }

  return { form, setWords, patch, photos, making, error, make, cancel, filled, asLyrics, hint };
}
