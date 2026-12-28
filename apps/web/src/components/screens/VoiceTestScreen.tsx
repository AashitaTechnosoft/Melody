"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Loader2, Mic, RotateCcw, Square } from "lucide-react";
import { midiToName, type PitchSample, type VoiceProfile } from "@songmate/shared";
import { api, getToken, isApiError, type MeResponse } from "@/lib/api";
import { keys, useMe } from "@/lib/data";
import { invalidate, setQueryData } from "@/lib/query";
import type { PitchFrame } from "@/lib/audio/mic";
import { InlineError } from "@/components/ApiState";
import { PianoRange } from "@/components/PianoRange";
import { PitchMeter } from "@/components/PitchMeter";
import { MicStage } from "@/components/voice/MicStage";
import { VoiceKeyboard } from "@/components/voice/VoiceKeyboard";
import { Button, Card, LinkButton, Notice, Segmented, cx } from "@/components/ui";
import { consentUpload } from "@/components/voice/consentUpload";
import { SITE_WITHOUT_OWN_VOICE } from "@/components/catalog/available";
import { setForm } from "@/components/create/useCreateForm";
import { useVoiceMic } from "@/components/voice/useVoiceMic";
import { useVoiceRecorder } from "@/components/voice/useVoiceRecorder";
import { useT } from "@/lib/i18n";

type Step = "consent" | "range" | "result";
/** The two things to do; the result comes after them. */
const STEPS: Step[] = ["consent", "range"];
type PhraseLanguage = "english" | "hindi";
/** The line to read. Reading it in the language you sing in gives a better copy of your voice. */
const PHRASES: Record<PhraseLanguage, { text: string; lang: string; reading?: string }> = {
  english: { text: "I’m creating my Melody voice profile today.", lang: "en" },
  hindi: {
    text: "यह मेरी आवाज़ है। आज Melody पर मेरी आवाज़ की प्रोफ़ाइल बन रही है।",
    lang: "hi",
    reading: "Yeh meri awaaz hai. Aaj Melody par meri awaaz ki profile ban rahi hai.",
  },
};
/** Time a voice must be heard before the recording counts. Own-voice songs need at least 3 s of it. */
const PHRASE_NEEDED_MS = 3500;
/** One pitch frame. */
const FRAME_MS = 40;
/** The recording ends by itself after this long. */
const PHRASE_MAX_MS = 60_000;
/** A note counts as "stable" after this many frames in a row on the same semitone (~240 ms). */
const STABLE_FRAMES = 6;
/** Smallest range, in semitones, worth analysing. */
const MIN_SPREAD = 5;
/** POST /api/voice/analyze accepts at most this many samples. */
const MAX_SAMPLES = 90_000;

interface RangeCapture {
  low: number | null;
  high: number | null;
}
const NO_RANGE: RangeCapture = { low: null, high: null };

export function VoiceTestScreen() {
  const t = useT("voiceTest");
  const router = useRouter();
  const me = useMe().data;
  const profile = me?.voiceProfile ?? null;
  const [step, setStep] = useState<Step>("consent");
  const [agreed, setAgreed] = useState(false);
  const [phraseLanguage, setPhraseLanguage] = useState<PhraseLanguage>("english");
  const phrase = PHRASES[phraseLanguage];
  const [voicedMs, setVoicedMs] = useState(0);
  /** The phrase, kept in this tab until the profile is saved. */
  const [clip, setClip] = useState<Blob | null>(null);
  const [cantRecord, setCantRecord] = useState(false);
  const [range, setRange] = useState<RangeCapture>(NO_RANGE);
  const [result, setResult] = useState<VoiceProfile | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const mode = useRef<"consent" | "range" | null>(null);
  const voiced = useRef(0);
  /** Raw pitch track of the range slide, sent to POST /api/voice/analyze. */
  const samples = useRef<PitchSample[]>([]);
  const rangeStart = useRef(0);
  const run = useRef({ midi: -1, count: 0 });
  /** Changes with each analysis, so one the person walked away from can't move the screen on. */
  const analysis = useRef(0);
  const mounted = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef<Step>("consent");

  const onFrame = useCallback((f: PitchFrame) => {
    if (mode.current === "consent") {
      if (f.hz != null) setVoicedMs((voiced.current = Math.min(PHRASE_NEEDED_MS, voiced.current + FRAME_MS)));
      return;
    }
    if (mode.current !== "range") return;
    if (samples.current.length < MAX_SAMPLES) samples.current.push({ tMs: Math.max(0, Math.round(performance.now() - rangeStart.current)), hz: f.hz != null && f.hz > 0 ? f.hz : null });
    if (f.midi == null || f.midi < 33 || f.midi > 96) {
      run.current = { midi: -1, count: 0 };
      return;
    }
    const nearest = Math.round(f.midi);
    run.current = { midi: nearest, count: nearest === run.current.midi ? run.current.count + 1 : 1 };
    if (run.current.count === STABLE_FRAMES)
      setRange((prev) => ({
        low: prev.low == null ? nearest : Math.min(prev.low, nearest),
        high: prev.high == null ? nearest : Math.max(prev.high, nearest),
      }));
  }, []);

  const mic = useVoiceMic(onFrame);
  const recorder = useVoiceRecorder();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Keyboard and screen reader users start each step at its title.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    heading.current?.focus();
    window.scrollTo({ top: 0 });
  }, [step]);

  const recordPhrase = async () => {
    recorder.discard();
    mode.current = "consent";
    voiced.current = 0;
    setVoicedMs(0);
    setClip(null);
    if (!(await mic.open())) return;
    if (mode.current === "consent") setCantRecord(!recorder.start(mic.getStream()));
  };

  /** Ends the recording, keeping it if enough voice was heard. Releases the mic. */
  const endPhrase = useCallback(async () => {
    mode.current = null;
    const recorded = recorder.stop();
    mic.close();
    const audio = await recorded;
    if (audio && voiced.current >= PHRASE_NEEDED_MS) setClip(audio);
  }, [mic, recorder]);

  const endPhraseRef = useRef(endPhrase);
  useEffect(() => {
    endPhraseRef.current = endPhrase;
  });
  const recordingPhrase = step === "consent" && mic.listening;
  useEffect(() => {
    if (!recordingPhrase) return;
    const t = setTimeout(() => void endPhraseRef.current(), PHRASE_MAX_MS);
    return () => clearTimeout(t);
  }, [recordingPhrase]);

  const listenToRange = async () => {
    mode.current = "range";
    analysis.current++;
    run.current = { midi: -1, count: 0 };
    samples.current = [];
    rangeStart.current = performance.now();
    setAnalyzing(false);
    setAnalyzeError(null);
    setRange(NO_RANGE);
    await mic.open();
  };

  const toRange = async () => {
    await endPhrase();
    if (!mounted.current) return;
    setStep("range");
    void listenToRange();
  };

  const backToConsent = () => {
    mode.current = null;
    analysis.current++;
    setAnalyzing(false);
    mic.close();
    setStep("consent");
  };

  // The server works out range, comfort zone, voice type and stability from the raw pitch track.
  const finishRange = async () => {
    mode.current = null;
    mic.close();
    const id = ++analysis.current;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const a = await api.analyzeVoice(samples.current);
      if (id !== analysis.current) return;
      setResult({ ...a.profile, accuracy: profile?.accuracy ?? a.profile.accuracy });
      setSaveError(null);
      setStep("result");
    } catch (err) {
      if (id === analysis.current) setAnalyzeError(err);
    } finally {
      if (id === analysis.current) setAnalyzing(false);
    }
  };

  const heard = voicedMs >= PHRASE_NEEDED_MS;
  const consentVerified = agreed && heard;

  // PUT /api/profile/voice (userId and updatedAt are set by the server), then the recording.
  const save = async () => {
    if (!result) return;
    setSaving(true);
    setSaveError(null);
    const token = getToken();
    try {
      const saved = await api.saveVoiceProfile({
        lowestMidi: result.lowestMidi,
        highestMidi: result.highestMidi,
        comfortLowMidi: result.comfortLowMidi,
        comfortHighMidi: result.comfortHighMidi,
        voiceType: result.voiceType,
        stability: result.stability,
        accuracy: result.accuracy,
        consentVerified,
      });
      setQueryData<MeResponse>(keys.me, (prev) => (prev ? { ...prev, voiceProfile: saved } : prev));
      invalidate(keys.plan, keys.progress);
      const sending = consentVerified && clip !== null && token === getToken();
      if (sending) void consentUpload.start(clip);
      else {
        consentUpload.clear();
        invalidate(keys.me);
      }
      if (!mounted.current) return;
      // Opened from the home page's "Make a song in my voice": on to the song, with "In my voice" on.
      if (new URLSearchParams(window.location.search).get("then") === "create") {
        if (sending || saved.consentAudioUrl) setForm((f) => ({ ...f, ownVoice: true }));
        router.push("/app/create");
      } else router.push("/app/profile");
    } catch (err) {
      setSaveError(err);
      setSaving(false);
    }
  };

  const done = step === "result" ? STEPS.length : STEPS.indexOf(step) + 1;
  const live = mic.frame.midi;
  const starting = mic.status === "starting";
  const tooNarrow = range.low == null || range.high == null || range.high - range.low < MIN_SPREAD;
  const title = "text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] outline-none sm:text-5xl";

  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <div className="mb-6 flex items-center gap-4">
        <div className="flex flex-1 gap-2" role="img" aria-label={step === "result" ? t("allSteps") : t("stepOf", { step: done, total: STEPS.length })}>
          {STEPS.map((s, i) => (
            <div key={s} className={cx("h-1.5 flex-1 rounded-full transition-colors", i < done ? "bg-accent" : "bg-line")} />
          ))}
        </div>
        <LinkButton href={profile ? "/app/profile" : "/app"} variant="ghost" className="-mr-3 px-3">
          {t("skip")}
        </LinkButton>
      </div>

      {mic.error && step !== "result" && (
        <Notice tone="error" className="mb-6">
          <p className="font-semibold">{t("micUnavailable")}</p>
          <p className="text-muted">{mic.error}</p>
        </Notice>
      )}

      {step === "consent" && (
        <>
          <h1 ref={heading} tabIndex={-1} className={title}>
            {t("consentTitle")}
          </h1>
          <p className="mt-2 text-muted">{t("consentSub")}</p>

          <div className="mt-6">
            <Segmented
              label={t("lineLanguage")}
              value={phraseLanguage}
              onChange={setPhraseLanguage}
              options={[
                { value: "english", label: "English" },
                { value: "hindi", label: "हिंदी" },
              ]}
            />
          </div>

          <Card className="mt-3 flex flex-col items-center overflow-hidden px-5 pt-8 pb-7 text-center sm:px-8">
            <p lang={phrase.lang} className="text-2xl leading-snug font-bold tracking-[-0.02em] sm:text-[1.75rem]">
              “{phrase.text}”
            </p>
            {phrase.reading && <p className="mt-2 text-sm text-muted">{phrase.reading}</p>}
            <div className="-mx-5 mt-2 self-stretch sm:-mx-8">
              <MicStage listening={mic.listening}>
                <button
                  type="button"
                  onClick={() => void (mic.listening ? endPhrase() : recordPhrase())}
                  disabled={starting}
                  className={cx(
                    "grid size-18 place-items-center rounded-full text-accent-ink shadow-[0_8px_30px_color-mix(in_oklab,var(--sm-accent)_35%,transparent)] transition-[colors,transform] duration-150 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent disabled:opacity-60",
                    mic.listening ? "bg-danger" : "bg-accent",
                  )}
                  aria-label={mic.listening ? t("stopRecording") : clip ? t("recordAgain") : t("recordLine")}
                >
                  {starting ? <Loader2 className="size-7 animate-spin" /> : mic.listening ? <Square className="size-6 fill-current" /> : <Mic className="size-8" />}
                </button>
              </MicStage>
            </div>
            <p className="mt-1 text-sm font-semibold" role="status">
              {mic.listening
                ? heard
                  ? t("gotIt")
                  : mic.frame.hz
                    ? t("hearing")
                    : t("listening")
                : starting
                  ? t("openingMic")
                  : heard
                    ? t("recorded")
                    : voicedMs > 0
                      ? t("tooShort")
                      : t("tapMic")}
            </p>
            <div className="mt-3 h-1.5 w-full max-w-48 overflow-hidden rounded-full bg-line" aria-hidden>
              <div className="h-full rounded-full bg-success transition-[width]" style={{ width: `${(voicedMs / PHRASE_NEEDED_MS) * 100}%` }} />
            </div>
          </Card>

          {cantRecord && (
            <Notice tone="warn" className="mt-4">
              {SITE_WITHOUT_OWN_VOICE ? t("cantRecord") : t("cantRecordVoice")}
            </Notice>
          )}
          {me?.user.isGuest && (
            <Notice tone="warn" className="mt-4">
              {t.rich("guest", {
                link: (
                  <Link href="/signin?mode=signup&next=/app/voice-test" className="-my-3 inline-block py-3 font-semibold text-accent hover:underline">
                    {t("createAccount")}
                  </Link>
                ),
              })}
            </Notice>
          )}

          <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 px-1 py-2 text-sm">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-px size-5 shrink-0 accent-accent" />
            <span>
              {t("consent")}
            </span>
          </label>

          <Button size="lg" variant={heard ? "primary" : "secondary"} className="mt-5 w-full" disabled={!agreed} onClick={() => void toRange()}>
            {heard ? t("toRange") : t("withoutRecording")}
          </Button>
          <p className="mt-3 text-center text-[13px] text-muted">{t("uploadNote")}</p>
        </>
      )}

      {step === "range" && (
        <>
          <h1 ref={heading} tabIndex={-1} className={title}>
            {t("rangeTitle")}
          </h1>
          <p className="mt-2 text-muted">{t("rangeSub")}</p>

          <Card className="mt-6 p-4 sm:p-8">
            <div className="grid place-items-center">
              <PitchMeter
                size={220}
                note={live != null ? midiToName(live) : null}
                cents={live != null ? (live - Math.round(live)) * 100 : null}
                caption={mic.listening ? t("singAh") : starting ? t("openingMicSmall") : t("micOff")}
              />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 text-center">
              <RangeEnd label={t("lowest")} midi={range.low} />
              <RangeEnd label={t("highest")} midi={range.high} />
            </div>
            <div className="mt-4">
              <PianoRange low={range.low} high={range.high} current={live} from={36} to={84} />
            </div>
          </Card>

          {analyzeError != null && <InlineError error={analyzeError} onRetry={isApiError(analyzeError, "not_enough_voice") ? undefined : finishRange} className="mt-4" />}

          {/* Side by side when they fit; on narrow phones the longer "Start listening" takes its own row. */}
          <div className="mt-5 flex flex-wrap gap-3">
            <Button size="lg" variant="secondary" className="max-sm:grow" onClick={() => void listenToRange()} disabled={starting}>
              {mic.listening || range.low != null ? <RotateCcw className="size-5" /> : <Mic className="size-5" />}
              {mic.listening || range.low != null ? t("restart") : t("startListening")}
            </Button>
            <Button size="lg" className="grow" disabled={analyzing || tooNarrow} onClick={() => void finishRange()}>
              {analyzing ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />} {analyzing ? t("analysing") : t("imDone")}
            </Button>
          </div>
          {range.low != null && tooNarrow && <p className="mt-3 text-center text-[13px] text-muted">{t("keepSliding")}</p>}
          <div className="mt-2 flex justify-center">
            <Button variant="ghost" onClick={backToConsent}>
              <ArrowLeft className="size-4" /> {t("back")}
            </Button>
          </div>
        </>
      )}

      {step === "result" && result && (
        <>
          <h1 ref={heading} tabIndex={-1} className="outline-none">
            <span className="block text-lg text-muted">{t("youreA")}</span>
            <span className="block text-[3.25rem] leading-[1.05] font-bold tracking-[-0.04em] sm:text-6xl">{t(result.voiceType)}</span>
          </h1>

          <Card className="mt-6 p-5 sm:p-8">
            <VoiceKeyboard low={result.lowestMidi} high={result.highestMidi} comfortLow={result.comfortLowMidi} comfortHigh={result.comfortHighMidi} />
            <dl className="mt-6 grid grid-cols-3 gap-3">
              <Fact label={t("comfortZone")} value={`${midiToName(result.comfortLowMidi)}–${midiToName(result.comfortHighMidi)}`} />
              <Fact label={t("fullRange")} value={`${midiToName(result.lowestMidi)}–${midiToName(result.highestMidi)}`} />
              <Fact label={t("stability")} value={`${result.stability}%`} />
            </dl>
          </Card>

          <p className="mt-4 text-sm text-muted empty:hidden">
            {clip && consentVerified
              ? SITE_WITHOUT_OWN_VOICE ? t("savedToo") : t("savedTooVoice")
              : profile?.consentAudioUrl
                ? t("earlierStays")
                : SITE_WITHOUT_OWN_VOICE ? "" : t("withoutVoice")}
          </p>

          {saveError != null && <InlineError error={saveError} onRetry={save} className="mt-4" />}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row-reverse">
            <Button size="lg" className="sm:flex-1" onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="size-5 animate-spin" />} {t("saveProfile")}
            </Button>
            <Button
              size="lg"
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setStep("range");
                void listenToRange();
              }}
            >
              <RotateCcw className="size-5" /> {t("retake")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function RangeEnd({ label, midi }: { label: string; midi: number | null }) {
  return (
    <div>
      <p className="text-[13px] text-muted">{label}</p>
      <p className="text-[1.75rem] leading-tight font-bold tracking-[-0.03em] tabular-nums">{midi != null ? midiToName(midi) : "–"}</p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-bold tracking-[-0.02em] tabular-nums sm:text-2xl">{value}</dd>
    </div>
  );
}
