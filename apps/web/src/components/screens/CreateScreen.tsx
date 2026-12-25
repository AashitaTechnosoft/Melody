"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Feather, Loader2, Music } from "lucide-react";
import { AVOID_MAX, lyricsPlainText, tidyLyrics, type TidyLyricsResult } from "@songmate/shared";
import { api, errorMessage, isApiError, isOutOfCredits } from "@/lib/api";
import { createDraft, creditsResetLabel, keys, useAccount, useHasVoiceRecording } from "@/lib/data";
import { newId } from "@/lib/ideas";
import { count, LIMITS, lyricsProblem } from "@/lib/lyrics";
import { handToShayari, shayariLanguageFor, shayariThought } from "@/lib/shayariHandoff";
import { invalidate } from "@/lib/query";
import { ErrorState, InlineError } from "@/components/ApiState";
import { EarlierLyrics } from "@/components/create/EarlierLyrics";
import { IdeaActions, SaveNote } from "@/components/create/IdeaBar";
import { IdeaStep } from "@/components/create/IdeaStep";
import { LyricLinesEditor } from "@/components/create/LyricLinesEditor";
import { ActionBar, CreateKindSwitch, StepHeader } from "@/components/create/parts";
import { StyleStep } from "@/components/create/StyleStep";
import { SuggestionPicker } from "@/components/create/SuggestionPicker";
import { TidyNote } from "@/components/create/TidyNote";
import { WritingArt } from "@/components/create/WritingArt";
import { ReadingNote, useThoughtReading } from "@/components/create/ThoughtReading";
import {
  canSuggest,
  choose,
  currentForm,
  keyFor,
  lyricsOf,
  markSong,
  newIdea,
  pastedKey,
  readsAs,
  settled,
  suggestBody,
  suggestInput,
  suggestKey,
  toInput,
  useCreateForm,
  withLyrics,
  withReading,
  type CreateForm,
  type LyricsSource,
  type Suggestion,
} from "@/components/create/useCreateForm";
import { SPARES_UNTIL, useSpare } from "@/components/create/useSpare";
import { PromptLayout, PromptPanel } from "@/components/history/PromptView";
import { rememberJob } from "@/components/songs/generation";
import { Button, EmptyState, Notice, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { lyricsTooLongText } from "@/lib/songs";
import { readingOf } from "@/lib/thought";

/** Shown while the AI writes: lines appearing under the idea, how long it takes, and a running clock so it doesn't look stuck. */
function Writing({ idea }: { idea: string }) {
  const t = useT("createScreen");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-8 py-12 text-center sm:py-16">
      <WritingArt idea={idea.trim().slice(0, 60)} />
      <div role="status">
        <p className="text-2xl leading-tight font-bold tracking-[-0.03em]">{t("writingTitle")}</p>
        <p className="mt-2 text-[15px] text-muted">{t("writingSub")}</p>
      </div>
      <p className="-mt-4 text-[13px] text-muted tabular-nums" aria-hidden>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
    </div>
  );
}

/** Idea, pick, edit, style (port of apps/mobile/lib/screens/create_screen.dart). */
export function CreateScreen() {
  const t = useT("createScreen");
  const tp = useT("createParts");
  const router = useRouter();
  const account = useAccount();
  const { billing, billingEnabled } = account;
  const profile = account.data?.voiceProfile ?? null;
  const hasRecording = useHasVoiceRecording();
  const accountLoading = !account.data && !account.error;

  const [form, setForm, ideaId] = useCreateForm();
  // Every change on screen is the person's: a mood, style or tempo in it is theirs from now on (choose).
  const patch = (p: Partial<CreateForm>) => setForm((f) => choose(f, p));

  const [dictating, setDictating] = useState(false);
  /** "Write for me" waits for the thought to be read. */
  const [understanding, setUnderstanding] = useState(false);
  const reader = useThoughtReading({
    text: form.thoughts,
    enabled: form.step === "idea" && readsAs(form) === "thought" && canSuggest(form) && !dictating,
    has: readingOf(form) !== null,
    onReading: (thoughts, reading) => setForm((f) => withReading(f, thoughts, reading)),
  });
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ask = useRef<AbortController | null>(null);
  /** The box's lyrics being tidied by the server. */
  const [tidying, setTidying] = useState(false);
  const [tidyError, setTidyError] = useState<unknown>(null);
  /** What tidying did, shown above the editor (only for this visit). */
  const [tidied, setTidied] = useState<TidyLyricsResult | null>(null);
  const tidyCtl = useRef<AbortController | null>(null);
  const done = useRef(false);
  const here = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);

  // Credits come from GET /api/me and only matter while billing is on (otherwise SongMate is free).
  // If /api/me fails we still let people try; the server decides.
  const outOfError = isOutOfCredits(error);
  // A 402 refreshes /api/me (createDraft). If the fresh account says songs can be created again
  // (billing switched off, a top-up, Pro), drop the 402 so Create isn't stuck until a reload.
  const [seenMe, setSeenMe] = useState(account.data);
  if (account.data !== seenMe) {
    setSeenMe(account.data);
    if (outOfError && account.canCreateSong === true) setError(null);
  }
  const outOfCredits = account.outOfCredits || outOfError;

  // Leaving (Next keeps the page alive but hidden): stop asking for lyrics, and start over if the song was made.
  useLayoutEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      ask.current?.abort();
      ask.current = null;
      setAsking(false);
      tidyCtl.current?.abort();
      tidyCtl.current = null;
      setTidying(false);
      if (done.current) {
        done.current = false;
        setBusy(false);
        newIdea();
      } else setForm(settled);
    };
  }, [setForm]);

  // Each step starts at the top, with its title focused for keyboards and screen readers.
  const lastStep = useRef(form.step);
  useEffect(() => {
    if (lastStep.current === form.step) return;
    lastStep.current = form.step;
    window.scrollTo({ top: 0, behavior: "instant" });
    title.current?.focus({ preventScroll: true });
  }, [form.step]);

  // The next lyrics are written while the first are read. They follow the form as it is now, like "Write for me".
  const askable = canSuggest(form) && readsAs(form) === "thought";
  const spare = useSpare<Suggestion>({
    from: askable ? suggestKey(form) : null,
    ahead: form.step === "pick" && !asking && !!form.suggestions?.length && form.suggestions.length < SPARES_UNTIL,
    count: form.suggestions?.length ?? 0,
    make: async (signal) => {
      const f = currentForm();
      const avoid = [...f.older].reverse().concat(f.suggestions ?? []).map((s) => ({ title: s.lyrics.title, lines: s.lyrics.lines.map((l) => l.text) }));
      const { suggestions, generationId } = await api.suggestLyrics({ ...suggestBody(f), count: 1, avoid: avoid.slice(-AVOID_MAX) }, signal);
      return { id: newId(), lyrics: suggestions[0], edited: false, generationId };
    },
    show: (s) => setForm((f) => ({ ...f, suggestions: [...(f.suggestions ?? []), s], askedFor: suggestKey(f), shown: s.id })),
  });

  function stopAsking() {
    ask.current?.abort();
    ask.current = null;
    setAsking(false);
  }

  async function suggest() {
    stopAsking();
    // Not the render's copy: "Write for me" may have just added the reading.
    const f = currentForm();
    const ctrl = new AbortController();
    ask.current = ctrl;
    const askedFor = suggestKey(f);
    setAsking(true);
    setAskError(null);
    patch({ step: "pick" });
    try {
      const { suggestions: list, generationId } = await api.suggestLyrics({ ...suggestBody(f), count: 1 }, ctrl.signal);
      if (ask.current !== ctrl) return;
      const fresh: Suggestion[] = list.map((lyrics) => ({ id: newId(), lyrics, edited: false, generationId }));
      setForm((f) => {
        const suggestions = [...fresh, ...(f.suggestions?.filter((s) => s.edited) ?? [])];
        const gone = f.picked !== null && f.picked !== "own" && !suggestions.some((s) => s.id === f.picked);
        const older = [...(f.suggestions?.filter((s) => !s.edited) ?? []), ...f.older];
        return { ...f, suggestions, older, askedFor, shown: suggestions[0]?.id ?? null, picked: gone ? null : f.picked };
      });
    } catch (err) {
      if (ask.current === ctrl) setAskError(err);
    } finally {
      if (ask.current === ctrl) {
        ask.current = null;
        setAsking(false);
      }
    }
  }

  /** From the idea: the thought is read first (if the pause didn't), then the same question goes back to its answers, a new one asks again. */
  async function writeForMe() {
    if (understanding) return;
    if (!readingOf(form)) {
      setUnderstanding(true);
      try {
        await reader.readNow();
      } finally {
        setUnderstanding(false);
      }
      if (!here.current) return;
    }
    const f = currentForm();
    if (f.step !== "idea") return;
    if (f.suggestions?.length && f.askedFor === suggestKey(f)) patch({ step: "pick" });
    else void suggest();
  }

  /**
   * The box's lyrics as the song's own lyrics, tidied: by the rules here, or by the server (with the AI)
   * when the rules can't find the song's shape. Lyrics already tidied from this same text keep their edits.
   */
  async function songFromLyrics() {
    stopAsking();
    setTidyError(null);
    const from = pastedKey(form);
    if (form.own && form.ownFrom === from) return patch({ step: "edit", editing: "own" });
    const rules = tidyLyrics(form.thoughts, form.isDuet);
    // Longer than one song: the person takes lines out; their words are never cut here.
    if (rules.report.cut) return setTidyError(new Error(lyricsTooLongText(rules.report.cut)));
    let result: TidyLyricsResult = { lyrics: rules.lyrics, report: rules.report, by: "rules", ...(rules.instructions && { instructions: rules.instructions }) };
    if (rules.messy) {
      tidyCtl.current?.abort();
      const ctrl = new AbortController();
      tidyCtl.current = ctrl;
      setTidying(true);
      try {
        result = await api.tidyLyrics({ text: form.thoughts.trim(), isDuet: form.isDuet }, ctrl.signal);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        // Offline or the server failed: the rules' lines are still the person's words.
        console.warn("[tidy]", err);
      } finally {
        if (tidyCtl.current === ctrl) {
          tidyCtl.current = null;
          setTidying(false);
        }
      }
      if (ctrl.signal.aborted) return;
    }
    if (!result.lyrics.lines.length) {
      setTidyError(new Error(t("noLines")));
      return;
    }
    setTidied(result);
    setForm((f) => ({ ...f, own: result.lyrics, ownFrom: from, step: "edit", editing: "own" }));
  }

  /** A shayari from the box's lyrics, on the shayari screen. */
  function shayariFromLyrics() {
    const { lyrics } = tidyLyrics(form.thoughts, false);
    const text = lyricsPlainText(lyrics) || form.thoughts.trim();
    handToShayari(shayariThought(text), shayariLanguageFor(text, form.language));
    router.push("/app/create/shayari");
  }

  function edit(source: LyricsSource) {
    stopAsking();
    patch({ step: "edit", editing: source });
  }

  function back() {
    stopAsking();
    setAskError(null);
    setForm((f) => {
      if (f.step === "style" && f.picked === "own") return { ...f, step: "edit", editing: "own" };
      if (f.step === "style") return { ...f, step: "pick" };
      // Lyrics from the box go back to the box.
      if (f.step === "edit" && f.editing === "own" && f.ownFrom !== null && readsAs(f) === "lyrics") return { ...f, step: "idea" };
      if (f.step === "edit" && f.suggestions?.length) return { ...f, step: "pick" };
      return { ...f, step: "idea" };
    });
  }

  function startNew() {
    stopAsking();
    setAskError(null);
    setError(null);
    newIdea();
    window.scrollTo({ top: 0, behavior: "instant" });
    title.current?.focus({ preventScroll: true });
  }

  /** Earlier lyrics go back among the suggestions. */
  function bringBack(s: Suggestion) {
    setForm((f) => ({ ...f, suggestions: [s, ...(f.suggestions ?? [])], older: f.older.filter((o) => o.id !== s.id), shown: s.id }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const lyrics = lyricsOf(form, form.picked);

  async function create() {
    if (!lyrics || busy) return;
    setBusy(true);
    setError(null);
    const generationId = form.suggestions?.find((s) => s.id === form.picked)?.generationId;
    const input = { ...toInput(form, lyrics, hasRecording), ...(profile ? { voiceProfile: profile } : {}), ...(generationId ? { generationId } : {}) };
    try {
      const song = await createDraft(input, { idempotencyKey: keyFor(JSON.stringify(input)) });
      markSong(song.id);
      done.current = true;
      // The lyrics are already agreed on, so start the music. If that fails, the next page has a button for it.
      const jobId = await api.generate(song.id, { alternative: true }).then(
        (r) => {
          rememberJob(song.id, r.jobId);
          return r.jobId;
        },
        () => null,
      );
      invalidate(keys.songs);
      if (here.current) router.push(`/app/songs/${song.id}/generating${jobId ? `?job=${jobId}` : ""}`);
      else {
        done.current = false;
        setBusy(false);
        newIdea();
      }
    } catch (err) {
      setError(err);
      setBusy(false);
      if (isApiError(err, "no_voice_recording")) {
        patch({ ownVoice: false });
        invalidate(keys.me);
      }
    }
  }

  const resetAt = creditsResetLabel(billing?.creditsResetAt);
  const creditsNotice = outOfCredits && (
    <Notice tone="warn">
      {resetAt ? t("outOfSongsAt", { when: resetAt }) : t("outOfSongsTomorrow")}{" "}
      {billingEnabled && (
        <Link href="/app/settings" className="inline-block py-1 font-semibold text-accent hover:underline">
          {t("seeCredits")}
        </Link>
      )}
    </Notice>
  );

  if (form.step === "pick") {
    const list = form.suggestions ?? [];
    const shown = list.find((s) => s.id === form.shown)?.id ?? list[0]?.id ?? null;
    const writeOwn = (
      <Button variant="secondary" onClick={() => edit("own")}>
        {askError ? t("writeOwnInstead") : t("writeOwn")}
      </Button>
    );
    const refused = isApiError(askError, "ai_refused");
    const ready = !asking && shown !== null;
    // What these lyrics were written from (the form may have changed since).
    const prompt = parsePrompt(form.askedFor) ?? suggestInput(form);
    return (
      <Page wide={ready}>
        <StepHeader
          titleRef={title}
          step={2}
          title={t("pickTitle")}
          sub={ready && list.length > 1 ? <span className="sm:hidden">{t("swipeAll", { count: list.length })}</span> : undefined}
          onBack={back}
        />
        {asking ? (
          <Writing idea={form.thoughts} />
        ) : ready ? (
          <PromptLayout prompt={<PromptPanel kind="lyrics" prompt={prompt} onEdit={back} />}>
            {askError != null && <InlineError className="mb-4" error={askError} onRetry={refused ? undefined : suggest} />}
            {spare.error != null && <InlineError className="mb-4" error={spare.error} onRetry={spare.another} />}
            <SuggestionPicker list={list} value={shown} isDuet={form.isDuet} onChange={(id) => patch({ shown: id })} />
            <EarlierLyrics list={form.older} isDuet={form.isDuet} onPick={bringBack} />
            <ActionBar>
              <Button size="lg" className="w-full" onClick={() => patch({ picked: shown, step: "style" })}>
                {t("useThese")}
              </Button>
              <div className="flex justify-center gap-1 sm:gap-2">
                <Button variant="ghost" className="px-3.5!" onClick={() => edit(shown)}>
                  {t("edit")}
                </Button>
                <Button variant="ghost" className="px-3.5!" disabled={!askable || spare.waiting} aria-busy={spare.waiting} onClick={spare.another}>
                  {spare.waiting && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("another")}
                </Button>
                <Button variant="ghost" className="px-3.5!" onClick={() => edit("own")}>
                  {t("writeOwn")}
                </Button>
              </div>
            </ActionBar>
          </PromptLayout>
        ) : askError != null ? (
          <ErrorState
            error={askError}
            title={refused ? t("tryDifferent") : t("couldntWrite")}
            onRetry={refused ? undefined : suggest}
            action={
              <>
                {refused && <Button onClick={back}>{t("changeIdea")}</Button>}
                {writeOwn}
              </>
            }
          />
        ) : (
          <EmptyState
            icon={<Music className="size-6" />}
            title={t("noLyricsTitle")}
            body={t("noLyricsBody")}
            action={
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void suggest()}>{t("tryAgain")}</Button>
                {writeOwn}
              </div>
            }
          />
        )}
      </Page>
    );
  }

  const editing = lyricsOf(form, form.editing);
  if (form.step === "edit" && form.editing !== null && editing) {
    const source = form.editing;
    const problem = lyricsProblem(editing);
    return (
      <Page>
        <StepHeader
          titleRef={title}
          step={2}
          title={t("yourLyrics")}
          sub={form.isDuet ? t("duetHint") : undefined}
          onBack={back}
        />
        <SaveNote id={ideaId} className="mb-4" />
        {source === "own" && tidied && form.ownFrom === pastedKey(form) && <TidyNote result={tidied} isDuet={form.isDuet} />}
        <LyricLinesEditor value={editing} isDuet={form.isDuet} onChange={(l) => setForm((f) => withLyrics(f, source, l))} />
        <ActionBar>
          {problem && (
            <p id="lyrics-problem" className="text-center text-[13px] text-muted">
              {problem}
            </p>
          )}
          <Button size="lg" className="w-full" disabled={problem !== null} aria-describedby={problem ? "lyrics-problem" : undefined} onClick={() => patch({ picked: source, step: "style" })}>
            {t("next")}
          </Button>
        </ActionBar>
      </Page>
    );
  }

  if (form.step === "style" && lyrics) {
    return (
      <Page>
        <StepHeader titleRef={title} step={3} title={t("readyTitle")} onBack={busy ? undefined : back} />
        <fieldset disabled={busy} className="min-w-0">
          <StyleStep
            form={form}
            lyrics={lyrics}
            onChange={patch}
            onEditLyrics={() => form.picked && edit(form.picked)}
            onEditStyle={() => {
              patch({ step: "idea" });
              // After the step's own scroll to the top: straight to the style section.
              setTimeout(() => document.getElementById("style-title")?.scrollIntoView({ block: "center", behavior: "instant" }), 60);
            }}
            ownVoice={{ available: hasRecording, loading: accountLoading }}
          />
        </fieldset>
        <ActionBar>
          {creditsNotice || (error != null && <CreateError error={error} onRetry={create} />)}
          <Button size="lg" className="w-full" disabled={busy || outOfCredits || (form.ownVoice && accountLoading)} onClick={() => void create()}>
            {busy && <Loader2 className="size-5 animate-spin" />} {busy ? t("creating") : t("createSong")}
          </Button>
          {billingEnabled && billing && !outOfCredits && (
            <p className="text-center text-[13px] text-muted">
              {billing.unlimited ? t("unlimitedPro") : t(billing.songCredits === 1 ? "usesCreditOne" : "usesCreditMany", { cost: billing.songCost, credits: billing.songCredits })}
            </p>
          )}
        </ActionBar>
      </Page>
    );
  }

  const kind = readsAs(form);
  const thin = form.thoughts.trim().length > 0 && form.thoughts.trim().length < 3;
  const tooLong = kind === "thought" && form.thoughts.trim().length > LIMITS.thoughtsMax;
  const hasLyrics = kind === "lyrics" && form.thoughts.trim().length > 0;
  return (
    <Page>
      <CreateKindSwitch value="music" />
      <StepHeader
        titleRef={title}
        step={1}
        compact
        title={t("ideaTitle")}
        badge={
          billingEnabled && billing && !outOfCredits ? (
            <p className="text-[13px] text-muted">
              {billing.unlimited ? t("proUnlimited") : t(billing.songCredits === 1 ? "freeLeftOne" : "freeLeftMany", { count: billing.songCredits })}
            </p>
          ) : undefined
        }
      />
      {creditsNotice && <div className="mb-6">{creditsNotice}</div>}
      <IdeaStep
        form={form}
        onChange={patch}
        onDictating={setDictating}
        actions={<IdeaActions id={ideaId} canStartNew={!dictating} onNew={startNew} />}
        saveNote={<SaveNote id={ideaId} className="mt-2 px-1" />}
        understood={<ReadingNote reading={readingOf(form)} busy={reader.reading} setFor={form.chosen.includes("mood") || form.chosen.includes("style") ? null : "song"} />}
      />
      {kind === "lyrics" ? (
        <ActionBar>
          {tidyError != null && <InlineError error={tidyError} />}
          <Button size="lg" className="w-full" disabled={!hasLyrics || dictating || tidying} onClick={() => void songFromLyrics()}>
            {tidying ? (
              <>
                <Loader2 className="size-5 animate-spin" /> {t("ordering")}
              </>
            ) : (
              <>
                <Music className="size-5" /> {t("makeFromLyrics")}
              </>
            )}
          </Button>
          <Button variant="ghost" className="w-full" disabled={!hasLyrics || dictating || tidying} onClick={shayariFromLyrics}>
            <Feather className="size-4" /> {t("makeShayari")}
          </Button>
        </ActionBar>
      ) : (
        <ActionBar>
          {thin && <p className="text-center text-[13px] text-muted">{t("thin")}</p>}
          {tooLong && <p className="text-center text-[13px] text-muted">{t("tooLong", { count: count(LIMITS.thoughtsMax) })}</p>}
          <Button size="lg" className="w-full" disabled={!canSuggest(form) || dictating || understanding} onClick={() => void writeForMe()}>
            {understanding ? (
              <>
                <Loader2 className="size-5 animate-spin" /> {tp("understanding")}
              </>
            ) : (
              t("writeForMe")
            )}
          </Button>
          <Button variant="ghost" className="w-full" disabled={dictating} onClick={() => edit("own")}>
            {t("illWriteOwn")}
          </Button>
        </ActionBar>
      )}
    </Page>
  );
}

function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx("mx-auto animate-fade-up", wide ? "max-w-3xl lg:max-w-5xl" : "max-w-3xl")}>{children}</div>;
}

/** The suggestion inputs saved in `askedFor`, or null when there are none. */
function parsePrompt(askedFor: string | null): Record<string, unknown> | null {
  if (!askedFor) return null;
  try {
    const p: unknown = JSON.parse(askedFor);
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Why the song wasn't created. */
function CreateError({ error, onRetry }: { error: unknown; onRetry: () => unknown }) {
  const t = useT("createScreen");
  if (isApiError(error, "no_voice_recording"))
    return (
      <Notice tone="warn">
        <p className="font-semibold">{t("noVoiceTitle")}</p>
        <p className="text-muted">{t("noVoiceBody")}</p>
        <Link href="/app/voice-test" className="inline-flex min-h-11 items-center font-semibold text-accent hover:underline">
          {t("takeVoiceTest")}
        </Link>
      </Notice>
    );
  if (isApiError(error, "ai_refused"))
    return (
      <Notice tone="error">
        <p className="font-semibold">{t("tryDifferent")}</p>
        <p className="text-muted">{errorMessage(error)}</p>
      </Notice>
    );
  return <InlineError error={error} onRetry={isApiError(error, "validation_error") ? undefined : onRetry} />;
}
