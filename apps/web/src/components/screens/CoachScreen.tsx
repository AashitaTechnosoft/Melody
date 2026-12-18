"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Circle, Ear, Flame, Loader2, Mic, MicOff, Play, RefreshCw, Repeat, Target, Waves, Wind } from "lucide-react";
import { midiToName, type Exercise, type ExerciseKind } from "@songmate/shared";
import { api, isApiError } from "@/lib/api";
import { keys, useMe, usePlan, useSongs, useTakes } from "@/lib/data";
import { invalidate, peekQuery, setQueryData } from "@/lib/query";
import { ErrorState, InlineError } from "@/components/ApiState";
import { playNote } from "@/lib/audio/synth";
import { useMicPitch } from "@/lib/audio/useMicPitch";
import type { PitchFrame } from "@/lib/audio/mic";
import { PitchMeter } from "@/components/PitchMeter";
import { ListGroup, ListSkeleton } from "@/components/songs/SongRows";
import { PitchLaneArt } from "@/components/site/art";
import { Button, Card, LinkButton, Notice, PageHeader, SectionTitle, Skeleton, cx } from "@/components/ui";
import { VoiceTestCard } from "@/components/voice/VoiceTestCard";
import { useT } from "@/lib/i18n";

const KIND = {
  warmup: { label: "warmup", icon: Flame },
  range: { label: "range", icon: Waves },
  pitch: { label: "pitch", icon: Ear },
  breath: { label: "breath", icon: Wind },
  "tricky-spot": { label: "trickySpot", icon: Target },
} as const satisfies Record<ExerciseKind, { label: string; icon: typeof Mic }>;

const HOLD_MS = 2000;
const TOL = 50;

/** PATCH /api/exercises/:id with an optimistic update; reverts if the server says no. */
async function setDone(id: string, done: boolean) {
  const before = peekQuery<Exercise[]>(keys.plan);
  setQueryData<Exercise[]>(keys.plan, (prev) => prev?.map((e) => (e.id === id ? { ...e, done } : e)));
  try {
    const saved = await api.setExerciseDone(id, done);
    setQueryData<Exercise[]>(keys.plan, (prev) => prev?.map((e) => (e.id === id ? saved : e)));
    invalidate(keys.me); // streaks can change
  } catch (err) {
    if (before) setQueryData<Exercise[]>(keys.plan, before);
    throw err;
  }
}

export function CoachScreen() {
  const t = useT("coachScreen");
  const me = useMe();
  const profile = me.data?.voiceProfile ?? null;
  // The plan needs a voice profile (the API answers 409 no_voice_profile without one), so
  // only ask for it once /api/me says there is a profile.
  const planQ = usePlan(profile != null);
  const planLoading = planQ.loading || me.loading;
  const planError = planQ.error ?? (me.data ? undefined : me.error);
  const takesQ = useTakes();
  const songsQ = useSongs();
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const plan = useMemo(() => planQ.data ?? [], [planQ.data]);
  const done = plan.filter((e) => e.done).length;
  const minutes = plan.reduce((a, e) => a + e.minutes, 0);
  const pitchEx = plan.find((e) => e.kind === "pitch");

  const toggle = async (ex: Exercise) => {
    setActionError(null);
    try {
      await setDone(ex.id, !ex.done);
    } catch (err) {
      setActionError(err);
    }
  };

  // GET /api/coach/plan?refresh=1 rebuilds today's plan from the latest takes.
  const refresh = async () => {
    setRefreshing(true);
    setActionError(null);
    try {
      setQueryData<Exercise[]>(keys.plan, await api.getPlan(true));
    } catch (err) {
      setActionError(err);
    } finally {
      setRefreshing(false);
    }
  };

  const tricky = useMemo(() => {
    const takes = takesQ.data ?? [];
    const songs = songsQ.data ?? [];
    const seen = new Set<string>();
    const out: { songId: string; lineId: string; text: string; title: string; choice: string }[] = [];
    for (const t of takes.slice(0, 6)) {
      const song = songs.find((s) => s.id === t.songId);
      if (!song || !t.score) continue;
      for (const lid of t.score.trickySpots) {
        const line = song.lines.find((l) => l.id === lid);
        if (!line || seen.has(lid)) continue;
        seen.add(lid);
        out.push({ songId: song.id, lineId: lid, text: line.text, title: song.title, choice: t.choice });
      }
    }
    return out.slice(0, 4);
  }, [takesQ.data, songsQ.data]);

  const header = (
    <PageHeader
      title={t("title")}
      action={
        planQ.data && (
          <Button variant="secondary" className="self-start sm:self-auto" onClick={() => void refresh()} disabled={refreshing || planLoading}>
            {refreshing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />} {t("refresh")}
          </Button>
        )
      }
    />
  );

  if ((me.data && !profile) || isApiError(planQ.error, "no_voice_profile")) {
    return (
      <div className="animate-fade-up mx-auto max-w-3xl">
        {header}
        <VoiceTestCard title={t("findVoiceFirst")} />
      </div>
    );
  }
  if (planError && !planQ.data) {
    return (
      <div className="animate-fade-up mx-auto max-w-3xl">
        {header}
        <ErrorState error={planError} onRetry={() => Promise.all([me.reload(), planQ.reload()])} title={t("planFailed")} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up mx-auto max-w-3xl space-y-10">
      <div>
        {header}
        {plan.length > 0 && (
          <Card className="mb-5 overflow-hidden p-5 sm:p-6">
            <div className="motion-always" aria-hidden>
              <PitchLaneArt />
            </div>
            <div className="mt-4 flex items-baseline justify-between gap-4">
              <p className="text-2xl font-bold tracking-[-0.03em] tabular-nums sm:text-[1.75rem]">
                {t("doneOf", { done, total: plan.length })}
              </p>
              <p className="shrink-0 text-sm text-muted tabular-nums">{t("minutes", { count: minutes })}</p>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${(done / plan.length) * 100}%` }} />
            </div>
          </Card>
        )}
        {actionError != null && <InlineError error={actionError} className="mb-5" />}
        {planLoading ? (
          <ListSkeleton />
        ) : plan.length === 0 ? (
          <p className="text-muted">{t("noExercises")}</p>
        ) : (
          <ListGroup>
            {plan.map((e) => (
              <ExerciseRow key={e.id} ex={e} onToggle={() => void toggle(e)} />
            ))}
          </ListGroup>
        )}
        {done === plan.length && plan.length > 0 && (
          <Notice className="mt-4">
            <span className="font-semibold">{t("allDone")}</span> {t("comeBack")}
          </Notice>
        )}
      </div>

      <PitchMatch
        comfortLow={profile?.comfortLowMidi ?? 52}
        comfortHigh={profile?.comfortHighMidi ?? 64}
        onPass={() => {
          if (pitchEx && !pitchEx.done) void toggle(pitchEx);
        }}
      />

      <section>
        <SectionTitle title={t("trickySpots")} />
        {takesQ.error != null || songsQ.error != null ? (
          <InlineError error={takesQ.error ?? songsQ.error} onRetry={() => Promise.all([takesQ.reload(), songsQ.reload()])} />
        ) : takesQ.loading || songsQ.loading ? (
          <Skeleton className="h-32 rounded-[24px]" />
        ) : tricky.length === 0 ? (
          <p className="text-muted">{t("noTricky")}</p>
        ) : (
          <ListGroup>
            {tricky.map((spot) => (
              <li key={spot.lineId} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-6">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-muted">{spot.title}</p>
                  <p className="mt-0.5 font-semibold">“{spot.text}”</p>
                </div>
                <LinkButton href={`/app/songs/${spot.songId}/sing?part=${spot.choice}&line=${spot.lineId}&tempo=0.85`} variant="secondary" className="self-start sm:self-center">
                  <Repeat className="size-4" aria-hidden /> {t("practiseLine")}
                </LinkButton>
              </li>
            ))}
          </ListGroup>
        )}
      </section>
    </div>
  );
}

function ExerciseRow({ ex, onToggle }: { ex: Exercise; onToggle: () => void }) {
  const t = useT("coachScreen");
  const k = KIND[ex.kind];
  const Icon = k.icon;
  return (
    <li className="flex items-start gap-4 py-4 pr-2 pl-4">
      <Icon className={cx("mt-0.5 size-5 shrink-0", ex.done ? "text-faint" : "text-accent")} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={cx("text-base font-bold tracking-[-0.01em]", ex.done && "text-muted line-through decoration-faint")}>{ex.title}</p>
        <p className="text-sm text-muted tabular-nums">
          {t("kindMinutes", { kind: t(k.label), count: ex.minutes })}
        </p>
        {!ex.done && <p className="mt-1.5 text-[15px] leading-relaxed">{ex.description}</p>}
        {ex.kind === "tricky-spot" && ex.songId && ex.lineId && !ex.done && (
          <Link href={`/app/songs/${ex.songId}/sing?line=${ex.lineId}&tempo=0.85`} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[15px] font-semibold text-accent hover:underline">
            <Play className="size-4" aria-hidden /> {t("practiseStudio")}
          </Link>
        )}
        {ex.kind === "pitch" && !ex.done && <p className="mt-1.5 text-sm text-muted">{t("useMatch")}</p>}
      </div>
      <button
        type="button"
        onClick={onToggle}
        aria-label={t(ex.done ? "markNotDone" : "markDone", { title: ex.title })}
        aria-pressed={!!ex.done}
        className="-mt-2.5 grid size-11 shrink-0 place-items-center rounded-full transition-colors duration-150 hover:bg-fg/5 focus-visible:outline-2 focus-visible:outline-accent"
      >
        {ex.done ? <CheckCircle2 className="size-6 text-success" aria-hidden /> : <Circle className="size-6 text-faint" aria-hidden />}
      </button>
    </li>
  );
}

/** Real pitch-match exercise: hear a note, hold it within ±50¢ for 2 s. */
function PitchMatch({ comfortLow, comfortHigh, onPass }: { comfortLow: number; comfortHigh: number; onPass: () => void }) {
  const tx = useT("coachScreen");
  const [target, setTarget] = useState<number | null>(null);
  const [held, setHeld] = useState(0);
  const [passed, setPassed] = useState(0);
  const [success, setSuccess] = useState(false);
  const targetRef = useRef<number | null>(null);
  const holdStart = useRef<number | null>(null);
  const successRef = useRef(false);
  const onPassRef = useRef(onPass);
  useEffect(() => {
    onPassRef.current = onPass;
  }, [onPass]);

  const onFrame = (f: PitchFrame) => {
    const t = targetRef.current;
    if (t == null || successRef.current) return;
    const now = performance.now();
    if (f.midi == null) {
      holdStart.current = null;
      setHeld(0);
      return;
    }
    const folded = f.midi + 12 * Math.round((t - f.midi) / 12);
    if (Math.abs(folded - t) * 100 <= TOL) {
      holdStart.current ??= now;
      const h = now - holdStart.current;
      setHeld(Math.min(1, h / HOLD_MS));
      if (h >= HOLD_MS) {
        successRef.current = true;
        setSuccess(true);
        setPassed((p) => p + 1);
        onPassRef.current();
      }
    } else {
      holdStart.current = null;
      setHeld(0);
    }
  };
  const mic = useMicPitch(onFrame);

  const newTarget = async () => {
    const lo = Math.min(comfortLow, comfortHigh - 2);
    const hi = Math.max(comfortHigh, lo + 2);
    let next = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (next === targetRef.current) next = next + 2 > hi ? next - 2 : next + 2;
    targetRef.current = next;
    successRef.current = false;
    holdStart.current = null;
    setTarget(next);
    setHeld(0);
    setSuccess(false);
    await playNote(next, 1.4);
    if (!mic.listening) await mic.start();
  };

  const midi = mic.frame.midi;
  const folded = midi != null && target != null ? midi + 12 * Math.round((target - midi) / 12) : null;
  const cents = folded != null && target != null ? Math.round((folded - target) * 100) : null;

  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-xl font-bold tracking-[-0.02em]">{tx("matchNote")}</h2>
        {passed > 0 && (
          <span className="flex items-center gap-1 text-xs font-medium text-success">
            <Check className="size-3.5" /> <span className="tabular-nums">{tx("matched", { count: passed })}</span>
          </span>
        )}
      </div>
      <p className="text-muted">{tx("matchHint")}</p>

      {mic.error && (
        <Notice tone="error" className="mt-4">
          {mic.error}
        </Notice>
      )}

      <div className="mt-4 flex flex-col items-center">
        <PitchMeter
          note={target == null ? null : midiToName(target)}
          cents={target == null ? null : cents}
          size={280}
          caption={
            target == null
              ? tx("pressStart")
              : success
                ? tx("nailedIt")
                : midi == null
                  ? tx("singNote")
                  : tx("youreSinging", { note: midiToName(Math.round(midi)) })
          }
        />
        <div className="mt-4 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.round(held * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={tx("holdProgress")}>
          <div className={cx("h-full rounded-full transition-[width] duration-75", success ? "bg-success" : "bg-accent")} style={{ width: `${(success ? 1 : held) * 100}%` }} />
        </div>
        <p className="mt-2 text-sm text-muted tabular-nums">{success ? tx("heldDone") : tx("holdTime", { held: ((held * HOLD_MS) / 1000).toFixed(1) })}</p>
      </div>

      <div className="mx-auto mt-5 flex max-w-sm flex-wrap gap-2">
        {target == null ? (
          <Button className="flex-1" onClick={() => void newTarget()} disabled={mic.status === "starting"}>
            {tx("start")}
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={() => void playNote(target, 1.4)}>
              <Play className="size-4" /> {tx("hearAgain")}
            </Button>
            <Button className="flex-1" onClick={() => void newTarget()}>
              {success ? tx("nextNote") : tx("newNote")}
            </Button>
            {mic.listening && (
              <Button variant="ghost" onClick={mic.stop} aria-label={tx("stopMic")}>
                <MicOff className="size-4" />
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
