"use client";

import { detectPitch, hzToMidi, PitchSmoother } from "@songmate/shared";

let sharedCtx: AudioContext | null = null;

/** One AudioContext for the whole app (browsers limit how many can exist). Call from a user gesture. */
export async function getAudioContext(): Promise<AudioContext> {
  if (typeof window === "undefined") throw new Error("Web Audio is only available in the browser.");
  if (!sharedCtx || sharedCtx.state === "closed") {
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new MicError("unsupported");
    sharedCtx = new Ctor({ latencyHint: "interactive" });
  }
  if (sharedCtx.state === "suspended") await sharedCtx.resume();
  return sharedCtx;
}

export type MicErrorKind = "denied" | "notfound" | "busy" | "insecure" | "unsupported" | "unknown";

export class MicError extends Error {
  constructor(public kind: MicErrorKind) {
    super(kind);
  }
}

/** Turns any getUserMedia/Web Audio failure into a friendly sentence. */
export function micErrorMessage(err: unknown): string {
  const kind: MicErrorKind =
    err instanceof MicError
      ? err.kind
      : err instanceof DOMException
        ? err.name === "NotAllowedError" || err.name === "SecurityError"
          ? "denied"
          : err.name === "NotFoundError" || err.name === "OverconstrainedError"
            ? "notfound"
            : err.name === "NotReadableError" || err.name === "AbortError"
              ? "busy"
              : "unknown"
        : "unknown";
  switch (kind) {
    case "denied":
      return "Microphone access is blocked. Allow the mic for this site in your browser's address bar, then try again.";
    case "notfound":
      return "We couldn't find a microphone. Plug in a headset or check your sound settings.";
    case "busy":
      return "Your microphone is being used by another app. Close it and try again.";
    case "insecure":
      return "The microphone only works on a secure page (https or localhost).";
    case "unsupported":
      return "This browser doesn't support live microphone input. Try the latest Chrome, Edge, Safari or Firefox.";
    default:
      return "Something went wrong starting the microphone. Please try again.";
  }
}

/** `speech`: for talking, with the noise clean-up that singing can't have. */
export async function openMicStream({ speech = false } = {}): Promise<MediaStream> {
  if (typeof window !== "undefined" && window.isSecureContext === false) throw new MicError("insecure");
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) throw new MicError("unsupported");
  return navigator.mediaDevices.getUserMedia({
    audio: {
      // Processing that's great for calls smears pitch, so turn it off for singing.
      echoCancellation: speech,
      noiseSuppression: speech,
      autoGainControl: speech,
    },
  });
}

export interface PitchFrame {
  /** Smoothed frequency, or null when silent / unvoiced. */
  hz: number | null;
  /** Fractional MIDI note number for `hz`. */
  midi: number | null;
  clarity: number;
  rms: number;
}

/**
 * Live pitch tracker: mic → AnalyserNode → YIN (`detectPitch`) → median smoother,
 * polled every `intervalMs` (default 40 ms).
 */
export class PitchTracker {
  stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private smoother = new PitchSmoother(5);
  /** Changes on every start and stop, so a start that was stopped meanwhile can tell. */
  private session = 0;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(2048);

  constructor(
    private onFrame: (f: PitchFrame) => void,
    private intervalMs = 40,
  ) {}

  get running() {
    return this.timer != null;
  }

  /** True once listening; false when it was stopped while the browser was still opening the mic. */
  async start(): Promise<boolean> {
    if (this.running) return true;
    const session = ++this.session;
    const ctx = await getAudioContext();
    if (session !== this.session) return false;
    const stream = await openMicStream();
    if (session !== this.session) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    this.stream = stream;
    this.source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.buf = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    const sampleRate = ctx.sampleRate;
    this.timer = setInterval(() => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(this.buf);
      const r = detectPitch(this.buf, sampleRate, { threshold: 0.15, minHz: 65, maxHz: 1100, silenceRms: 0.008 });
      const raw = r.hz != null && r.clarity > 0.7 ? r.hz : null;
      const hz = this.smoother.push(raw);
      this.onFrame({ hz, midi: hz != null ? hzToMidi(hz) : null, clarity: r.clarity, rms: r.rms });
    }, this.intervalMs);
    return true;
  }

  stop() {
    this.session++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.analyser = null;
    this.stream = null;
  }
}
