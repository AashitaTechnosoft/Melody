"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Headphones, Loader2, Mic, MicOff, Turtle, X } from "lucide-react";
import { isUserLine, midiToName, transposeKey, wordTimings, type Exercise, type LyricLine, type PitchSample, type SingChoice, type Song } from "@songmate/shared";
import { api, errorMessage } from "@/lib/api";
import { afterTake, keys, useMe } from "@/lib/data";
import { invalidate, peekQuery, setQueryData } from "@/lib/query";
import { localPrefs, useLocalPrefs } from "@/lib/store";
import { recordings } from "@/lib/recordings";
import { SongPlayer, type StemsStatus } from "@/lib/audio/synth";
import { useMicPitch } from "@/lib/audio/useMicPitch";
import type { PitchFrame } from "@/lib/audio/mic";
import { defaultChoice, isCatalog, songHref, songSubtitle, suggestedTranspose } from "@/lib/songs";
import { singVersions } from "@/lib/versions";
import { WithSong } from "@/components/WithSong";
import { Card, Notice, PageSkeleton, Segmented, cx } from "@/components/ui";
import { choicesFor, isTimed, parseChoice, parseShift, songLength } from "@/components/sing/key";
import { drawLane, laneSpan, pitchStatus, type LaneWord, type TracePoint, type TraceStatus } from "@/components/sing/pitchLane";
import { StudioControls, StudioTransport } from "@/components/sing/StudioControls";
import { StudioLyrics } from "@/components/sing/StudioLyrics";
import { backgroundOf } from "@/components/songs/SongPhotos";
import { c as tc } from "@/lib/theme";

const LEAD_IN_MS = 700;
/** Speed of the one-tap Slow button: the slowest the player goes. */
const SLOW_TEMPO = 0.75;
/** Mic readings arrive about this long after the sound (window + smoothing), as on mobile. */
const MIC_LATENCY_MS = 70;
const STATUS_TEXT = { ok: tc.success, near: tc.warning, off: tc.danger } as const;
/** The message over the stage. On short phones it is tighter, and a very long one scrolls inside itself. */
const MESSAGE = "mb-3 shrink-0 max-lg:[@media(max-height:719px)]:mb-2 max-lg:[@media(max-height:719px)]:max-h-32 max-lg:[@media(max-height:719px)]:overflow-y-auto max-lg:[@media(max-height:719px)]:py-2";
const CHOICE_SHORT: Record<SingChoice, string> = { male: "Male", female: "Female", both: "Both", solo: "Solo" };

export function SingStudioScreen({ id, part, line, tempo, transpose }: { id: string; part?: string; line?: string; tempo?: string; transpose?: string }) {
  const me = useMe();
  // Next keeps the page alive (hidden) after leaving it. Coming back is a new session, not the old take.
  const [session, setSession] = useState(0);
  useLayoutEffect(() => () => setSession((n) => n + 1), []);
  return (
    <WithSong id={id}>
      {(song) => {
        const choice = parseChoice(song, part);
        const shift = parseShift(transpose);
        // The default part and key come from the voice profile, so wait for it unless the link names both.
        if ((choice === undefined || shift === undefined) && me.loading) return <PageSkeleton />;
        const profile = me.data?.voiceProfile ?? null;
        const speed = Number(tempo);
        return (
          <Studio
            // Another version of the same song is another session: its own key, part and recording.
            key={[session, song.id, part, line, tempo, transpose].join("|")}
            song={song}
            initialChoice={choice ?? defaultChoice(song, profile)}
            initialLoopLine={song.lines.some((l) => l.id === line && isTimed(l)) ? line : undefined}
            initialTranspose={shift}
            initialTempo={tempo && speed > 0 ? Math.max(0.75, Math.min(1.25, speed)) : undefined}
          />
        );
      }}
    </WithSong>
  );
}

function Studio({
  song,
  initialChoice,
  initialLoopLine,
  initialTempo,
  initialTranspose,
}: {
  song: Song;
  initialChoice: SingChoice;
  initialLoopLine?: string;
  initialTempo?: number;
  /** An explicit key (e.g. a catalog version): wins over the remembered and the suggested one. */
  initialTranspose?: number;
}) {
  const router = useRouter();
  const profile = useMe().data?.voiceProfile ?? null;
  const { transposeBySong } = useLocalPrefs();
  const [choice, setChoice] = useState<SingChoice>(initialChoice);
  // Key: the link's, else the one remembered for this song, else one that suits the voice.
  const [transpose, setTranspose] = useState(() => initialTranspose ?? transposeBySong[song.id] ?? suggestedTranspose(song, choice, profile));
  /** The user moved the key themselves. */
  const [keyTouched, setKeyTouched] = useState(false);
  const [tempo, setTempo] = useState(initialTempo ?? 1);
  const slow = tempo < SLOW_TEMPO + 0.001;
  /** The speed to go back to when Slow is tapped off. */
  const beforeSlowRef = useRef(slow ? 1 : tempo);
  const [guideOwn, setGuideOwn] = useState(false);
  const [click, setClick] = useState(false);
  const [loopLineId, setLoopLineId] = useState<string | null>(initialLoopLine ?? null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(() => {
    const l = song.lines.find((x) => x.id === initialLoopLine);
    return l ? Math.max(0, l.startMs - LEAD_IN_MS) : 0;
  });
  const [showPhones, setShowPhones] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [useStems, setUseStems] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const hasAudio = Boolean(song.audio?.instrumental);
  const duration = songLength(song);
  const timed = song.lines.some(isTimed);

  const playerRef = useRef<SongPlayer | null>(null);
  const posRef = useRef(pos);
  const samplesRef = useRef<PitchSample[]>([]);
  const traceRef = useRef<TracePoint[]>([]);
  const maxPosRef = useRef(0);
  const hereRef = useRef(true);
  const playRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const finishRef = useRef<(auto: boolean) => void>(() => {});

  const loopLine = useMemo(() => song.lines.find((l) => l.id === loopLineId) ?? null, [song.lines, loopLineId]);
  const loopRange = useMemo<[number, number] | null>(() => (loopLine ? [Math.max(0, loopLine.startMs - LEAD_IN_MS), loopLine.endMs + 150] : null), [loopLine]);

  /** The user's target notes (untransposed) in time order. */
  const userNotes = useMemo(
    () => song.lines.filter((l) => isUserLine(l.part, choice)).flatMap((l) => l.notes.map((n) => ({ ...n, part: l.part }))),
    [song.lines, choice],
  );
  const partnerNotes = useMemo(
    () => song.lines.filter((l) => !isUserLine(l.part, choice)).flatMap((l) => l.notes.map((n) => ({ ...n, part: l.part }))),
    [song.lines, choice],
  );
  const words = useMemo<LaneWord[]>(
    () => song.lines.filter(isTimed).flatMap((l) => wordTimings(l).map((w, i) => ({ ...w, part: l.part, mine: isUserLine(l.part, choice), first: i === 0 }))),
    [song.lines, choice],
  );
  const span = useMemo(() => laneSpan(userNotes.length ? userNotes : partnerNotes), [userNotes, partnerNotes]);

  const transposeRef = useRef(transpose);
  const tempoRef = useRef(tempo);
  useEffect(() => {
    transposeRef.current = transpose;
    tempoRef.current = tempo;
  }, [transpose, tempo]);

  const targetAt = useCallback(
    (t: number) => {
      const n = userNotes.find((x) => t >= x.startMs && t < x.startMs + x.durMs);
      return n ? n.midi + transposeRef.current : null;
    },
    [userNotes],
  );

  // ---- mic → samples + trace ----
  const onFrame = useCallback(
    (f: PitchFrame) => {
      const p = playerRef.current;
      if (!p?.playing) return;
      const t = p.positionMs - MIC_LATENCY_MS * tempoRef.current;
      if (t < 0) return;
      samplesRef.current.push({ tMs: Math.round(t), hz: f.hz });
      if (f.midi == null) return;
      const target = targetAt(t);
      const ref = target ?? (span.lo + span.hi) / 2 + transposeRef.current;
      const folded = f.midi + 12 * Math.round((ref - f.midi) / 12);
      const status: TraceStatus = target == null ? "free" : pitchStatus((folded - target) * 100);
      const tr = traceRef.current;
      tr.push({ t, midi: folded, status });
      if (tr.length > 600) tr.splice(0, tr.length - 600);
    },
    [targetAt, span],
  );
  const mic = useMicPitch(onFrame);

  const [stemsStatus, setStemsStatus] = useState<StemsStatus>("none");
  /** The band failed to load and has not come back yet (a new try may be under way). */
  const [bandTrouble, setBandTrouble] = useState(false);
  const [bandNoteClosed, setBandNoteClosed] = useState(false);
  const syncBand = (p: SongPlayer) => {
    if (playerRef.current !== p) return;
    // Once the original recording fails, the player gives up on the band and reports "none".
    const status = hasAudio && !p.hasStems ? "failed" : p.stemsStatus;
    setStemsStatus(status);
    if (status === "failed") setBandTrouble(true);
    else if (status === "ready") {
      setBandTrouble(false);
      setBandNoteClosed(false);
    }
  };
  const newPlayer = (preferStems: boolean) => {
    const p: SongPlayer = new SongPlayer(
      song,
      { choice, transpose, tempo, guideOwn, click, preferStems },
      async (tr, te) => (await api.audioVariant(song.id, tr, te)).audio,
      () => syncBand(p),
    );
    return p;
  };
  const getPlayer = () => {
    if (!playerRef.current) playerRef.current = newPlayer(useStems);
    return playerRef.current;
  };

  // Start downloading the generated stems (in the suggested key) right away so the first play is quick.
  useEffect(() => {
    if (!hasAudio) return;
    if (!playerRef.current) playerRef.current = newPlayer(true);
    playerRef.current.preload();
    // Only on mount: later option changes go through updatePlayer().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- canvas ----
  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (canvas) drawLane(canvas, { t, transpose: transposeRef.current, span, userNotes, partnerNotes, words, loop: loopRange, trace: traceRef.current });
    },
    [span, userNotes, partnerNotes, words, loopRange],
  );

  // ---- animation loop: clock, loop wrap, auto-finish, redraw ----
  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    const tick = (now: number) => {
      const p = playerRef.current;
      if (p?.playing) {
        const t = p.positionMs;
        posRef.current = t;
        maxPosRef.current = Math.max(maxPosRef.current, t);
        if (t >= p.endMs) {
          if (loopRange) {
            traceRef.current = [];
            void p.play(loopRange[0], loopRange[1]);
          } else {
            finishRef.current(true);
          }
        }
      }
      draw(posRef.current);
      if (now - lastUi > 80) {
        lastUi = now;
        setPos(posRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [draw, loopRange]);

  // ---- active line + karaoke scroll ----
  // Moves on as soon as a line is over, so there is time to read the next one before it starts.
  const activeIdx = useMemo(() => {
    let last = -1;
    for (const [i, l] of song.lines.entries()) {
      if (!isTimed(l)) continue;
      last = i;
      const next = song.lines.slice(i + 1).find(isTimed);
      if (!next) break;
      if (pos < Math.min(l.endMs + 150, next.startMs - 250)) return i;
    }
    return last;
  }, [pos, song.lines]);

  // ---- recording ----
  const startRecorder = () => {
    const stream = mic.getStream();
    if (!stream || typeof MediaRecorder === "undefined") return;
    if (recorderRef.current) {
      if (recorderRef.current.state === "paused") recorderRef.current.resume();
      return;
    }
    try {
      const rec = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 });
      chunksRef.current = [];
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      rec.start(1000);
      recorderRef.current = rec;
    } catch {
      // Recording is optional; scoring still works from live pitch.
    }
  };
  const stopRecorder = (): Promise<string | null> =>
    new Promise((resolve) => {
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (!rec || rec.state === "inactive") return resolve(null);
      const timeout = setTimeout(() => resolve(null), 1500);
      rec.onstop = () => {
        clearTimeout(timeout);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        resolve(blob.size ? URL.createObjectURL(blob) : null);
      };
      rec.stop();
    });
  const discardRecorder = () => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    chunksRef.current = [];
    if (rec && rec.state !== "inactive") {
      rec.onstop = null;
      rec.stop();
    }
  };

  // ---- transport ----
  const play = async () => {
    setNotice(null);
    setWaiting(true);
    if (!mic.listening) await mic.start();
    if (!hereRef.current) return; // left while the browser asked for the microphone
    const p = getPlayer();
    let from = posRef.current;
    let to = duration;
    if (loopRange) {
      if (from < loopRange[0] || from >= loopRange[1]) from = loopRange[0];
      to = loopRange[1];
    } else if (from >= duration - 100) from = 0;
    try {
      await p.play(from, to);
    } catch {
      setNotice("Your browser blocked audio playback. Tap play again.");
      return;
    } finally {
      setWaiting(false);
    }
    startRecorder();
    setPlaying(true);
  };
  const pause = () => {
    playerRef.current?.pause();
    if (recorderRef.current?.state === "recording") recorderRef.current.pause();
    setPlaying(false);
  };
  const seek = (ms: number) => {
    posRef.current = ms;
    setPos(ms);
    traceRef.current = [];
    const p = playerRef.current;
    if (p) void p.seek(ms, loopRange ? loopRange[1] : duration);
  };
  const restart = () => {
    samplesRef.current = [];
    traceRef.current = [];
    maxPosRef.current = 0;
    discardRecorder();
    const start = loopRange ? loopRange[0] : 0;
    seek(start);
    if (playing) startRecorder();
  };

  const updatePlayer = (patch: Partial<{ transpose: number; tempo: number; guideOwn: boolean; click: boolean; choice: SingChoice; preferStems: boolean }>) => {
    const p = playerRef.current;
    if (!p) return;
    void p.update(patch);
    syncBand(p);
  };
  /** Loads the band again with a fresh player, since one that failed won't always ask the server twice. */
  const retryBand = async () => {
    const old = playerRef.current;
    const wasPlaying = !!old?.playing;
    const at = old ? old.positionMs : posRef.current;
    const end = old ? old.endMs : duration;
    old?.dispose();
    const p = newPlayer(true);
    playerRef.current = p;
    setStemsStatus("loading");
    if (!wasPlaying) {
      void p.seek(at, end);
      p.preload();
      return;
    }
    setWaiting(true);
    try {
      await p.play(at, end);
    } catch {
      setPlaying(false);
    } finally {
      setWaiting(false);
    }
    if (!hereRef.current) p.dispose(); // left while it was loading
  };
  const changeRealBand = (v: boolean) => {
    setUseStems(v);
    if (v && bandTrouble) void retryBand();
    else updatePlayer({ preferStems: v });
  };

  const toggleLoop = () => {
    if (loopLineId) {
      setLoopLineId(null);
      const p = playerRef.current;
      if (p?.playing) void p.play(p.positionMs, duration);
      return;
    }
    const t = posRef.current;
    const current =
      song.lines.find((l) => isTimed(l) && t >= l.startMs - LEAD_IN_MS && t < l.endMs && isUserLine(l.part, choice)) ??
      song.lines.find((l) => isTimed(l) && l.startMs >= t && isUserLine(l.part, choice)) ??
      song.lines[Math.max(0, activeIdx)];
    if (!current || !isTimed(current)) return;
    setLoopLineId(current.id);
    const a = Math.max(0, current.startMs - LEAD_IN_MS);
    const b = current.endMs + 150;
    traceRef.current = [];
    const p = playerRef.current;
    if (p?.playing) void p.play(t >= a && t < b ? t : a, b);
    else seek(a);
  };

  const changeTempo = (v: number) => {
    setTempo(v);
    updatePlayer({ tempo: v });
  };
  const toggleSlow = () => {
    if (!slow) beforeSlowRef.current = tempo;
    changeTempo(slow ? beforeSlowRef.current : SLOW_TEMPO);
  };
  const changeTranspose = (n: number) => {
    setTranspose(n);
    setKeyTouched(true);
    updatePlayer({ transpose: n });
  };
  const changeChoice = (c: SingChoice) => {
    if (c === choice) return;
    setChoice(c);
    samplesRef.current = [];
    traceRef.current = [];
    // A key from the link or picked by hand stays; a suggested one follows the part.
    const shift = initialTranspose !== undefined || keyTouched ? transpose : suggestedTranspose(song, c, profile);
    setTranspose(shift);
    updatePlayer({ choice: c, transpose: shift });
  };

  const finish = async (auto: boolean) => {
    if (finishing) return;
    playerRef.current?.pause();
    setPlaying(false);
    const samples = samplesRef.current;
    const voiced = samples.filter((s) => s.hz != null).length;
    if (voiced < 8) {
      discardRecorder();
      setNotice(
        mic.error
          ? "We couldn't score this take because the microphone isn't available."
          : auto
            ? "The song finished, but we didn't hear any singing. Check your mic and try again."
            : "We didn't hear any singing yet. Sing along, then press Finish.",
      );
      if (auto) seek(loopRange ? loopRange[0] : 0);
      return;
    }
    setFinishing(true);
    setNotice(null);
    if (recorderRef.current?.state === "recording") recorderRef.current.pause();
    const durationMs = Math.round(Math.min(duration, maxPosRef.current));
    let take;
    try {
      // Samples are on the song timeline (ms from song start, tempo already undone by the player).
      take = await api.createTake({
        songId: song.id,
        choice,
        transpose: Math.max(-12, Math.min(12, Math.round(transpose))),
        samples: samples.slice(-90_000).map((s) => ({ tMs: Math.max(0, s.tMs), hz: s.hz != null && s.hz > 0 ? s.hz : null })),
        durationMs,
      });
    } catch (err) {
      // Keep the samples and the recording so the user can press Finish again.
      setNotice(`${errorMessage(err)} Your take is still here: press Finish to try again.`);
      setFinishing(false);
      return;
    }
    // Play the recording from this tab right away; upload it in the background (lib/recordings.ts).
    const url = await stopRecorder();
    if (url) {
      recordings.set(take.id, url);
      void recordings.upload(take.id).then((t) => t && afterTake(t));
    }
    mic.stop();
    afterTake(take);
    // A key that came with the link (a catalog version) is for that visit only. Remembering it would put the
    // next visit without one, possibly for another voice, in the wrong key.
    if (initialTranspose === undefined || (keyTouched && !isCatalog(song))) localPrefs.setTranspose(song.id, transpose);
    if (loopLine) {
      // Practising a line from the coach plan counts as doing that exercise.
      const plan = peekQuery<Exercise[]>(keys.plan) ?? [];
      const due = plan.filter((e) => e.lineId === loopLine.id && !e.done);
      if (due.length) {
        setQueryData<Exercise[]>(keys.plan, (prev) => prev?.map((e) => (due.some((d) => d.id === e.id) ? { ...e, done: true } : e)));
        void Promise.allSettled(due.map((e) => api.setExerciseDone(e.id, true))).then(() => invalidate(keys.plan));
      }
    }
    router.push(`/app/takes/${take.id}`);
  };
  useEffect(() => {
    finishRef.current = (auto) => void finish(auto);
  });

  // Space toggles play; cleanup on unmount.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement)?.closest("input,textarea,select,button")) return;
      e.preventDefault();
      playRef.current?.click();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    hereRef.current = true;
    return () => {
      hereRef.current = false;
      playerRef.current?.dispose();
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") rec.stop();
    };
  }, []);

  // ---- derived UI ----
  const heardAt = pos - MIC_LATENCY_MS * tempo;
  const liveMidi = mic.frame.midi;
  const liveNote = userNotes.find((x) => heardAt >= x.startMs && heardAt < x.startMs + x.durMs);
  const liveTarget = liveNote ? liveNote.midi + transpose : null;
  const liveFolded = liveMidi != null && liveTarget != null ? liveMidi + 12 * Math.round((liveTarget - liveMidi) / 12) : null;
  const liveCents = playing && liveFolded != null && liveTarget != null ? Math.round((liveFolded - liveTarget) * 100) : null;
  const live = liveCents == null ? null : pitchStatus(liveCents);
  const liveColor = live ? STATUS_TEXT[live] : tc.text;
  const waitMs = activeIdx >= 0 ? song.lines[activeIdx].startMs - pos : 0;
  const countdown = waitMs > 0 ? Math.ceil(waitMs / 1000 / tempo) : null;
  const choices = choicesFor(song);
  const shifted = transpose !== 0 || tempo !== 1;
  const bandStatus = hasAudio && useStems ? stemsStatus : "none";
  const keyName = transposeKey(song.key, transpose);
  const synthKey = transpose !== 0 ? ` in ${keyName || "the new key"}` : "";
  const bandNote =
    !bandTrouble || bandStatus === "none" || bandStatus === "ready"
      ? null
      : bandStatus === "loading"
        ? `A simple synth plays${synthKey} while we try to load the real band.`
        : `The real band didn't load${transpose !== 0 && tempo !== 1 ? " in this key and speed" : transpose !== 0 ? " in this key" : tempo !== 1 ? " at this speed" : ""}. A simple synth plays${synthKey} instead.`;
  const version = isCatalog(song) && !song.isDuet ? singVersions(song).find((v) => v.transpose === transpose)?.label : undefined;
  const subtitle = [songSubtitle(song), version, loopLine && "Looping"].filter(Boolean).join(" · ");
  // The photo behind the lyrics, dimmed: the stage is always dark.
  const background = backgroundOf(song);

  return (
    // No entrance animation here: its transform would pin the fixed transport to this box instead of the screen.
    <div className="-mt-2 pb-28 max-lg:[@media(max-height:719px)]:-mt-4 lg:pb-0">
      {/* On phones the top part ends above the fixed transport: when it runs out of room the pitch lane gives way first, then the coming lines. */}
      <div className="flex flex-col max-lg:max-h-[max(30rem,calc(100dvh-11.75rem-max(0.5rem,env(safe-area-inset-bottom))))] max-lg:[@media(max-height:719px)]:max-h-[max(30rem,calc(100dvh-7.75rem-max(0.5rem,env(safe-area-inset-bottom))))]">
        <div className="mb-4 flex shrink-0 flex-col gap-3 max-lg:[@media(max-height:719px)]:mb-2 max-lg:[@media(max-height:719px)]:gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <Link href={songHref(song)} className="-ml-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg" aria-label="Back to song">
              <ChevronLeft className="size-6" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{song.title}</h1>
              <p className="truncate text-sm text-muted">{subtitle}</p>
            </div>
          </div>
          {choices.length > 1 && (
            <div className="sm:w-72">
              <Segmented label="I'm singing" options={choices.map((value) => ({ value, label: CHOICE_SHORT[value] }))} value={choice} onChange={changeChoice} />
            </div>
          )}
        </div>

        {/* One message at a time, the most pressing first, so they can't push the lyrics off a small screen. */}
        {notice ? (
          <Notice tone="warn" className={MESSAGE}>
            {notice}
          </Notice>
        ) : mic.error ? (
          <Notice tone="error" className={MESSAGE}>
            {mic.error} You can sing along, but we can&apos;t score it.
          </Notice>
        ) : bandNote && !bandNoteClosed ? (
          <Notice tone="warn" className={MESSAGE}>
            <div className="flex items-start">
              <span className="flex-1">{bandNote}</span>
              <button type="button" onClick={() => setBandNoteClosed(true)} aria-label="Dismiss" className="-my-2 -mr-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-fg">
                <X className="size-4" />
              </button>
            </div>
          </Notice>
        ) : showPhones ? (
          <div className="mb-3 flex shrink-0 items-center gap-2.5 text-[13px] text-muted max-lg:[@media(max-height:719px)]:mb-2 sm:text-sm">
            <Headphones className="size-4 shrink-0" />
            <span className="flex-1">
              <span className="font-semibold text-fg">Wear headphones</span> so the mic only hears you.
            </span>
            <button type="button" onClick={() => setShowPhones(false)} aria-label="Dismiss" className="-mr-3 grid size-11 place-items-center rounded-full transition-colors hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        {/* The stage is always dark: <canvas> draws with fixed colours */}
        <Card data-theme="dark" className="relative mb-3 flex min-h-62 flex-col overflow-hidden">
          <div className="relative h-52 min-h-28 shrink-[100] border-b border-line sm:h-56">
            <canvas ref={canvasRef} className="absolute inset-0 block size-full" aria-label="Live pitch: target notes and your voice" role="img" />
            <div className="pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-full bg-bg/80 px-3 py-1.5 text-sm font-semibold tabular-nums" style={{ color: liveColor }}>
              {mic.listening ? <Mic className="size-3.5" /> : <MicOff className="size-3.5 text-faint" />}
              {liveMidi != null ? midiToName(liveMidi) : "–"}
              {live && <span className="font-medium">{live === "ok" ? "on pitch" : `${liveCents! > 0 ? "+" : ""}${liveCents}¢`}</span>}
            </div>
            {/* In the empty strip above the notes; leaves room for the live pitch on the right. */}
            <div className="absolute top-0.5 left-1 flex max-w-[calc(100%-8.75rem)] items-center">
              <button type="button" aria-pressed={slow} onClick={toggleSlow} disabled={finishing} title={slow ? "Back to your speed" : "Slow the song to 75%"} className="group grid h-12 shrink-0 place-items-center px-1.5 disabled:opacity-40">
                <span className={cx("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors duration-150", slow ? "bg-accent text-accent-ink" : "bg-bg/80 text-fg group-hover:bg-bg")}>
                  <Turtle className="size-4" /> Slow
                </span>
              </button>
              <div role="status" className="pointer-events-none min-w-0 text-xs font-medium">
                {bandStatus === "loading" && (shifted || bandTrouble) ? (
                  <span className="flex items-center gap-1.5 rounded-full bg-bg/80 px-2.5 py-1.5">
                    <Loader2 className="size-3.5 shrink-0 animate-spin" /> <span className="sr-only">Loading the real band</span><span aria-hidden className="truncate">Loading…</span>
                  </span>
                ) : bandStatus === "failed" ? (
                  <span className="block truncate rounded-full bg-bg/80 px-2 py-1.5 text-muted">Simple synth</span>
                ) : null}
              </div>
            </div>
          </div>
          <div className="relative isolate">
            {background && (
              <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
                {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                <img src={background} alt="" className="size-full object-cover" />
                <div className="absolute inset-0 bg-black/65" />
              </div>
            )}
          <StudioLyrics
            song={song}
            choice={choice}
            pos={pos}
            activeIdx={activeIdx}
            countdown={countdown}
            loopLineId={loopLineId}
            onSeek={(l: LyricLine) => seek(Math.max(0, l.startMs - LEAD_IN_MS))}
            className="h-[clamp(11.5rem,calc(100dvh-40.5rem),30rem)] min-h-33 lg:h-[clamp(12rem,calc(100dvh-36.5rem),34rem)]"
          />
          </div>
          {finishing && (
            <div role="status" className="absolute inset-0 z-30 grid place-items-center bg-bg/85 text-center">
              <div>
                <Loader2 className="mx-auto mb-3 size-7 animate-spin text-accent" />
                <p className="text-lg font-semibold">Scoring your take…</p>
                <p className="mt-1 text-sm text-muted">Checking pitch, timing and stability</p>
              </div>
            </div>
          )}
        </Card>
      </div>

      <div className="flex flex-col gap-3">
        <StudioControls
          keyName={keyName}
          transpose={transpose}
          onTranspose={changeTranspose}
          bpm={Math.round(song.bpm * tempo)}
          tempo={tempo}
          onTempo={changeTempo}
          guide={guideOwn}
          onGuide={() => {
            setGuideOwn(!guideOwn);
            updatePlayer({ guideOwn: !guideOwn });
          }}
          looping={!!loopLineId}
          onLoop={timed ? toggleLoop : undefined}
          click={click}
          onClick={(v) => {
            setClick(v);
            updatePlayer({ click: v });
          }}
          // Off while it can't play, even if the user wants it: turning it on tries again.
          realBand={useStems && bandStatus !== "failed"}
          onRealBand={hasAudio ? changeRealBand : undefined}
          bandNote={bandNote && (bandStatus === "failed" ? `${bandNote} Turn on Real band to try again.` : bandNote)}
        />
        <StudioTransport
          pos={pos}
          duration={duration}
          loop={loopRange}
          playing={playing}
          busy={waiting || mic.status === "starting"}
          disabled={finishing}
          playRef={playRef}
          onSeek={seek}
          onRestart={restart}
          onPlay={() => (playing ? pause() : void play())}
          onFinish={() => void finish(false)}
        />
      </div>
    </div>
  );
}
