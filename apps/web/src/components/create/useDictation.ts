"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { holdAppSounds } from "@/lib/audio/appSounds";
import { getAudioContext, micErrorMessage, openMicStream } from "@/lib/audio/mic";
import { useVoiceRecorder } from "@/components/voice/useVoiceRecorder";
import { tr } from "@/lib/words";

export type DictationStatus = "idle" | "starting" | "recording" | "writing";

/**
 * The script Hindi / Urdu speech is written in (they sound the same). `devanagari`, the server's
 * default: Hindi letters. `urdu`: Urdu letters (shayari written in Urdu). `auto`: as the model hears it.
 */
export type SpeechScript = "devanagari" | "urdu" | "auto";

/** `api.transcribe`, which sends `script` along as `?script=` (older versions ignore it and give Devanagari). */
const transcribe: (audio: Blob, signal?: AbortSignal, script?: SpeechScript) => Promise<string> = api.transcribe;

const MAX_MS = 120_000;
const TICK_MS = 80;
/** How many past loudness readings the waveform shows. */
export const LEVELS = 40;
/** Speech is louder than this (RMS) for at least this many readings. Silence must not be sent: the model makes up words for it. */
const SPEECH_RMS = 0.012;
const SPEECH_TICKS = 3;

const FLAT: number[] = Array.from({ length: LEVELS }, () => 0);

/** Loudness (RMS) of a mic stream, or null where Web Audio doesn't work: recording goes on without it. */
async function openMeter(stream: MediaStream) {
  try {
    const ctx = await getAudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    return {
      read() {
        analyser.getFloatTimeDomainData(buf);
        return Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length);
      },
      close: () => source.disconnect(),
    };
  } catch {
    return null;
  }
}

/**
 * Speak instead of type: records the mic, then `onText` gets the words in the language that was spoken.
 * While the mic is open every sound the app plays is paused, so it doesn't end up in the text.
 */
export function useDictation(onText: (text: string) => void, { script }: { script?: SpeechScript } = {}) {
  const [status, setStatus] = useState<DictationStatus>("idle");
  const [error, setError] = useState<unknown>(null);
  /** The last recording, kept while turning it into text failed, so nobody has to say it all again. */
  const [unsent, setUnsent] = useState<Blob | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState(FLAT);
  const { start: startRec, stop: stopRec, discard } = useVoiceRecorder();

  /** Grows with every start, stop and cancel: an answer for an older run is ignored. */
  const run = useRef(0);
  const closeMic = useRef<(() => void) | null>(null);
  const releaseSounds = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const loudTicks = useRef(0);
  const request = useRef<AbortController | null>(null);
  const onTextRef = useRef(onText);
  const scriptRef = useRef(script);
  useEffect(() => {
    onTextRef.current = onText;
    scriptRef.current = script;
  }, [onText, script]);

  const stopTimer = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const release = useCallback(() => {
    stopTimer();
    closeMic.current?.();
    closeMic.current = null;
    releaseSounds.current?.();
    releaseSounds.current = null;
  }, [stopTimer]);

  const cancel = useCallback(() => {
    run.current++;
    request.current?.abort();
    request.current = null;
    discard();
    release();
    setStatus("idle");
  }, [discard, release]);

  const send = useCallback(async (audio: Blob) => {
    const mine = ++run.current;
    const ctrl = new AbortController();
    request.current = ctrl;
    setStatus("writing");
    setError(null);
    setUnsent(null);
    try {
      const text = await transcribe(audio, ctrl.signal, scriptRef.current);
      if (run.current !== mine) return;
      onTextRef.current(text);
    } catch (err) {
      if (run.current !== mine) return;
      setError(err);
      setUnsent(audio);
    }
    request.current = null;
    setStatus("idle");
  }, []);

  const finish = useCallback(async () => {
    // Only the first of "Done" and the time limit counts.
    if (!timer.current) return;
    stopTimer();
    const mine = ++run.current;
    setStatus("writing");
    const audio = await stopRec();
    release();
    if (run.current !== mine) return;
    if (audio && loudTicks.current >= SPEECH_TICKS) return send(audio);
    setError(new Error(tr("createParts", "heardNothing")));
    setStatus("idle");
  }, [release, send, stopRec, stopTimer]);

  const start = useCallback(async () => {
    const mine = ++run.current;
    setStatus("starting");
    setError(null);
    setUnsent(null);
    setElapsedMs(0);
    setLevels(FLAT);
    loudTicks.current = 0;
    // Before the mic opens: the app's own sound must not be written down.
    releaseSounds.current?.();
    releaseSounds.current = holdAppSounds();

    let stream: MediaStream;
    try {
      // With echo cancellation, noise suppression and auto gain.
      stream = await openMicStream({ speech: true });
    } catch (err) {
      if (run.current !== mine) return;
      release();
      setError(new Error(micErrorMessage(err)));
      setStatus("idle");
      return;
    }
    const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
    // Cancelled, or left the page, while the browser was asking for permission.
    if (run.current !== mine) return stopTracks();
    closeMic.current = stopTracks;
    const meter = await openMeter(stream);
    if (run.current !== mine) {
      meter?.close();
      return;
    }
    if (!startRec(stream)) {
      meter?.close();
      release();
      setError(new Error(tr("createParts", "cantRecord")));
      setStatus("idle");
      return;
    }
    if (!meter) loudTicks.current = SPEECH_TICKS;
    const began = performance.now();
    timer.current = setInterval(() => {
      const ms = performance.now() - began;
      setElapsedMs(ms);
      const rms = meter?.read() ?? 0;
      if (rms > SPEECH_RMS) loudTicks.current++;
      setLevels((l) => [...l.slice(1), Math.min(1, rms * 6)]);
      if (ms >= MAX_MS) void finish();
    }, TICK_MS);
    closeMic.current = () => {
      meter?.close();
      stopTracks();
    };
    setStatus("recording");
  }, [finish, release, startRec]);

  // Leaving (Next keeps the page alive but hidden) lets go of the mic.
  useEffect(() => cancel, [cancel]);

  return { status, error, elapsedMs, levels, start, finish, cancel, retry: unsent ? () => send(unsent) : undefined };
}
