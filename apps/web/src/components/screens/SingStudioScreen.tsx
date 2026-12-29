"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Headphones, Loader2, Mic, MicOff, Turtle, X } from "lucide-react";
import { applyLineTimes, fitWords, isUserLine, lineTimesOf, midiToName, moveLineStart, transposeKey, wordTimings, type Exercise, type LineTimeFix, type LyricLine, type PitchSample, type SingChoice, type Song } from "@songmate/shared";
import { api, errorMessage, isApiError } from "@/lib/api";
import { afterTake, cacheSong, keys, useMe } from "@/lib/data";
import { invalidate, peekQuery, setQueryData } from "@/lib/query";
import { localPrefs, useLocalPrefs } from "@/lib/store";
import { recordings } from "@/lib/recordings";
import { recordParts, type TakeParts } from "@/lib/audio/takeMix";
import { SongPlayer, type StemsStatus } from "@/lib/audio/synth";
import { useMicPitch } from "@/lib/audio/useMicPitch";
import type { PitchFrame } from "@/lib/audio/mic";
import { ClockPlayer, type StudioPlayer } from "@/lib/audio/clockPlayer";
import { defaultChoice, isCatalog, songHref, songSubtitle, suggestedTranspose } from "@/lib/songs";
import { singVersions } from "@/lib/versions";
import { WithSong } from "@/components/WithSong";
import { Button, Card, Notice, PageSkeleton, Segmented, cx } from "@/components/ui";
import { EarlyStudio, type Preparing } from "@/components/sing/EarlyStudio";
import { choicesFor, isTimed, parseChoice, parseShift, songLength } from "@/components/sing/key";
import { drawLane, laneSpan, pitchStatus, type LaneWord, type TracePoint, type TraceStatus } from "@/components/sing/pitchLane";
import { StudioControls, StudioTransport } from "@/components/sing/StudioControls";
import { StudioLyrics } from "@/components/sing/StudioLyrics";
import { backgroundOf } from "@/components/songs/SongPhotos";
import { hear, newHeard, type Heard } from "@/components/sing/TypedLine";
import { LineFixBar } from "@/components/sing/LineFixBar";
import type { Clock } from "@/components/sing/clock";
import { c as tc } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

const LEAD_IN_MS = 700;
/** Speed of the one-tap Slow button: the slowest the player goes. */
const SLOW_TEMPO = 0.75;
/** Mic readings arrive about this long after the sound (window + smoothing). */
const MIC_LATENCY_MS = 70;
/** Time between two mic frames (wall clock). */
const MIC_STEP_MS = 40;
const STATUS_TEXT = { ok: tc.success, near: tc.warning, off: tc.danger } as const;
/** The message over the stage. On short phones it is tighter, and a very long one scrolls inside itself. */
const MESSAGE = "mb-3 shrink-0 max-lg:[@media(max-height:719px)]:mb-2 max-lg:[@media(max-height:719px)]:max-h-32 max-lg:[@media(max-height:719px)]:overflow-y-auto max-lg:[@media(max-height:719px)]:py-2";
/** "Hear it again" in Fix timing starts this long before the line. */
const REPLAY_LEAD_MS = 3000;
/** Before the karaoke is made, the song starts this long before its first words. */
const COUNT_IN_MS = 3000;
/** Fewer voiced mic frames than this and nothing was sung. */
const MIN_VOICED = 8;
/** How tall the lyrics are. */
const LYRICS_HEIGHT = "h-[clamp(11.5rem,calc(100dvh-40.5rem),30rem)] min-h-33 lg:h-[clamp(12rem,calc(100dvh-36.5rem),34rem)]";

/** Why a timing fix wasn't saved, and whether trying again is any use. */
function lineFixError(err: unknown): { text: string; final: boolean } {
  if (isApiError(err, "sign_in_required")) return { text: tr("singScreen", "fixSignIn"), final: true };
  if (isApiError(err, "not_found")) return { text: tr("singScreen", "fixNotOwner"), final: true };
  return { text: `${errorMessage(err)} ${tr("singScreen", "lineBack")}`, final: false };
}

export function SingStudioScreen({ id, part, line, tempo, transpose }: { id: string; part?: string; line?: string; tempo?: string; transpose?: string }) {
  const me = useMe();
  // Next keeps the page alive (hidden) after leaving it. Coming back is a new session, not the old take.
  const [session, setSession] = useState(0);
  useLayoutEffect(() => () => setSession((n) => n + 1), []);
  return (
    <WithSong id={id}>
      {(song) => (
        // Another version of the same song is another session: its own key, part and recording.
        <UntilReady key={[session, song.id, part, line, tempo, transpose].join("|")} song={song}>
          {() => {
            const choice = parseChoice(song, part);
            const shift = parseShift(transpose);
            // The default part and key come from the voice profile, so wait for it unless the link names both.
            if ((choice === undefined || shift === undefined) && me.loading) return <PageSkeleton />;
            const profile = me.data?.voiceProfile ?? null;
            const speed = Number(tempo);
            return (
              <Studio
                song={song}
                initialChoice={choice ?? defaultChoice(song, profile)}
                initialLoopLine={song.lines.some((l) => l.id === line && isTimed(l)) ? line : undefined}
                initialTranspose={shift}
                initialTempo={tempo && speed > 0 ? Math.max(0.75, Math.min(1.25, speed)) : undefined}
              />
            );
          }}
        </UntilReady>
      )}
    </WithSong>
  );
}

/**
 * A searched song that isn't ready yet is sung in the studio that waits for its karaoke; `children` is the studio
 * for every other song. Settled when the session starts, so a song getting ready doesn't take over mid-take.
 */
function UntilReady({ song, children }: { song: Song; children: () => ReactNode }) {
  const [early, setEarly] = useState(() => isCatalog(song) && !!song.catalog && song.status !== "ready");
  return early ? <EarlyStudio song={song} onReady={() => setEarly(false)} Studio={WaitingStudio} /> : children();
}

/** The studio before the karaoke is made: one part, in the song's own key. */
function WaitingStudio({ song, preparing }: { song: Song; preparing: Preparing }) {
  return <Studio song={song} preparing={preparing} initialChoice="solo" initialTranspose={0} />;
}

function Studio({
  song,
  initialChoice,
  initialLoopLine,
  initialTempo,
  initialTranspose,
  preparing,
}: {
  song: Song;
  initialChoice: SingChoice;
  initialLoopLine?: string;
  initialTempo?: number;
  /** An explicit key (e.g. a catalog version): wins over the remembered and the suggested one. */
  initialTranspose?: number;
  /** The karaoke is still being made: the same studio, with no music to play yet. */
  preparing?: Preparing;
}) {
  const router = useRouter();
  const t = useT("singScreen");
  const ts = useT("singStudio");
  const profile = useMe().data?.voiceProfile ?? null;
  const { transposeBySong, lyricsOffsetBySong, headphonesDelayMs } = useLocalPrefs();
  /** Lyrics later (+) or earlier (−) than their times, to match this song's recording. */
  const lyricsOffset = lyricsOffsetBySong[song.id] ?? 0;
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
  // Before the karaoke is made there is no intro to hear, so the singer isn't made to wait it out in silence.
  const startAt = preparing ? Math.max(0, (song.lines.find(isTimed)?.startMs ?? 0) - COUNT_IN_MS) : 0;
  const [stemsStatus, setStemsStatus] = useState<StemsStatus>("none");
  const bandStatus = hasAudio && useStems ? stemsStatus : "none";
  /**
   * The offset is for the recording: the synth plays the lines' own times. Player time = lyric time + lyricShift;
   * the lyrics, the word fill, the pitch lane and the samples sent for scoring all run on lyric time.
   */
  const lyricShift = bandStatus === "ready" ? lyricsOffset : 0;

  const playerRef = useRef<StudioPlayer | null>(null);
  const posRef = useRef(pos);
  const samplesRef = useRef<PitchSample[]>([]);
  const traceRef = useRef<TracePoint[]>([]);
  /** Voiced mic frames since the last seek or restart, for the marks on the lyrics. */
  const heardRef = useRef<Heard>(newHeard(MIC_STEP_MS * tempo));
  const maxPosRef = useRef(0);
  const hereRef = useRef(true);
  const playRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  /** The same take with the voice and the music apart, for mixing it again after. */
  const partsRef = useRef<Promise<TakeParts | null> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const finishRef = useRef<(auto: boolean) => void>(() => {});

  const loopLine = useMemo(() => song.lines.find((l) => l.id === loopLineId) ?? null, [song.lines, loopLineId]);
  /** On the player's time. */
  const loopRange = useMemo<[number, number] | null>(() => (loopLine ? [Math.max(0, loopLine.startMs + lyricShift - LEAD_IN_MS), loopLine.endMs + lyricShift + 150] : null), [loopLine, lyricShift]);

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
  // No notes before the karaoke is made: bars across the middle still show when each word is sung. They are
  // only drawn, so the voice isn't judged against them.
  const noNotesYet = !!preparing;
  const timingBars = useMemo(() => {
    if (!noNotesYet) return null;
    const midi = (span.lo + span.hi) / 2;
    return words.map((w) => ({ midi, startMs: w.startMs, durMs: w.endMs - w.startMs, part: w.part }));
  }, [noNotesYet, words, span]);

  const transposeRef = useRef(transpose);
  const tempoRef = useRef(tempo);
  const syncRef = useRef({ lyricShift, headphonesDelayMs });
  useEffect(() => {
    transposeRef.current = transpose;
    tempoRef.current = tempo;
    syncRef.current = { lyricShift, headphonesDelayMs };
  }, [transpose, tempo, lyricShift, headphonesDelayMs]);
  // A mic frame covers less of the song when it plays slower, and the lyric clock jumps when the shift
  // changes (band ready <-> synth): what was heard so far no longer lines up, so start it again.
  useEffect(() => {
    heardRef.current = newHeard(MIC_STEP_MS * tempo);
  }, [tempo, lyricShift]);

  /**
   * Lyric time of what the singer hears now. It follows the audio clock the music is scheduled on (so it
   * can't drift, and restarts with every seek, pause and speed change). The player's position already
   * leaves out the delay the browser reports; the headphones delay set for this device is on top of that.
   */
  const lyricTime = useCallback<Clock>(() => {
    const p = playerRef.current;
    const at = p?.playing ? p.positionMs : posRef.current;
    const sync = syncRef.current;
    return at - sync.headphonesDelayMs * tempoRef.current - sync.lyricShift;
  }, []);
  const [lyricPos, setLyricPos] = useState(pos);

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
      const t = lyricTime() - MIC_LATENCY_MS * tempoRef.current;
      if (t < 0) return;
      samplesRef.current.push({ tMs: Math.round(t), hz: f.hz });
      hear(heardRef.current, t, f.midi != null, f.rms);
      if (f.midi == null) return;
      const target = targetAt(t);
      const ref = target ?? (span.lo + span.hi) / 2 + transposeRef.current;
      const folded = f.midi + 12 * Math.round((ref - f.midi) / 12);
      const status: TraceStatus = target == null ? "free" : pitchStatus((folded - target) * 100);
      const tr = traceRef.current;
      tr.push({ t, midi: folded, status });
      if (tr.length > 600) tr.splice(0, tr.length - 600);
    },
    [targetAt, span, lyricTime],
  );
  const mic = useMicPitch(onFrame, MIC_STEP_MS);

  /** The band failed to load and has not come back yet (a new try may be under way). */
  const [bandTrouble, setBandTrouble] = useState(false);
  const [bandNoteClosed, setBandNoteClosed] = useState(false);
  const syncBand = (p: StudioPlayer) => {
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
  /** What being silenced from outside does: kept current for the player, which outlives renders. */
  const silencedRef = useRef(() => {});
  const newPlayer = (preferStems: boolean): StudioPlayer => {
    // Nothing to play while the karaoke is made: only the song's clock, for the words and the recording.
    if (preparing) return new ClockPlayer(duration, () => silencedRef.current());
    const p: SongPlayer = new SongPlayer(
      song,
      { choice, transpose, tempo, guideOwn, click, preferStems, lyricsOffsetMs: lyricsOffset },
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

  // The words arrive after the studio opens: start there, unless something has been sung already.
  useEffect(() => {
    if (startAt && !maxPosRef.current) posRef.current = startAt;
  }, [startAt]);

  // A new lyrics offset moves where the recording's vocal is turned down: tell the player once the taps stop.
  useEffect(() => {
    const id = setTimeout(() => void playerRef.current?.update({ lyricsOffsetMs: lyricsOffset }), 300);
    return () => clearTimeout(id);
  }, [lyricsOffset]);

  // ---- canvas ----
  const draw = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      const loop: [number, number] | null = loopRange && [loopRange[0] - lyricShift, loopRange[1] - lyricShift];
      if (canvas) drawLane(canvas, { t, transpose: transposeRef.current, span, userNotes: timingBars ?? userNotes, partnerNotes, words, loop, trace: traceRef.current });
    },
    [span, userNotes, timingBars, partnerNotes, words, loopRange, lyricShift],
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
            heardRef.current = newHeard(MIC_STEP_MS * tempoRef.current);
            void p.play(loopRange[0], loopRange[1]);
          } else {
            finishRef.current(true);
          }
        }
      }
      draw(lyricTime());
      if (now - lastUi > 80) {
        lastUi = now;
        setPos(posRef.current);
        setLyricPos(lyricTime());
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [draw, loopRange, lyricTime]);

  // ---- active line + karaoke scroll ----
  // Moves on as soon as a line is over, so there is time to read the next one before it starts.
  const activeIdx = useMemo(() => {
    let last = -1;
    for (const [i, l] of song.lines.entries()) {
      if (!isTimed(l)) continue;
      last = i;
      const next = song.lines.slice(i + 1).find(isTimed);
      if (!next) break;
      if (lyricPos < Math.min(l.endMs + 150, next.startMs - 250)) return i;
    }
    return last;
  }, [lyricPos, song.lines]);

  // ---- recording ----
  const startRecorder = () => {
    const stream = mic.getStream();
    if (!stream || typeof MediaRecorder === "undefined") return;
    if (recorderRef.current) {
      if (recorderRef.current.state === "paused") recorderRef.current.resume();
      return;
    }
    try {
      // The take is the voice together with the music it was sung to; the bare mic if they can't be mixed.
      const mix = playerRef.current?.recordingMix(stream, syncRef.current.headphonesDelayMs) ?? null;
      const rec = new MediaRecorder(mix?.stream ?? stream, { audioBitsPerSecond: 64_000 });
      partsRef.current = mix ? recordParts(rec, stream, mix.music, mix.delaySec) : null;
      if (mix) rec.addEventListener("stop", mix.close, { once: true });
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
    } else if (from >= duration - 100) from = startAt;
    try {
      await p.play(from, to);
    } catch {
      setNotice(t("audioBlocked"));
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
    heardRef.current = newHeard(MIC_STEP_MS * tempoRef.current);
    const p = playerRef.current;
    if (p) void p.seek(ms, loopRange ? loopRange[1] : duration);
  };
  const restart = () => {
    samplesRef.current = [];
    traceRef.current = [];
    heardRef.current = newHeard(MIC_STEP_MS * tempoRef.current);
    maxPosRef.current = 0;
    discardRecorder();
    const start = loopRange ? loopRange[0] : startAt;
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
    const t = posRef.current - lyricShift;
    const current =
      song.lines.find((l) => isTimed(l) && t >= l.startMs - LEAD_IN_MS && t < l.endMs && isUserLine(l.part, choice)) ??
      song.lines.find((l) => isTimed(l) && l.startMs >= t && isUserLine(l.part, choice)) ??
      song.lines[Math.max(0, activeIdx)];
    if (!current || !isTimed(current)) return;
    setLoopLineId(current.id);
    const a = Math.max(0, current.startMs + lyricShift - LEAD_IN_MS);
    const b = current.endMs + lyricShift + 150;
    traceRef.current = [];
    heardRef.current = newHeard(MIC_STEP_MS * tempoRef.current);
    const p = playerRef.current;
    if (p?.playing) void p.play(posRef.current >= a && posRef.current < b ? posRef.current : a, b);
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
    heardRef.current = newHeard(MIC_STEP_MS * tempoRef.current);
    // A key from the link or picked by hand stays; a suggested one follows the part.
    const shift = initialTranspose !== undefined || keyTouched ? transpose : suggestedTranspose(song, c, profile);
    setTranspose(shift);
    updatePlayer({ choice: c, transpose: shift });
  };

  // ---- Fix timing: when a line starts (LineFixBar) ----
  const [fixLineId, setFixLineId] = useState<string | null>(null);
  const [fixHint, setFixHint] = useState<string | null>(null);
  /** What puts the lines back after each fix, newest last. A ref, as taps can come faster than renders. */
  const undoRef = useRef<LineTimeFix[][]>([]);
  const [undoCount, setUndoCount] = useState(0);
  /** The lines as last changed here, for the same reason. */
  const linesRef = useRef(song.lines);
  useEffect(() => {
    linesRef.current = song.lines;
  }, [song.lines]);
  /** One save at a time, so they reach the server in the order they were made. */
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSavesRef = useRef(0);
  const saveFailedRef = useRef(false);
  /** Set once the server said this user can't fix this song (guest, someone else's song): no more tries. */
  const fixLockedRef = useRef<string | null>(null);
  const fixLine = song.lines.find((l) => l.id === fixLineId && isTimed(l)) ?? null;

  const pushUndo = (entry: LineTimeFix[]) => {
    undoRef.current = [...undoRef.current, entry];
    setUndoCount(undoRef.current.length);
  };
  const dropUndo = (entry: LineTimeFix[]) => {
    undoRef.current = undoRef.current.filter((e) => e !== entry);
    setUndoCount(undoRef.current.length);
  };
  /** Shows the lines right away: the lyrics, the pitch lane and where the player turns the vocal down. */
  const showLines = (lines: LyricLine[]) => {
    linesRef.current = lines;
    setQueryData<Song>(keys.song(song.id), (prev) => prev && { ...prev, lines });
    playerRef.current?.setLines(lines);
  };
  /** Saves `fixes` (already shown). If that fails, `restore` puts the lines back and `onFail` runs. */
  const saveLineTimes = (fixes: LineTimeFix[], restore: LineTimeFix[], onFail: () => void) => {
    pendingSavesRef.current++;
    saveChainRef.current = saveChainRef.current.then(async () => {
      try {
        const saved = await api.setLineTimes(song.id, fixes);
        // The server also moves notes between the lines: take its copy once nothing newer is on the way.
        if (pendingSavesRef.current === 1 && !saveFailedRef.current) cacheSong(saved);
      } catch (err) {
        saveFailedRef.current = true;
        showLines(applyLineTimes(linesRef.current, restore).lines);
        onFail();
        const { text, final } = lineFixError(err);
        if (final) fixLockedRef.current = text;
        setFixHint(text);
      } finally {
        pendingSavesRef.current--;
        // After a failed save, what the server has is the truth.
        if (!pendingSavesRef.current && saveFailedRef.current) {
          saveFailedRef.current = false;
          invalidate(keys.song(song.id));
        }
      }
    });
  };
  /** Line `id` starts at `startMs` (lyric time); the lines around it make room. */
  const moveLine = (id: string, startMs: number) => {
    if (fixLockedRef.current) return setFixHint(fixLockedRef.current);
    const before = linesRef.current;
    const songMs = Math.max(song.durationMs, ...before.map((l) => l.endMs));
    const moved = moveLineStart(before, id, startMs, songMs);
    if (!moved.length) {
      if (Math.round(startMs) !== before.find((l) => l.id === id)?.startMs) setFixHint(t("cantGoFurther"));
      return;
    }
    const { lines, fixes } = applyLineTimes(before, moved);
    const entry = lineTimesOf(before, fixes);
    showLines(lines);
    pushUndo(entry);
    setFixHint(null);
    saveLineTimes(fixes, entry, () => dropUndo(entry));
  };
  const undoLineFix = () => {
    if (fixLockedRef.current) return setFixHint(fixLockedRef.current);
    const entry = undoRef.current[undoRef.current.length - 1];
    if (!entry) return;
    const before = linesRef.current;
    // Words from before a fix may reach a little past their line, which the server no longer accepts.
    const back = entry.map((f) => ({ ...f, ...(f.words ? { words: fitWords(f.words, 0, f.startMs, f.endMs) } : {}) }));
    const { lines, fixes } = applyLineTimes(before, back);
    const restore = lineTimesOf(before, fixes);
    showLines(lines);
    dropUndo(entry);
    setFixHint(t("undone"));
    saveLineTimes(fixes, restore, () => pushUndo(entry));
  };
  /** A tap is timed against the real band; the synth plays the lines' own times, so there is nothing to tap to. */
  const canTapNow = playing && bandStatus === "ready";
  const openFix = (l: LyricLine) => {
    setFixLineId(fixLineId === l.id ? null : l.id);
    setFixHint(fixLockedRef.current);
  };
  const replayLine = (l: LyricLine) => {
    seek(Math.max(0, l.startMs + lyricShift - REPLAY_LEAD_MS));
    if (!playerRef.current?.playing) void play();
  };
  const defaultFixHint = canTapNow
    ? t("hintTap")
    : playing
      ? t("hintNoBand")
      : t("hintPlay");

  const finish = async (auto: boolean) => {
    if (finishing) return;
    playerRef.current?.pause();
    setPlaying(false);
    const samples = samplesRef.current;
    const voiced = samples.filter((s) => s.hz != null).length;
    if (voiced < MIN_VOICED) {
      discardRecorder();
      setNotice(
        mic.error
          ? t(preparing ? "noMicRecord" : "noMicScore")
          : auto
            ? t("heardNothingEnd")
            : t("heardNothingYet"),
      );
      if (auto) seek(loopRange ? loopRange[0] : startAt);
      return;
    }
    setFinishing(true);
    setNotice(null);
    if (recorderRef.current?.state === "recording") recorderRef.current.pause();
    // An intro skipped before the karaoke (startAt) is no part of the take's length.
    const durationMs = Math.round(Math.min(duration, maxPosRef.current) - Math.min(startAt, samples[0]?.tMs ?? 0));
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
      setNotice(`${errorMessage(err)} ${t("takeStillHere")}`);
      setFinishing(false);
      return;
    }
    // Play the recording from this tab right away; upload it in the background (lib/recordings.ts).
    const url = await stopRecorder();
    if (url) {
      recordings.set(take.id, url);
      const takeId = take.id;
      void partsRef.current?.then((parts) => parts && recordings.setParts(takeId, parts));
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
    silencedRef.current = pause;
  });

  // The karaoke got ready before anything was sung: the full studio takes over by itself, even if the words
  // were running, as there is nothing to lose. With singing in it, the take stays until the banner is tapped.
  useEffect(() => {
    if (preparing?.onReady && !waiting && !finishing && samplesRef.current.filter((s) => s.hz != null).length < MIN_VOICED) preparing.onReady();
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
  const heardAt = lyricPos - MIC_LATENCY_MS * tempo;
  const liveMidi = mic.frame.midi;
  const liveNote = userNotes.find((x) => heardAt >= x.startMs && heardAt < x.startMs + x.durMs);
  const liveTarget = liveNote ? liveNote.midi + transpose : null;
  const liveFolded = liveMidi != null && liveTarget != null ? liveMidi + 12 * Math.round((liveTarget - liveMidi) / 12) : null;
  const liveCents = playing && liveFolded != null && liveTarget != null ? Math.round((liveFolded - liveTarget) * 100) : null;
  const live = liveCents == null ? null : pitchStatus(liveCents);
  const liveColor = live ? STATUS_TEXT[live] : tc.text;
  const waitMs = activeIdx >= 0 ? song.lines[activeIdx].startMs - lyricPos : 0;
  const countdown = waitMs > 0 ? Math.ceil(waitMs / 1000 / tempo) : null;
  const choices = choicesFor(song);
  const shifted = transpose !== 0 || tempo !== 1;
  // The key isn't known before the karaoke is made.
  const keyName = preparing ? "–" : transposeKey(song.key, transpose);
  const bandNote =
    !bandTrouble || bandStatus === "none" || bandStatus === "ready"
      ? null
      : bandStatus === "loading"
        ? transpose === 0
          ? t("synthLoading")
          : keyName
            ? t("synthLoadingKey", { key: keyName })
            : t("synthLoadingNewKey")
        : `${t(transpose !== 0 && tempo !== 1 ? "bandFailedKeySpeed" : transpose !== 0 ? "bandFailedKey" : tempo !== 1 ? "bandFailedSpeed" : "bandFailed")} ${
            transpose === 0 ? t("synthInstead") : keyName ? t("synthInsteadKey", { key: keyName }) : t("synthInsteadNewKey")
          }`;
  const version = preparing ? preparing.version : isCatalog(song) && !song.isDuet ? singVersions(song).find((v) => v.transpose === transpose)?.label : undefined;
  const subtitle = [songSubtitle(song), version, loopLine && ts("looping")].filter(Boolean).join(" · ");
  // The photo behind the lyrics, dimmed: the stage is always dark.
  const background = backgroundOf(song);

  return (
    // No entrance animation here: its transform would pin the fixed transport to this box instead of the screen.
    <div className="-mt-2 pb-28 max-lg:[@media(max-height:719px)]:-mt-4 lg:pb-0">
      {/* On phones the top part ends above the fixed transport: when it runs out of room the pitch lane gives way first, then the coming lines. */}
      <div className="flex flex-col max-lg:max-h-[max(30rem,calc(100dvh-11.75rem-max(0.5rem,env(safe-area-inset-bottom))))] max-lg:[@media(max-height:719px)]:max-h-[max(30rem,calc(100dvh-7.75rem-max(0.5rem,env(safe-area-inset-bottom))))]">
        <div className="mb-4 flex shrink-0 flex-col gap-3 max-lg:[@media(max-height:719px)]:mb-2 max-lg:[@media(max-height:719px)]:gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <Link href={songHref(song)} className="-ml-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg" aria-label={t("backToSong")}>
              <ChevronLeft className="size-6" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{song.title}</h1>
              <p className="truncate text-sm text-muted">{subtitle}</p>
            </div>
          </div>
          {choices.length > 1 && (
            <div className="sm:w-72">
              <Segmented label={t("singingPart")} options={choices.map((value) => ({ value, label: t(value) }))} value={choice} onChange={changeChoice} />
            </div>
          )}
        </div>

        {/* Outside the one-message slot below: a message left from this take must not hide it. */}
        {preparing?.onReady && (
          <div role="status" className={cx("flex items-center justify-between gap-3 rounded-[24px] bg-accent/10 py-2 pr-2 pl-4 text-sm font-semibold", MESSAGE)}>
            <span>{t("karaokeReady")}</span>
            <Button size="sm" className="shrink-0" onClick={preparing.onReady}>
              {t("useKaraoke")}
            </Button>
          </div>
        )}
        {/* One message at a time, the most pressing first, so they can't push the lyrics off a small screen. */}
        {notice ? (
          <Notice tone="warn" className={MESSAGE}>
            {notice}
          </Notice>
        ) : mic.error ? (
          <Notice tone="error" className={MESSAGE}>
            {mic.error} {t(preparing ? "micCantRecord" : "micCantScore")}
          </Notice>
        ) : preparing ? (
          preparing.status && !preparing.onReady ? (
            <div className="mb-3 flex shrink-0 items-center gap-2.5 text-[13px] text-muted max-lg:[@media(max-height:719px)]:mb-2 sm:text-sm">
              <Loader2 className="size-4 shrink-0 animate-spin text-accent" />
              <span className="flex-1">{preparing.status}</span>
            </div>
          ) : null
        ) : bandNote && !bandNoteClosed ? (
          <Notice tone="warn" className={MESSAGE}>
            <div className="flex items-start">
              <span className="flex-1">{bandNote}</span>
              <button type="button" onClick={() => setBandNoteClosed(true)} aria-label={t("dismiss")} className="-my-2 -mr-3 grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-fg">
                <X className="size-4" />
              </button>
            </div>
          </Notice>
        ) : showPhones ? (
          <div className="mb-3 flex shrink-0 items-center gap-2.5 text-[13px] text-muted max-lg:[@media(max-height:719px)]:mb-2 sm:text-sm">
            <Headphones className="size-4 shrink-0" />
            <span className="flex-1">
              {t.rich("wearHeadphonesLine", { wear: <span className="font-semibold text-fg">{t("wearHeadphones")}</span> })}
            </span>
            <button type="button" onClick={() => setShowPhones(false)} aria-label={t("dismiss")} className="-mr-3 grid size-11 place-items-center rounded-full transition-colors hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        {/* The stage is always dark: <canvas> draws with fixed colours */}
        <Card data-theme="dark" className="relative mb-3 flex min-h-62 flex-col overflow-hidden">
          <div className="relative h-52 min-h-28 shrink-[100] border-b border-line sm:h-56 lg:[@media(max-height:759px)]:h-40">
            <canvas ref={canvasRef} className="absolute inset-0 block size-full" aria-label={t("laneLabel")} role="img" />
            <div className="pointer-events-none absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-full bg-bg/80 px-3 py-1.5 text-sm font-semibold tabular-nums" style={{ color: liveColor }}>
              {mic.listening ? <Mic className="size-3.5" /> : <MicOff className="size-3.5 text-faint" />}
              {liveMidi != null ? midiToName(liveMidi) : "–"}
              {live && <span className="font-medium">{live === "ok" ? t("onPitch") : `${liveCents! > 0 ? "+" : ""}${liveCents}¢`}</span>}
            </div>
            {/* In the empty strip above the notes; leaves room for the live pitch on the right. */}
            <div className="absolute top-0.5 left-1 flex max-w-[calc(100%-8.75rem)] items-center">
              <button type="button" aria-pressed={slow} onClick={toggleSlow} disabled={finishing} title={slow ? t("backToSpeed") : t("slowTitle")} className="group grid h-12 shrink-0 place-items-center px-1.5 disabled:opacity-40">
                <span className={cx("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors duration-150", slow ? "bg-accent text-accent-ink" : "bg-bg/80 text-fg group-hover:bg-bg")}>
                  <Turtle className="size-4" /> {t("slow")}
                </span>
              </button>
              <div role="status" className="pointer-events-none min-w-0 text-xs font-medium">
                {bandStatus === "loading" && (shifted || bandTrouble) ? (
                  <span className="flex items-center gap-1.5 rounded-full bg-bg/80 px-2.5 py-1.5">
                    <Loader2 className="size-3.5 shrink-0 animate-spin" /> <span className="sr-only">{t("loadingBand")}</span><span aria-hidden className="truncate">{t("loading")}</span>
                  </span>
                ) : bandStatus === "failed" ? (
                  <span className="block truncate rounded-full bg-bg/80 px-2 py-1.5 text-muted">{t("simpleSynth")}</span>
                ) : null}
              </div>
            </div>
            {preparing?.panel}
          </div>
          <div className="relative isolate">
            {background && (
              <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
                {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                <img src={background} alt="" className="size-full object-cover" />
                <div className="absolute inset-0 bg-black/65" />
              </div>
            )}
          {preparing?.findingWords ? (
            <div role="status" className={cx("flex items-center justify-center gap-2 px-6 text-muted", LYRICS_HEIGHT)}>
              <Loader2 className="size-4 animate-spin" /> {t("findingLyrics")}
            </div>
          ) : (
          <StudioLyrics
            song={song}
            choice={choice}
            pos={lyricPos}
            clock={lyricTime}
            activeIdx={activeIdx}
            countdown={countdown}
            from={startAt}
            loopLineId={loopLineId}
            onSeek={(l: LyricLine) => seek(Math.max(0, l.startMs + lyricShift - LEAD_IN_MS))}
            fixLineId={fixLine?.id ?? null}
            heard={mic.listening ? heardRef : undefined}
            // Only a recording can show the lines are off: the synth plays their own times.
            onFix={hasAudio && !finishing ? openFix : undefined}
            className={LYRICS_HEIGHT}
          />
          )}
          </div>
          {fixLine && hasAudio && (
            <LineFixBar
              line={fixLine}
              canTapNow={canTapNow}
              hint={fixHint ?? defaultFixHint}
              canUndo={undoCount > 0}
              onNow={() => {
                if (playerRef.current?.playing) moveLine(fixLine.id, lyricTime());
              }}
              // From the lines as last changed, not as last drawn: two quick taps move it twice.
              onNudge={(ms) => moveLine(fixLine.id, (linesRef.current.find((l) => l.id === fixLine.id)?.startMs ?? fixLine.startMs) + ms)}
              onReplay={() => replayLine(fixLine)}
              onUndo={undoLineFix}
              onClose={() => setFixLineId(null)}
            />
          )}
          {finishing && (
            <div role="status" className="absolute inset-0 z-30 grid place-items-center bg-bg/85 text-center">
              <div>
                <Loader2 className="mx-auto mb-3 size-7 animate-spin text-accent" />
                <p className="text-lg font-semibold">{t(preparing ? "saving" : "scoring")}</p>
                {!preparing && <p className="mt-1 text-sm text-muted">{t("scoringSub")}</p>}
              </div>
            </div>
          )}
        </Card>
      </div>

      <div className="flex flex-col gap-3">
        {/* Before the settings, so that on wide screens Play is in view without scrolling; phones pin it to the bottom. */}
        <StudioTransport
          pos={pos}
          duration={duration}
          loop={loopRange}
          playing={playing}
          busy={waiting || mic.status === "starting" || !!preparing?.findingWords}
          disabled={finishing || !!preparing?.stopped}
          playRef={playRef}
          onSeek={seek}
          onRestart={restart}
          onPlay={() => (playing ? pause() : void play())}
          onFinish={() => void finish(false)}
        />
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
          bandNote={bandNote && (bandStatus === "failed" ? `${bandNote} ${t("bandTryAgain")}` : bandNote)}
          lyricsOffset={lyricsOffset}
          // Only a recording can be out of step with the lyrics; the synth plays their own times.
          onLyricsOffset={hasAudio ? (ms) => localPrefs.setLyricsOffset(song.id, ms) : undefined}
          phonesDelay={headphonesDelayMs}
          onPhonesDelay={localPrefs.setHeadphonesDelay}
          pending={!!preparing}
        />
      </div>
    </div>
  );
}
