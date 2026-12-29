"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import { Button, Card, cx } from "@/components/ui";
import { afterTake } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { silenceAppSounds } from "@/lib/audio/appSounds";
import { getAudioContext } from "@/lib/audio/mic";
import { canSaveMix, decodeParts, DEFAULT_MIX, encodeOggOpus, playMix, renderMix, VOICE_EFFECTS, type DecodedParts, type MixSettings, type TakeParts } from "@/lib/audio/takeMix";
import { recordings } from "@/lib/recordings";

const EFFECT_KEY = { none: "fxNone", studio: "fxStudio", hall: "fxHall", echo: "fxEcho" } as const;

function Slider({ label, value, shown, min, max, step, onChange }: { label: string; value: number; shown: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-sm font-semibold">
        {label}
        <span className="font-normal text-muted tabular-nums">{shown}</span>
      </span>
      <input type="range" className="h-9 w-full cursor-pointer accent-accent" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Right after singing: the voice effect, how loud each side is and the voice's timing, heard at once and saved. */
export function MixPanel({ takeId, parts }: { takeId: string; parts: TakeParts }) {
  const t = useT("takeReview");
  const [settings, setSettings] = useState<MixSettings>(DEFAULT_MIX);
  const [playing, setPlaying] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const decoded = useRef<Promise<DecodedParts> | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  /** Changes on every play and stop, so an older one can tell it is over. */
  const turn = useRef(0);

  const load = async () => {
    const ctx = await getAudioContext();
    return (decoded.current ??= decodeParts(ctx, parts));
  };
  const stop = () => {
    turn.current++;
    stopRef.current?.();
    stopRef.current = null;
    setPlaying(false);
  };
  const play = async (s: MixSettings) => {
    stop();
    const mine = turn.current;
    silenceAppSounds();
    setPlaying(true);
    try {
      const audio = await load();
      const ctx = await getAudioContext();
      if (turn.current !== mine) return;
      const mix = playMix(ctx, audio, s);
      stopRef.current = mix.stop;
      void mix.ended.then(() => turn.current === mine && stop());
    } catch {
      if (turn.current === mine) stop();
      setState("failed");
    }
  };
  // Next keeps the page alive (hidden) after leaving it: stop the sound.
  useLayoutEffect(
    () => () => {
      turn.current++;
      stopRef.current?.();
    },
    [],
  );

  const change = (patch: Partial<MixSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    setState("idle");
  };

  const save = async () => {
    stop();
    setState("saving");
    try {
      const file = await encodeOggOpus(await renderMix(await load(), settings));
      recordings.set(takeId, URL.createObjectURL(file));
      const take = await recordings.upload(takeId);
      if (take) afterTake(take);
      setState(take ? "saved" : "failed");
    } catch (err) {
      console.warn("[mix] save failed", err);
      setState("failed");
    }
  };

  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const seconds = (ms: number) => `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${(Math.abs(ms) / 1000).toFixed(2)} s`;

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="text-base font-bold tracking-[-0.01em]">{t("mixTitle")}</h2>
        <p className="text-sm text-muted">{t("mixSub")}</p>
      </div>
      <div role="group" aria-label={t("effect")} className="grid grid-cols-4 gap-1.5">
        {VOICE_EFFECTS.map((effect) => (
          <button
            key={effect}
            type="button"
            aria-pressed={settings.effect === effect}
            onClick={() => {
              change({ effect });
              void play({ ...settings, effect });
            }}
            className={cx("min-h-11 rounded-full px-1 text-sm font-semibold transition-colors duration-150", settings.effect === effect ? "bg-accent text-accent-ink" : "bg-fg/[0.06] hover:bg-fg/10")}
          >
            {t(EFFECT_KEY[effect])}
          </button>
        ))}
      </div>
      <Slider label={t("voiceVolume")} value={settings.voice} shown={percent(settings.voice)} min={0} max={2} step={0.05} onChange={(voice) => change({ voice })} />
      <Slider label={t("musicVolume")} value={settings.music} shown={percent(settings.music)} min={0} max={2} step={0.05} onChange={(music) => change({ music })} />
      <Slider label={t("voiceSync")} value={settings.syncMs} shown={seconds(settings.syncMs)} min={-500} max={500} step={20} onChange={(syncMs) => change({ syncMs })} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => (playing ? stop() : void play(settings))}>
          {playing ? <Square className="size-4 fill-current" /> : <Play className="size-4 fill-current" />} {t(playing ? "stopMix" : "hearMix")}
        </Button>
        {canSaveMix() && (
          <Button onClick={() => void save()} disabled={state === "saving" || recordings.uploadState(takeId) === "uploading"}>
            {state === "saving" && <Loader2 className="size-4 animate-spin" />} {t("saveMix")}
          </Button>
        )}
      </div>
      {(state === "saved" || state === "failed") && (
        <p role="status" className={cx("text-sm", state === "saved" ? "text-muted" : "text-danger")}>
          {t(state === "saved" ? "mixSaved" : "mixFailed")}
        </p>
      )}
    </Card>
  );
}
