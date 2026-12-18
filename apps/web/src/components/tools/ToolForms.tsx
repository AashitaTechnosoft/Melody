"use client";

/** The choices each tool offers. Every form reports the params to start with, or null while something is missing. */
import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { formatMs, LANGUAGES, MASTER_LOUDNESS, MASTER_PRESETS, type Genre, type Language, type MasterLoudness, type MasterPreset, type ToolId } from "@songmate/shared";
import type { AiVoiceChoice, ToolsInfo } from "@/lib/api";
import { useHasVoiceRecording } from "@/lib/data";
import type { PickedSource, SourceChoices } from "@/lib/tools";
import { useStopSound } from "@/lib/useStopSound";
import { StylePicker } from "@/components/create/StylePicker";
import { ChipRow } from "@/components/create/parts";
import { Field, LinkButton, Notice, Segmented, Toggle } from "@/components/ui";
import { ChoiceRow, SourcePicker } from "./SourcePicker";
import { useT } from "@/lib/i18n";

export interface FormProps {
  picked: PickedSource;
  choices: SourceChoices;
  info: ToolsInfo | undefined;
  here: string;
  onParams: (params: Record<string, unknown> | null) => void;
}

/** Reports the params whenever they change. */
function useReport(onParams: FormProps["onParams"], params: Record<string, unknown> | null) {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    const now = JSON.stringify(params);
    if (last.current === now) return;
    last.current = now;
    onParams(params);
  });
}

const clean = (s: string) => s.trim() || undefined;

const inputClass = "block w-full rounded-2xl bg-card px-4 py-3 text-[15px] placeholder:text-faint";

function Words({ value, onChange, label, placeholder, hint, rows = 5 }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; hint?: string; rows?: number }) {
  return (
    <Field label={label} hint={hint}>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={rows} maxLength={4000} aria-label={label} placeholder={placeholder} className={`${inputClass} resize-y leading-relaxed`} />
    </Field>
  );
}

function Wish({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT("toolForms");
  return (
    <Field label={t("howSound")} hint={t("optional")}>
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={300} aria-label={t("howSound")} placeholder={t("wishPlaceholder")} className={`${inputClass} h-12`} />
    </Field>
  );
}

function Slider({ label, value, min, max, step = 1, text, onChange, low, high }: { label: string; value: number; min: number; max: number; step?: number; text: string; onChange: (v: number) => void; low?: string; high?: string }) {
  return (
    <Field label={label} hint={text}>
      <div className="flex h-11 items-center">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} className="sm-range w-full" />
      </div>
      {(low || high) && (
        <span className="flex justify-between text-[13px] text-muted" aria-hidden>
          <span>{low}</span>
          <span>{high}</span>
        </span>
      )}
    </Field>
  );
}

function LanguageField({ value, onChange }: { value: Language; onChange: (l: Language) => void }) {
  const t = useT("toolForms");
  return (
    <Field label={t("language")}>
      <ChipRow label={t("language")} values={LANGUAGES} value={value} text={(l) => t(l)} onChange={onChange} />
    </Field>
  );
}

/** Style and language, for a recording we know nothing about. A song brings its own. */
function useUnknown(picked: PickedSource) {
  const [genre, setGenre] = useState<Genre>("pop");
  const [language, setLanguage] = useState<Language>("hindi");
  const known = !!picked.song;
  return {
    params: known ? {} : { genre, language },
    fields: known ? null : (
      <>
        <StylePicker value={genre} mood="happy" onChange={setGenre} />
        <LanguageField value={language} onChange={setLanguage} />
      </>
    ),
  };
}

// ---------- change singer ----------

function SingerForm({ info, onParams }: FormProps) {
  const own = useHasVoiceRecording();
  const voices = info?.voices ?? [];
  const [voice, setVoice] = useState("");
  const [semitones, setSemitones] = useState(0);
  const t = useT("toolForms");
  useReport(onParams, voice ? { voice, semitones } : null);
  const steps = Math.abs(semitones);
  return (
    <>
      <Field label={t("newSinger")} hint={t("newSingerHint")}>
        <div className="grid gap-2 sm:grid-cols-2">
          {own && <ChoiceRow on={voice === "mine"} title={t("myVoice")} sub={t("fromVoiceTest")} onClick={() => setVoice("mine")} />}
          {voices.map((v) => (
            <ChoiceRow key={v.id} on={voice === v.id} title={v.name} sub={v.description} onClick={() => setVoice(v.id)} side={<VoiceSample voice={v} />} />
          ))}
        </div>
        {!own && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3">
            <p className="text-sm text-muted">{t("wantOwnVoice")}</p>
            <LinkButton href="/app/voice-test" variant="secondary" size="sm" className="!h-11">
              {t("voiceTest")}
            </LinkButton>
          </div>
        )}
      </Field>
      <Slider
        label={t("higherLower")}
        min={-12}
        max={12}
        value={semitones}
        onChange={setSemitones}
        text={semitones === 0 ? t("fitsVoice") : t(semitones > 0 ? (steps === 1 ? "stepUp" : "stepsUp") : steps === 1 ? "stepDown" : "stepsDown", { count: steps })}
        low={t("lower")}
        high={t("higher")}
      />
    </>
  );
}

function VoiceSample({ voice }: { voice: AiVoiceChoice }) {
  const t = useT("toolForms");
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  useStopSound(audio);
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) return el.pause();
    for (const other of document.querySelectorAll("audio")) if (other !== el) other.pause();
    el.currentTime = 0;
    el.play().catch(() => setPlaying(false));
  };
  return (
    <>
      <audio ref={audio} src={voice.url} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <button type="button" onClick={toggle} aria-label={t(playing ? "stopVoice" : "playVoice", { name: voice.name })} className="mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-accent hover:bg-fg/[0.06]">
        {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
      </button>
    </>
  );
}

// ---------- split ----------

function StemsForm({ info, onParams }: FormProps) {
  const four = info?.fourStems ?? false;
  const [parts, setParts] = useState<2 | 4>(2);
  const t = useT("toolForms");
  useReport(onParams, { parts });
  return (
    <Field label={t("parts")}>
      <div className="grid gap-2">
        <ChoiceRow on={parts === 2} title={t("twoParts")} sub={t("twoPartsSub")} onClick={() => setParts(2)} />
        <ChoiceRow on={parts === 4} title={t("fourParts")} sub={four ? t("fourPartsSub") : t("fourPartsOff")} disabled={!four} onClick={() => setParts(4)} />
      </div>
    </Field>
  );
}

// ---------- extend ----------

function ExtendForm({ picked, onParams }: FormProps) {
  const t = useT("toolForms");
  const unknown = useUnknown(picked);
  const total = Math.floor(picked.durationMs / 1000);
  const [seconds, setSeconds] = useState(30);
  const [early, setEarly] = useState(false);
  const [from, setFrom] = useState(Math.max(1, total - 10));
  const [lyrics, setLyrics] = useState("");
  const [prompt, setPrompt] = useState("");
  useReport(onParams, { seconds, ...(early ? { fromMs: from * 1000 } : {}), lyrics: clean(lyrics), prompt: clean(prompt), ...unknown.params });
  return (
    <>
      <Slider label={t("howLonger")} min={10} max={120} step={5} value={seconds} onChange={setSeconds} text={t("seconds", { count: seconds })} />
      <div>
        <Toggle checked={early} onChange={setEarly} label={t("startBefore")} />
        {early && (
          <div className="mt-3">
            <Slider label={t("newStartsAt")} min={1} max={Math.max(1, total)} value={from} onChange={setFrom} text={formatMs(from * 1000)} />
            <p className="text-[13px] text-muted">{t("replacedAfter")}</p>
          </div>
        )}
      </div>
      <Words label={t("newWords")} hint={t("optional")} value={lyrics} onChange={setLyrics} placeholder={t("newWordsPlaceholder")} />
      <Wish value={prompt} onChange={setPrompt} />
      {unknown.fields}
    </>
  );
}

// ---------- remix ----------

function RemixForm({ picked, onParams }: FormProps) {
  const t = useT("toolForms");
  const [genre, setGenre] = useState<Genre>(picked.song?.genre ?? "pop");
  const [language, setLanguage] = useState<Language>("hindi");
  const [closeness, setCloseness] = useState(60);
  const [lyrics, setLyrics] = useState("");
  const [prompt, setPrompt] = useState("");
  useReport(onParams, { genre, strength: closeness / 100, lyrics: clean(lyrics), prompt: clean(prompt), ...(picked.song ? {} : { language }) });
  return (
    <>
      <StylePicker value={genre} mood={picked.song?.mood ?? "happy"} onChange={setGenre} />
      <Slider label={t("howClose")} min={10} max={100} step={5} value={closeness} onChange={setCloseness} text={`${closeness}%`} low={t("freer")} high={t("closer")} />
      <Wish value={prompt} onChange={setPrompt} />
      {!picked.song && <LanguageField value={language} onChange={setLanguage} />}
      <Words
        label={t("words")}
        hint={t("optional")}
        value={lyrics}
        onChange={setLyrics}
        placeholder={picked.song ? t("keepWords") : t("sungWords")}
      />
    </>
  );
}

// ---------- replace ----------

const MIN_REPLACE = 3;
const MAX_REPLACE = 120;

function ReplaceForm({ picked, onParams }: FormProps) {
  const t = useT("toolForms");
  const unknown = useUnknown(picked);
  const total = Math.floor(picked.durationMs / 1000);
  const [start, setStart] = useState(Math.min(10, Math.max(0, total - 13)));
  const [end, setEnd] = useState(Math.min(total, Math.min(10, Math.max(0, total - 13)) + 10));
  const [lyrics, setLyrics] = useState("");
  const [prompt, setPrompt] = useState("");
  const length = end - start;
  const problem = length < MIN_REPLACE ? t("atLeast", { count: MIN_REPLACE }) : length > MAX_REPLACE ? t("atMost") : null;
  useReport(onParams, problem ? null : { startMs: start * 1000, endMs: end * 1000, lyrics: clean(lyrics), prompt: clean(prompt), ...unknown.params });
  const words = (picked.source.kind === "song" && picked.song ? picked.song.lines : []).filter((l) => l.startMs < end * 1000 && l.endMs > start * 1000);
  return (
    <>
      <div className="space-y-4">
        <Slider label={t("from")} min={0} max={Math.max(0, total - MIN_REPLACE)} value={start} onChange={setStart} text={formatMs(start * 1000)} />
        <Slider label={t("to")} min={MIN_REPLACE} max={total} value={end} onChange={setEnd} text={formatMs(end * 1000)} />
        {problem ? <Notice tone="warn">{problem}</Notice> : <PlayPart picked={picked} start={start} end={end} />}
        {words.length > 0 && <p className="text-sm text-muted">{t("sungHere", { words: words.map((l) => l.text).join(" / ") })}</p>}
      </div>
      <Words label={t("partWords")} hint={t("optional")} rows={3} value={lyrics} onChange={setLyrics} placeholder={picked.song ? t("keepPartWords") : t("noSinging")} />
      <Wish value={prompt} onChange={setPrompt} />
      {unknown.fields}
    </>
  );
}

/** Plays only the chosen part. */
function PlayPart({ picked, start, end }: { picked: PickedSource; start: number; end: number }) {
  const t = useT("toolForms");
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  useStopSound(audio);
  if (!picked.url) return null;
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) return el.pause();
    for (const other of document.querySelectorAll("audio")) if (other !== el) other.pause();
    el.currentTime = start;
    el.play().catch(() => setPlaying(false));
  };
  return (
    <>
      <audio
        ref={audio}
        src={picked.url}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          if (e.currentTarget.currentTime >= end) e.currentTarget.pause();
        }}
      />
      <button type="button" onClick={toggle} className="inline-flex min-h-11 items-center gap-2 rounded-xl text-[15px] font-semibold text-accent">
        {playing ? <Pause className="size-5" /> : <Play className="size-5" />} {playing ? t("stop") : t("hearPart", { count: end - start })}
      </button>
    </>
  );
}

// ---------- final polish ----------

/** Keys in "toolForms": the name, and `<name>Sub` under it. */
const PRESET_TEXT = {
  balanced: ["balanced", "balancedSub"],
  warm: ["warm", "warmSub"],
  bright: ["bright", "brightSub"],
  punchy: ["punchy", "punchySub"],
  vocal: ["vocal", "vocalSub"],
} as const satisfies Record<MasterPreset, [string, string]>;
const LOUDNESS_TEXT = {
  streaming: ["streaming", "streamingSub"],
  loud: ["loud", "loudSub"],
  club: ["club", "clubSub"],
} as const satisfies Record<MasterLoudness, [string, string]>;

function MasterForm({ choices, here, onParams }: FormProps) {
  const t = useT("toolForms");
  const [preset, setPreset] = useState<MasterPreset>("balanced");
  const [loudness, setLoudness] = useState<MasterLoudness>("streaming");
  const [matching, setMatching] = useState(false);
  const [reference, setReference] = useState<PickedSource | null>(null);
  useReport(onParams, matching ? (reference ? { reference: reference.source } : null) : { preset, loudness });
  return (
    <>
      <Toggle checked={matching} onChange={setMatching} label={t("soundLike")} />
      {matching ? (
        <Field label={t("songToMatch")} hint={t("matchHint")}>
          <SourcePicker choices={choices} value={reference} onChange={setReference} label={t("songToMatch")} here={here} />
        </Field>
      ) : (
        <>
          <Field label={t("sound")}>
            <div className="grid gap-2 sm:grid-cols-2">
              {MASTER_PRESETS.map((p) => (
                <ChoiceRow key={p} on={preset === p} title={t(PRESET_TEXT[p][0])} sub={t(PRESET_TEXT[p][1])} onClick={() => setPreset(p)} />
              ))}
            </div>
          </Field>
          <Field label={t("loudness")} hint={`${MASTER_LOUDNESS[loudness]} LUFS`}>
            <Segmented
              label={t("loudness")}
              value={loudness}
              onChange={setLoudness}
              options={(Object.keys(MASTER_LOUDNESS) as MasterLoudness[]).map((l) => ({ value: l, label: t(LOUDNESS_TEXT[l][0]), caption: t(LOUDNESS_TEXT[l][1]) }))}
            />
          </Field>
        </>
      )}
    </>
  );
}

// ---------- notes ----------

function MidiForm({ onParams }: FormProps) {
  const [what, setWhat] = useState<"melody" | "notes">("melody");
  const t = useT("toolForms");
  useReport(onParams, { what });
  return (
    <Field label={t("whatToWrite")}>
      <div className="grid gap-2">
        <ChoiceRow on={what === "melody"} title={t("melody")} sub={t("melodySub")} onClick={() => setWhat("melody")} />
        <ChoiceRow on={what === "notes"} title={t("allNotes")} sub={t("allNotesSub")} onClick={() => setWhat("notes")} />
      </div>
    </Field>
  );
}

// ---------- save as a song ----------

function SongForm({ picked, onParams }: FormProps) {
  const t = useT("toolForms");
  const [title, setTitle] = useState(picked.name.slice(0, 120));
  const [lyrics, setLyrics] = useState("");
  const unknown = useUnknown(picked);
  const known = !!picked.song?.lines.length;
  useReport(onParams, title.trim() && (known || lyrics.trim()) ? { title: title.trim(), lyrics: clean(lyrics), ...unknown.params } : null);
  return (
    <>
      <Field label={t("title")}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label={t("title")} className={`${inputClass} h-12`} />
      </Field>
      <Words
        label={t("words")}
        hint={known ? t("optional") : undefined}
        rows={8}
        value={lyrics}
        onChange={setLyrics}
        placeholder={known ? t("keepSongWords") : t("sungWordsOnly")}
      />
      {unknown.fields}
      <p className="text-sm text-muted">{t("takesMinutes")}</p>
    </>
  );
}

export const TOOL_FORMS: Record<ToolId, (props: FormProps) => React.ReactNode> = {
  singer: SingerForm,
  stems: StemsForm,
  extend: ExtendForm,
  remix: RemixForm,
  replace: ReplaceForm,
  master: MasterForm,
  midi: MidiForm,
  song: SongForm,
};
