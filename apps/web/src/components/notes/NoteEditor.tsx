"use client";

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Download, Eraser, FolderOpen, Grid3x3, Loader2, MousePointer2, Pause, Pencil, Play, Redo2, Save, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { formatMs, MidiError, readMidi, writeMidi, type MidiData, type MidiNote } from "@songmate/shared";
import { saveFile } from "@/lib/tools";
import { InlineError } from "@/components/ApiState";
import { Button, Notice, Segmented, Toggle, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { isDirty, lastEnd, MAX_NOTES, openState, reduce, toData, type EditAction } from "./edit";
import { NotePlayer } from "./notePlayer";
import { KEYS_W, PianoRoll, type Mode } from "./PianoRoll";
import { useLeaveGuard } from "./useLeaveGuard";

const ZOOMS = [30, 50, 80, 120, 180, 270, 400];
/** Grid steps per beat. */
const DIVISIONS = [
  { value: 1, label: "1/4" },
  { value: 2, label: "1/8" },
  { value: 4, label: "1/16" },
  { value: 8, label: "1/32" },
];
const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The MIDI reader's own messages (packages/shared midi.ts), to show them in the language on screen. */
const MIDI_ERRORS = {
  "This MIDI file is cut short.": "cutShort",
  "This MIDI file is damaged.": "damaged",
  "This is not a MIDI file.": "notMidi",
} as const;

/** Edit notes on a piano grid, listen to them, and take them away as a MIDI file. */
export function NoteEditor({
  initial,
  name,
  songUrl,
  onSave,
}: {
  initial: MidiData;
  /** Of the downloaded file. */
  name: string;
  /** The recording the notes came from, to play along. */
  songUrl?: string;
  /** Without it, the notes can only be downloaded. */
  onSave?: (data: MidiData) => Promise<void>;
}) {
  const t = useT("notesEditor");
  const [state, dispatch] = useReducer(reduce, initial, openState);
  const [mode, setMode] = useState<Mode>("select");
  const [division, setDivision] = useState(4);
  const [snap, setSnap] = useState(true);
  const [zoom, setZoom] = useState(3);
  const [playing, setPlaying] = useState(false);
  const [withSong, setWithSong] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [note, setNote] = useState<string | null>(null);
  // A new file starts a new grid: scrolled to its own notes.
  const [opened, setOpened] = useState(0);
  const [bpmText, setBpmText] = useState<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const song = useRef<HTMLAudioElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const player = useRef<NotePlayer | null>(null);
  const pos = useRef(0);
  const clipboard = useRef<MidiNote[]>([]);
  const latest = useRef(state);
  const pxPerSec = ZOOMS[zoom];

  useEffect(() => {
    latest.current = state;
  });

  const dirty = isDirty(state);
  useLeaveGuard(dirty);

  const end = lastEnd(state.notes);
  const lengthMs = Math.max(end, 8000) + (60_000 / state.bpm) * 16;
  const chosen = state.notes.filter((n) => state.selected.has(n.id));

  const getPlayer = useCallback(() => (player.current ??= new NotePlayer()), []);

  const showPosition = useCallback(
    (follow: boolean) => {
      const px = (pos.current / 1000) * pxPerSec;
      if (playhead.current) playhead.current.style.transform = `translateX(${px}px)`;
      if (clock.current) clock.current.textContent = formatMs(pos.current);
      const el = scroller.current;
      if (follow && el) {
        const room = el.clientWidth - KEYS_W;
        if (px < el.scrollLeft || px > el.scrollLeft + room - 40) el.scrollLeft = Math.max(0, px - room * 0.15);
      }
    },
    [pxPerSec],
  );

  useEffect(() => showPosition(false), [showPosition, opened]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (player.current?.playing) pos.current = player.current.position();
      showPosition(true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, showPosition]);

  // Next keeps a left page alive, so it also has to show that it stopped.
  useLayoutEffect(
    () => () => {
      player.current?.stop();
      setPlaying(false);
    },
    [],
  );

  const stop = useCallback(() => {
    player.current?.stop();
    setPlaying(false);
  }, []);

  const play = useCallback(
    async (along: boolean) => {
      const el = along ? song.current : null;
      const notesEnd = lastEnd(latest.current.notes);
      const until = Math.max(notesEnd + 400, el && Number.isFinite(el.duration) ? el.duration * 1000 : 0);
      if (pos.current >= until - 100) pos.current = 0;
      setError(null);
      setPlaying(true);
      try {
        await getPlayer().play({
          notes: () => latest.current.notes,
          fromMs: pos.current,
          endMs: until,
          song: el,
          onEnd: () => {
            setPlaying(false);
            pos.current = 0;
          },
        });
      } catch {
        setPlaying(false);
        setError(new Error(along ? t("songFailed") : t("soundFailed")));
      }
    },
    [getPlayer, t],
  );

  const toggle = () => (playing ? stop() : void play(withSong));

  const seek = (ms: number) => {
    pos.current = ms;
    showPosition(false);
    if (playing) void play(withSong);
  };

  const hear = (midi: number, velocity?: number) => {
    // While playing, the edit itself is heard.
    if (!playing) void getPlayer().hear(midi, velocity).catch(() => {});
  };

  const save = async () => {
    if (!onSave || saving) return;
    const { notes, bpm } = state;
    if (!notes.length) return setError(new Error(t("keepOne")));
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      await onSave(toData({ notes, bpm }));
      dispatch({ type: "saved", notes, bpm });
      setNote(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const download = () => {
    const bytes = writeMidi(toData(state));
    saveFile(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/midi" }), `${name}.mid`);
  };

  const open = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setNote(null);
    try {
      if (f.size > MAX_FILE_BYTES) throw new MidiError(t("tooBig"));
      const data = readMidi(new Uint8Array(await f.arrayBuffer()));
      if (!data.notes.length) throw new MidiError(t("noNotes"));
      const notes = data.notes.slice(0, MAX_NOTES);
      if (dirty && !window.confirm(t("askOpen"))) return;
      stop();
      pos.current = 0;
      dispatch({ type: "open", data: { bpm: Math.min(400, Math.max(20, data.bpm)), notes } });
      setOpened((n) => n + 1);
      if (notes.length < data.notes.length) setNote(t("onlyFirst", { count: MAX_NOTES.toLocaleString("en") }));
    } catch (err) {
      const known = err instanceof MidiError ? (MIDI_ERRORS as Record<string, (typeof MIDI_ERRORS)[keyof typeof MIDI_ERRORS]>)[err.message] : undefined;
      setError(err instanceof MidiError ? (known ? new MidiError(t(known)) : err) : new Error(t("unreadable")));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select")) return;
    const cmd = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const step = 60_000 / state.bpm / division;
    const act = (a: EditAction) => dispatch(a);
    if (cmd && key === "z") act({ type: e.shiftKey ? "redo" : "undo" });
    else if (cmd && key === "y") act({ type: "redo" });
    else if (cmd && key === "a") act({ type: "selectAll" });
    else if (cmd && key === "s" && onSave) void save();
    else if (cmd && (key === "c" || key === "x") && chosen.length) {
      clipboard.current = chosen;
      if (key === "x") act({ type: "remove" });
    } else if (cmd && key === "v" && clipboard.current.length) act({ type: "paste", notes: clipboard.current, atMs: snap ? Math.round(pos.current / step) * step : pos.current });
    else if (cmd) return;
    else if (e.key === " " && !t.closest("button, a, [role=switch]")) toggle();
    else if ((e.key === "Delete" || e.key === "Backspace") && chosen.length) act({ type: "remove" });
    else if (e.key === "Escape") act({ type: "select", ids: [] });
    else if (e.key === "ArrowUp" && chosen.length) act({ type: "move", dMs: 0, dMidi: e.shiftKey ? 12 : 1 });
    else if (e.key === "ArrowDown" && chosen.length) act({ type: "move", dMs: 0, dMidi: e.shiftKey ? -12 : -1 });
    else if (e.key === "ArrowLeft" && chosen.length) act({ type: "move", dMs: -step, dMidi: 0 });
    else if (e.key === "ArrowRight" && chosen.length) act({ type: "move", dMs: step, dMidi: 0 });
    else return;
    e.preventDefault();
  };

  const commitBpm = () => {
    if (bpmText !== null && bpmText.trim()) dispatch({ type: "bpm", value: Number(bpmText) });
    setBpmText(null);
  };

  const loudness = chosen.length ? Math.round(chosen.reduce((sum, n) => sum + n.velocity, 0) / chosen.length) : 0;

  return (
    <div onKeyDown={onKeyDown} className="space-y-3">
      {songUrl && <audio ref={song} src={songUrl} preload="metadata" />}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={toggle} disabled={!state.notes.length} aria-label={playing ? t("pause") : t("play")} className="!px-4">
          {playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}
          <span ref={clock} className="min-w-10 text-left tabular-nums">
            0:00
          </span>
        </Button>
        <div className="flex">
          <IconButton label={t("undo")} disabled={!state.past.length} onClick={() => dispatch({ type: "undo" })} icon={<Undo2 />} />
          <IconButton label={t("redo")} disabled={!state.future.length} onClick={() => dispatch({ type: "redo" })} icon={<Redo2 />} />
        </div>
        <div className="flex">
          <IconButton label={t("smaller")} disabled={zoom === 0} onClick={() => setZoom((z) => z - 1)} icon={<ZoomOut />} />
          <IconButton label={t("bigger")} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => z + 1)} icon={<ZoomIn />} />
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="secondary" className="max-sm:!px-3.5" onClick={() => file.current?.click()}>
            <FolderOpen className="size-4" aria-hidden /> <span className="max-sm:sr-only">{t("openFile")}</span>
          </Button>
          <Button variant="secondary" className="max-sm:!px-3.5" onClick={download} disabled={!state.notes.length}>
            <Download className="size-4" aria-hidden /> <span className="max-sm:sr-only">{t("midiFile")}</span>
          </Button>
          {onSave && (
            <Button onClick={() => void save()} disabled={!dirty || saving}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} {t("save")}
            </Button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept=".mid,.midi,audio/midi,audio/x-midi"
          className="sr-only"
          tabIndex={-1}
          aria-label={t("midiFile")}
          onChange={(e) => {
            void open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="w-full sm:w-80">
          <Segmented
            label={t("mouseOrFinger")}
            value={mode}
            onChange={setMode}
            options={[
              { value: "select", label: t("select"), icon: <MousePointer2 className="size-4" aria-hidden /> },
              { value: "draw", label: t("draw"), icon: <Pencil className="size-4" aria-hidden /> },
              { value: "erase", label: t("erase"), icon: <Eraser className="size-4" aria-hidden /> },
            ]}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          {t("grid")}
          <select value={division} onChange={(e) => setDivision(Number(e.target.value))} className="h-11 rounded-xl bg-card px-3 text-fg">
            {DIVISIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-muted">
          {t("tempo")}
          <input
            inputMode="decimal"
            value={bpmText ?? String(state.bpm)}
            onChange={(e) => setBpmText(e.target.value)}
            onBlur={commitBpm}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitBpm();
            }}
            className="h-11 w-20 rounded-xl bg-card px-3 text-fg tabular-nums"
          />
        </label>
        <Toggle checked={snap} onChange={setSnap} label={t("snap")} />
        {songUrl && (
          <Toggle
            checked={withSong}
            onChange={(on) => {
              setWithSong(on);
              if (playing) void play(on);
            }}
            label={t("playSong")}
          />
        )}
      </div>

      {error != null && <InlineError error={error} />}
      {note && !dirty && <Notice>{note}</Notice>}

      <div tabIndex={0} role="group" aria-label={t("notesLabel", { count: state.notes.length, selected: chosen.length })} className="rounded-[18px]">
        <PianoRoll
          key={opened}
          notes={state.notes}
          selected={state.selected}
          bpm={state.bpm}
          division={division}
          snap={snap}
          mode={mode}
          pxPerSec={pxPerSec}
          lengthMs={lengthMs}
          scroller={scroller}
          playhead={playhead}
          dispatch={dispatch}
          onHear={hear}
          onSeek={seek}
        />
      </div>

      <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
        {chosen.length ? (
          <>
            <span className="text-sm text-muted tabular-nums">{t("selected", { count: chosen.length })}</span>
            <div className="flex">
              <IconButton label={t("higher")} onClick={() => dispatch({ type: "move", dMs: 0, dMidi: 1 })} icon={<ArrowUp />} />
              <IconButton label={t("lower")} onClick={() => dispatch({ type: "move", dMs: 0, dMidi: -1 })} icon={<ArrowDown />} />
              <IconButton label={t("delete")} onClick={() => dispatch({ type: "remove" })} icon={<Trash2 />} />
            </div>
            <Loudness key={[...state.selected].join()} value={loudness} onChange={(value) => dispatch({ type: "velocity", value })} />
          </>
        ) : (
          <span className="text-sm text-muted">{mode === "draw" ? t("drawHint") : mode === "erase" ? t("eraseHint") : t("selectHint")}</span>
        )}
        <Button variant="ghost" size="sm" className="ml-auto !h-11" disabled={!state.notes.length} onClick={() => dispatch({ type: "quantize", division })}>
          <Grid3x3 className="size-4" aria-hidden /> {chosen.length ? t("lineUpSelected") : t("lineUpAll")}
        </Button>
      </div>
    </div>
  );
}

/** How hard the chosen notes are played. One undo step per drag. */
function Loudness({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const t = useT("notesEditor");
  const [draft, setDraft] = useState<number | null>(null);
  const commit = () => {
    if (draft !== null) onChange(draft);
    setDraft(null);
  };
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      {t("loudness")}
      <input type="range" min={1} max={127} value={draft ?? value} onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} className="sm-range w-32" />
    </label>
  );
}

function IconButton({ label, icon, onClick, disabled }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx("grid size-11 place-items-center rounded-xl text-muted transition-colors duration-150 hover:bg-fg/[0.05] hover:text-fg disabled:pointer-events-none disabled:opacity-40 [&>svg]:size-5")}
    >
      {icon}
    </button>
  );
}
