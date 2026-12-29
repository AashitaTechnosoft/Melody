"use client";

import type { ReactNode, RefObject } from "react";
import { Flag, Loader2, Minus, Pause, Play, Plus, Repeat, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { formatMs } from "@songmate/shared";
import { Card, Toggle, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { MAX_SHIFT } from "./key";
import { BLUETOOTH_DELAY_MS, LYRICS_OFFSET_STEP_MS, MAX_LYRICS_OFFSET_MS, MAX_PHONES_DELAY_MS, PHONES_DELAY_STEP_MS } from "./clock";

const seconds = (ms: number) => `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${(Math.abs(ms) / 1000).toFixed(2)} s`;

function Stepper({ label, value, sub, minus, plus, onMinus, onPlus }: { label: string; value: string; sub: string; minus: string; plus: string; onMinus?: () => void; onPlus?: () => void }) {
  const btn = "grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-30";
  return (
    <div role="group" aria-label={label} className="flex items-center justify-between bg-card px-0.5 py-2.5 sm:gap-1 sm:px-1.5">
      <button type="button" className={btn} aria-label={minus} disabled={!onMinus} onClick={onMinus}>
        <Minus className="size-4" />
      </button>
      <div className="min-w-0 text-center" aria-live="polite">
        <p className="text-[15px] leading-tight font-semibold tabular-nums">{value}</p>
        <p className="mt-0.5 text-xs text-muted tabular-nums">{sub}</p>
      </div>
      <button type="button" className={btn} aria-label={plus} disabled={!onPlus} onClick={onPlus}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

function ToggleTile({ icon, label, sub, active, onClick, disabled }: { icon: ReactNode; label: string; sub: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      className={cx("flex min-h-16 items-center justify-center gap-3 bg-card px-3 py-2.5 text-left -outline-offset-2! transition-colors duration-150 hover:bg-card-hover disabled:opacity-40", active && "text-accent")}
    >
      {icon}
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold">{label}</span>
        <span className={cx("block truncate text-xs", active ? "text-accent" : "text-muted")}>{sub}</span>
      </span>
    </button>
  );
}

/** Key, speed, guide, loop, lyrics timing, headphones delay and the quiet switches: one grouped card. */
export function StudioControls({
  keyName,
  transpose,
  onTranspose,
  bpm,
  tempo,
  onTempo,
  guide,
  onGuide,
  looping,
  onLoop,
  click,
  onClick,
  realBand,
  onRealBand,
  bandNote,
  lyricsOffset,
  onLyricsOffset,
  phonesDelay,
  onPhonesDelay,
  pending,
}: {
  keyName: string;
  transpose: number;
  onTranspose: (n: number) => void;
  bpm: number;
  tempo: number;
  onTempo: (n: number) => void;
  guide: boolean;
  onGuide: () => void;
  looping: boolean;
  /** Missing when the song has no timed lines to loop. */
  onLoop?: () => void;
  click: boolean;
  onClick: (v: boolean) => void;
  realBand: boolean;
  /** Missing when the song has no recorded music. */
  onRealBand?: (v: boolean) => void;
  /** Why the real band isn't playing, when it should be. */
  bandNote?: string | null;
  /** This song's lyrics later (+) or earlier (−) than their times, in ms. */
  lyricsOffset: number;
  /** Missing when the song has no recording to be out of step with. */
  onLyricsOffset?: (ms: number) => void;
  /** This device's headphones delay, in ms. */
  phonesDelay: number;
  onPhonesDelay: (ms: number) => void;
  /** The song's music isn't made yet: what needs it is shown, but off. */
  pending?: boolean;
}) {
  const t = useT("singStudio");
  const step = (d: number) => Math.round((tempo + d) * 100) / 100;
  const offsetBy = (d: number) => onLyricsOffset?.(Math.max(-MAX_LYRICS_OFFSET_MS, Math.min(MAX_LYRICS_OFFSET_MS, lyricsOffset + d)));
  const delayBy = (d: number) => onPhonesDelay(Math.max(0, Math.min(MAX_PHONES_DELAY_MS, phonesDelay + d)));
  return (
    <Card className="overflow-hidden">
      {/* 1px gaps over the line colour make the dividers */}
      <div className="grid grid-cols-2 gap-px bg-line lg:grid-cols-4">
        <Stepper
          label={t("key")}
          value={keyName}
          sub={transpose === 0 ? t("original") : t("keyShift", { shift: `${transpose > 0 ? "+" : "−"}${Math.abs(transpose)}` })}
          minus={t("lowerKey")}
          plus={t("higherKey")}
          onMinus={!pending && transpose > -MAX_SHIFT ? () => onTranspose(transpose - 1) : undefined}
          onPlus={!pending && transpose < MAX_SHIFT ? () => onTranspose(transpose + 1) : undefined}
        />
        <Stepper
          label={t("tempo")}
          value={`${Math.round(tempo * 100)}%`}
          sub={bpm > 0 ? `${bpm} bpm` : t("tempoSub")}
          minus={t("slower")}
          plus={t("faster")}
          onMinus={tempo > 0.751 ? () => onTempo(Math.max(0.75, step(-0.05))) : undefined}
          onPlus={tempo < 1.249 ? () => onTempo(Math.min(1.25, step(0.05))) : undefined}
        />
        <ToggleTile icon={guide ? <Volume2 className="size-5 shrink-0" /> : <VolumeX className="size-5 shrink-0 text-muted" />} label={t("guide")} sub={guide ? t("on") : t("off")} active={guide} onClick={onGuide} disabled={pending} />
        <ToggleTile icon={<Repeat className={cx("size-5 shrink-0", !looping && "text-muted")} />} label={t("loopLine")} sub={looping ? t("on") : t("off")} active={looping} onClick={() => onLoop?.()} disabled={!onLoop} />
      </div>
      {/* When the words and the singing don't line up: this song's lyrics, or this device's headphones. */}
      <div className={cx("grid gap-px border-t border-line bg-line", onLyricsOffset || pending ? "grid-cols-2" : "grid-cols-1")}>
        {(onLyricsOffset || pending) && (
          <Stepper
            label={t("lyricsTiming")}
            value={lyricsOffset === 0 ? t("onTime") : seconds(lyricsOffset)}
            sub={lyricsOffset > 0 ? t("lyricsLaterSub") : lyricsOffset < 0 ? t("lyricsEarlierSub") : t("lyricsSub")}
            minus={t("lyricsEarlier")}
            plus={t("lyricsLater")}
            onMinus={onLyricsOffset && lyricsOffset > -MAX_LYRICS_OFFSET_MS ? () => offsetBy(-LYRICS_OFFSET_STEP_MS) : undefined}
            onPlus={onLyricsOffset && lyricsOffset < MAX_LYRICS_OFFSET_MS ? () => offsetBy(LYRICS_OFFSET_STEP_MS) : undefined}
          />
        )}
        <Stepper
          label={t("phonesDelay")}
          value={`${phonesDelay} ms`}
          sub={t("phonesDelaySub")}
          minus={t("lessDelay")}
          plus={t("moreDelay")}
          onMinus={phonesDelay > 0 ? () => delayBy(-PHONES_DELAY_STEP_MS) : undefined}
          onPlus={phonesDelay < MAX_PHONES_DELAY_MS ? () => delayBy(PHONES_DELAY_STEP_MS) : undefined}
        />
      </div>
      <div className="flex flex-wrap gap-x-6 border-t border-line px-4 [&>button]:min-h-12">
        <Toggle checked={click} onChange={onClick} label={t("metronome")} disabled={pending} />
        {(onRealBand || pending) && <Toggle checked={realBand} onChange={(v) => onRealBand?.(v)} label={t("realBand")} disabled={pending} />}
        {/* Bluetooth sound arrives about 200 ms late; the delay above fine-tunes it. */}
        <Toggle checked={phonesDelay >= BLUETOOTH_DELAY_MS / 2} onChange={(v) => onPhonesDelay(v ? BLUETOOTH_DELAY_MS : 0)} label={t("bluetooth")} />
      </div>
      {bandNote && <p className="px-4 pb-3 text-sm text-muted">{bandNote}</p>}
    </Card>
  );
}

/** Restart, play, finish and the position. Fixed to the bottom on phones, a card on wide screens. */
export function StudioTransport({
  pos,
  duration,
  loop,
  playing,
  busy,
  disabled,
  playRef,
  onSeek,
  onRestart,
  onPlay,
  onFinish,
}: {
  pos: number;
  duration: number;
  loop: [number, number] | null;
  playing: boolean;
  /** Waiting for the microphone or the music. */
  busy: boolean;
  disabled: boolean;
  playRef: RefObject<HTMLButtonElement | null>;
  onSeek: (ms: number) => void;
  onRestart: () => void;
  onPlay: () => void;
  onFinish: () => void;
}) {
  const t = useT("singStudio");
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / duration) * 100))}%`;
  const side = "flex h-14 w-18 flex-col items-center justify-center gap-1 rounded-[14px] text-xs font-medium text-muted transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-40";
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg px-4 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:static lg:rounded-[24px] lg:border-0 lg:bg-card lg:px-5 lg:py-3">
      <div className="mx-auto flex max-w-2xl flex-col lg:max-w-none lg:flex-row-reverse lg:items-center lg:gap-6">
        <div className="flex flex-1 items-center gap-3 text-xs text-muted tabular-nums">
          <span className="w-9 text-right">{formatMs(pos)}</span>
          <div className="relative h-9 flex-1 lg:h-11">
            <input
              type="range"
              min={0}
              max={duration}
              step={100}
              value={Math.min(pos, duration)}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label={t("songPosition")}
              aria-valuetext={t("posOf", { pos: formatMs(pos), total: formatMs(duration) })}
              className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
            />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-line-strong/60">
              {loop && <div className="absolute inset-y-0 bg-accent/30" style={{ left: pct(loop[0]), right: `calc(100% - ${pct(loop[1])})` }} />}
              <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: pct(pos) }} />
            </div>
            <div className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent" style={{ left: pct(pos) }} />
          </div>
          <span className="w-9">{formatMs(duration)}</span>
        </div>
        <div className="flex items-center justify-center gap-6 lg:gap-3">
          <button type="button" onClick={onRestart} disabled={disabled} className={side}>
            <RotateCcw className="size-5" /> {t("restart")}
          </button>
          <button
            ref={playRef}
            type="button"
            onClick={onPlay}
            aria-label={playing ? t("pause") : t("play")}
            disabled={disabled || busy}
            className={cx("grid size-16 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-colors duration-150 hover:bg-accent/90 active:scale-[0.98] lg:size-14", disabled && "opacity-40")}
          >
            {busy ? <Loader2 className="size-7 animate-spin" /> : playing ? <Pause className="size-7 fill-current" /> : <Play className="ml-0.5 size-7 fill-current" />}
          </button>
          <button type="button" onClick={onFinish} disabled={disabled || busy} className={side}>
            <Flag className="size-5" /> {t("finish")}
          </button>
        </div>
      </div>
    </div>
  );
}
