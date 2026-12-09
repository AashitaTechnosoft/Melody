"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowLeftRight, Check, ChevronLeft, CloudUpload, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { midiToName, type Part, type SectionKind, type SingChoice, type Song } from "@songmate/shared";
import { api, errorMessage, isApiError } from "@/lib/api";
import { cacheSong, keys, useVoiceProfile } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { cap, formatShift, groupSections, isCatalog, keyAfter, melodyRange, nextPart, SECTION_LABEL, songHref, styleLabel, suggestedTranspose, voiceTypeLabel } from "@/lib/songs";
import { WithSong } from "@/components/WithSong";
import { rememberJob } from "@/components/songs/generation";
import { Button, Card, LinkButton, Notice, PageHeader, PartDot, PartTag, cx } from "@/components/ui";

const ADDABLE: SectionKind[] = ["verse", "prechorus", "chorus", "bridge", "outro"];
const MAX_LINES = 80;
const SAVE_DELAY_MS = 800;

interface EditLine {
  section: SectionKind;
  text: string;
  part: Part;
}
interface Draft {
  title: string;
  lines: EditLine[];
}
type SaveStatus = "saved" | "pending" | "saving" | "error";

const fromSong = (s: Song): Draft => ({ title: s.title, lines: s.lines.map(({ section, text, part }) => ({ section, text, part })) });
const isValid = (d: Draft) => d.title.trim().length > 0 && d.lines.length > 0 && d.lines.every((l) => l.text.trim().length > 0);

export function LyricsEditorScreen({ id }: { id: string }) {
  return <WithSong id={id}>{(song) => (isCatalog(song) ? <NotEditable song={song} /> : <Editor key={song.id} song={song} />)}</WithSong>;
}

/** An existing song keeps its own words and timing. */
function NotEditable({ song }: { song: Song }) {
  return (
    <div className="mx-auto max-w-3xl animate-fade-up">
      <PageHeader title={song.title} sub="Existing songs can't be edited." action={<LinkButton href={songHref(song)}>Open song</LinkButton>} />
    </div>
  );
}

/**
 * Lyrics are edited locally and saved with a debounced PUT /api/songs/:id. The server
 * re-times lines and re-numbers their ids, so inputs are keyed by position, and the local
 * draft is only replaced by server data after a section rewrite.
 */
function Editor({ song }: { song: Song }) {
  const router = useRouter();
  const profile = useVoiceProfile();
  const [draft, setDraft] = useState<Draft>(() => fromSong(song));
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<unknown>(null);
  const [regen, setRegen] = useState<SectionKind | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  const [addKind, setAddKind] = useState<SectionKind>("bridge");

  const latest = useRef(draft);
  const editVer = useRef(0);
  const savedVer = useRef(0);
  const inflight = useRef<Promise<boolean> | null>(null);

  const update = (fn: (d: Draft) => Draft) => {
    const next = fn(latest.current);
    latest.current = next;
    editVer.current += 1;
    setDraft(next);
    setStatus("pending");
    setActionError(null);
  };

  /** Save pending edits. Resolves true when the server has everything the user typed. */
  const flush = useCallback(async (): Promise<boolean> => {
    while (inflight.current) await inflight.current;
    const d = latest.current;
    const v = editVer.current;
    if (v === savedVer.current) return true;
    if (!isValid(d)) return false;
    setStatus("saving");
    const run = (async () => {
      try {
        const saved = await api.updateSong(song.id, { title: d.title.trim(), lines: d.lines.map((l) => ({ ...l, text: l.text.trim() })) });
        savedVer.current = Math.max(savedVer.current, v);
        cacheSong(saved);
        setSaveError(null);
        setStatus(editVer.current === v ? "saved" : "pending");
        return true;
      } catch (err) {
        setSaveError(err);
        setStatus("error");
        return false;
      }
    })();
    inflight.current = run;
    try {
      return await run;
    } finally {
      inflight.current = null;
    }
  }, [song.id]);

  // Debounced autosave.
  useEffect(() => {
    if (status !== "pending" || !isValid(draft)) return;
    const t = setTimeout(() => void flush(), SAVE_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft, status, flush]);

  // Best-effort save when leaving the page, and a browser warning for unsaved edits.
  useEffect(() => () => void flush(), [flush]);
  useEffect(() => {
    if (status === "saved" || isApiError(saveError, "catalog_song")) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status, saveError]);

  const lines = draft.lines;
  const setLine = (i: number, patch: Partial<EditLine>) => update((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i: number) => lines.length > 1 && update((d) => ({ ...d, lines: d.lines.filter((_, j) => j !== i) }));
  const addLine = (afterIndex: number, section: SectionKind) => {
    if (lines.length >= MAX_LINES) return;
    const prev = lines[afterIndex];
    const part: Part = !song.isDuet ? "both" : prev ? (prev.part === "male" ? "female" : "male") : "male";
    update((d) => ({ ...d, lines: [...d.lines.slice(0, afterIndex + 1), { section, text: "", part }, ...d.lines.slice(afterIndex + 1)] }));
  };
  const addSection = () => {
    const parts: Part[] = song.isDuet ? (addKind === "chorus" || addKind === "outro" ? ["both", "both"] : ["male", "female"]) : ["both", "both"];
    update((d) => ({ ...d, lines: [...d.lines, ...parts.slice(0, MAX_LINES - d.lines.length).map((part) => ({ section: addKind, text: "", part }))] }));
  };
  const swapParts = () =>
    update((d) => ({ ...d, lines: d.lines.map((l) => ({ ...l, part: l.part === "male" ? "female" : l.part === "female" ? "male" : "both" })) }));

  // POST /api/songs/:id/regenerate-section rewrites the first block of that section kind.
  const regenerate = async (section: SectionKind) => {
    setActionError(null);
    setRegen(section);
    try {
      if (!(await flush())) {
        if (!isValid(latest.current)) setActionError(new Error("Fill or delete the empty lines first."));
        return;
      }
      const s = await api.regenerateSection(song.id, section);
      const next = fromSong(s);
      latest.current = next;
      editVer.current += 1;
      savedVer.current = editVer.current;
      cacheSong(s);
      setDraft(next);
      setStatus("saved");
    } catch (err) {
      setActionError(err);
    } finally {
      setRegen(null);
    }
  };

  // Save, start the job (POST /api/songs/:id/generate → 202 {jobId}) and watch it.
  const createMusic = async () => {
    setActionError(null);
    setStarting(true);
    try {
      if (!(await flush())) return;
      const { jobId } = await api.generate(song.id);
      rememberJob(song.id, jobId);
      invalidate(keys.songs, keys.song(song.id));
      router.push(`/app/songs/${song.id}/generating?job=${encodeURIComponent(jobId)}`);
    } catch (err) {
      setActionError(err);
      setStarting(false);
    }
  };

  const groups = groupSections(lines);
  const firstOfKind = new Set(groups.map((g, gi) => (groups.findIndex((x) => x.section === g.section) === gi ? gi : -1)));
  const choices: SingChoice[] = song.isDuet ? ["male", "female"] : ["solo"];
  const emptyLines = lines.filter((l) => !l.text.trim()).length;
  const generating = isApiError(saveError, "song_generating") || isApiError(actionError, "song_generating");
  // The cached song was out of date: it's an existing song, so nothing here can be saved.
  const notEditable = isApiError(saveError, "catalog_song") || isApiError(actionError, "catalog_song");
  const locked = regen != null || starting || notEditable;

  return (
    <div className="animate-fade-up">
      <Link
        href={song.status === "ready" ? `/app/songs/${song.id}` : "/app/search"}
        className="mb-1 -ml-2 inline-flex h-11 items-center gap-0.5 rounded-xl pr-3 pl-1 text-[15px] font-medium text-accent hover:bg-fg/[0.04]"
      >
        <ChevronLeft className="size-5" /> {song.status === "ready" ? "Back to song" : "Sing"}
      </Link>

      <header className="mb-6">
        <input
          value={draft.title}
          maxLength={120}
          disabled={locked}
          onChange={(e) => update((d) => ({ ...d, title: e.target.value }))}
          aria-label="Song title"
          placeholder="Song title"
          className="-mx-2 w-[calc(100%+1rem)] rounded-xl bg-transparent px-2 text-[2.25rem] leading-[1.2] font-bold tracking-[-0.04em] sm:text-5xl transition-colors placeholder:text-faint hover:bg-fg/[0.03] focus-visible:bg-fg/[0.04] focus-visible:outline-offset-0"
        />
        <p className="mt-1 text-muted">
          {styleLabel(song)} · {song.isDuet ? "Duet" : "Solo"} · {cap(song.language)} · {song.bpm} bpm
        </p>
        {!notEditable && <SaveIndicator status={status} valid={isValid(draft)} onRetry={() => void flush()} />}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {generating && (
            <Notice tone="warn">
              Music is being made, so the lyrics are locked.{" "}
              <Link href={`/app/songs/${song.id}/generating`} className="font-semibold text-accent hover:underline">
                View progress
              </Link>
            </Notice>
          )}
          {notEditable && (
            <Notice tone="warn">
              Existing songs can&apos;t be edited.{" "}
              <Link href={songHref(song)} className="font-semibold text-accent hover:underline">
                Open song
              </Link>
            </Notice>
          )}
          {status === "error" && !generating && !notEditable && saveError != null && (
            <Notice tone="error">
              Couldn&apos;t save: {errorMessage(saveError)}{" "}
              <button type="button" onClick={() => void flush()} className="font-semibold text-accent hover:underline">
                Retry
              </button>
            </Notice>
          )}
          {song.isDuet && !notEditable && <p className="text-[15px] text-muted">Tap Male / Female / Both to choose who sings.</p>}

          {groups.map((g, gi) => {
            const busy = regen === g.section && firstOfKind.has(gi);
            return (
              <Card key={`${g.section}-${g.items[0].index}`} className="px-5 pt-1 pb-1">
                <div className="flex min-h-12 items-center justify-between gap-3">
                  <h2 className="text-[15px] font-bold tracking-[-0.01em]">{SECTION_LABEL[g.section]}</h2>
                  {firstOfKind.has(gi) && (
                    // The API rewrites the first block of a section kind, so later repeats get no button.
                    <Button variant="ghost" className="-mr-3 px-3! text-sm" disabled={locked} aria-label={`Rewrite ${SECTION_LABEL[g.section]}`} onClick={() => void regenerate(g.section)}>
                      {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                      {busy ? "Rewriting…" : "Rewrite"}
                    </Button>
                  )}
                </div>
                <ul className={cx("divide-y divide-line transition-opacity", busy && "opacity-40")}>
                  {g.items.map(({ line, index }) => (
                    <li key={index} className="flex flex-wrap items-center gap-x-2 py-1.5 sm:flex-nowrap sm:items-start">
                      <textarea
                        rows={1}
                        value={line.text}
                        placeholder="Write a line…"
                        maxLength={200}
                        disabled={locked}
                        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.preventDefault()}
                        onChange={(e) => setLine(index, { text: e.target.value.replace(/\s*\n\s*/g, " ") })}
                        aria-label={`Line ${index + 1}`}
                        className={cx(
                          "field-sizing-content min-h-11 min-w-0 resize-none rounded-lg bg-transparent py-2.5 text-base leading-6 placeholder:text-faint focus-visible:bg-fg/[0.04] focus-visible:outline-offset-0 sm:-ml-2 sm:flex-1 sm:px-2",
                          song.isDuet ? "w-full" : "flex-1",
                        )}
                      />
                      {song.isDuet && <PartTag part={line.part} onClick={() => !locked && setLine(index, { part: nextPart(line.part) })} className="min-h-11 shrink-0" />}
                      <button
                        type="button"
                        onClick={() => removeLine(index)}
                        disabled={locked || lines.length <= 1}
                        aria-label={`Remove line ${index + 1}`}
                        className="-mr-3 ml-auto grid size-11 shrink-0 place-items-center rounded-xl text-faint transition-colors duration-150 hover:bg-danger/[0.08] hover:text-danger disabled:pointer-events-none disabled:opacity-30"
                      >
                        <X className="size-[18px]" />
                      </button>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="ghost"
                  className="-ml-3 px-3! text-sm"
                  onClick={() => addLine(g.items.at(-1)!.index, g.section)}
                  disabled={locked || lines.length >= MAX_LINES}
                >
                  <Plus className="size-4" /> Add a line
                </Button>
              </Card>
            );
          })}

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={addKind}
              onChange={(e) => setAddKind(e.target.value as SectionKind)}
              disabled={locked}
              className="h-11 rounded-[14px] bg-card px-4 text-[15px]"
              aria-label="Section type"
            >
              {ADDABLE.map((k) => (
                <option key={k} value={k} className="bg-bg text-fg">
                  {SECTION_LABEL[k]}
                </option>
              ))}
            </select>
            <Button variant="secondary" onClick={addSection} disabled={locked || lines.length >= MAX_LINES}>
              <Plus className="size-4" /> Add section
            </Button>
            {song.isDuet && (
              <Button variant="secondary" onClick={swapParts} disabled={locked}>
                <ArrowLeftRight className="size-4" /> Swap male and female
              </Button>
            )}
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-10 lg:self-start">
          <Card className="p-5">
            <h2 className="text-[15px] font-bold">Key for your voice</h2>
            {profile ? (
              <>
                <p className="mt-0.5 text-[13px] text-muted">
                  {voiceTypeLabel(profile)}, comfortable {midiToName(profile.comfortLowMidi)} to {midiToName(profile.comfortHighMidi)}
                </p>
                <ul className="mt-2 divide-y divide-line">
                  {choices.map((c) => {
                    const r = melodyRange(song, c);
                    const shift = suggestedTranspose(song, c, profile);
                    return (
                      <li key={c} className="py-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="flex items-center gap-2 text-[15px]">
                            {c !== "solo" && <PartDot part={c as Part} className="size-2!" />}
                            {c === "solo" ? "Full song" : `${cap(c)} part`}
                          </span>
                          <span className="font-semibold">{keyAfter(song, shift)}</span>
                        </div>
                        <p className="mt-0.5 text-[13px] text-muted">
                          {r ? `Melody ${midiToName(r.low)} to ${midiToName(r.high)} · ` : ""}
                          {formatShift(shift)}
                        </p>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-[13px] text-muted">Original key {song.key}</p>
              </>
            ) : (
              <p className="mt-0.5 text-[13px] text-muted">
                <Link href="/app/voice-test" className="font-semibold text-accent hover:underline">
                  Take the voice test
                </Link>{" "}
                for a key that fits you.
              </p>
            )}
          </Card>

          {emptyLines > 0 && (
            <Notice tone="warn">
              Fill or remove {emptyLines} empty line{emptyLines > 1 ? "s" : ""}
            </Notice>
          )}
          {!draft.title.trim() && <Notice tone="warn">Give your song a title</Notice>}
          {actionError != null && !generating && !notEditable && <Notice tone="error">{errorMessage(actionError)}</Notice>}
          <Button size="lg" className="w-full" disabled={!isValid(draft) || locked || generating} onClick={() => void createMusic()}>
            {starting && <Loader2 className="size-5 animate-spin" />} {song.status === "ready" ? "Create music again" : "Create music"}
          </Button>
          {song.status === "ready" && status !== "saved" && !notEditable && <p className="text-center text-[13px] text-muted">New lyrics need new music.</p>}
          <p className="text-center text-[13px] text-muted">
            {lines.length} {lines.length === 1 ? "line" : "lines"} · about {Math.round(song.durationMs / 1000)} s
          </p>
        </aside>
      </div>
    </div>
  );
}

function SaveIndicator({ status, valid, onRetry }: { status: SaveStatus; valid: boolean; onRetry: () => void }) {
  if (status === "saved")
    return (
      <p className="mt-1 flex min-h-6 items-center gap-1.5 text-[13px] text-muted">
        <Check className="size-3.5" /> Saved
      </p>
    );
  if (status === "error")
    return (
      <button type="button" onClick={onRetry} className="mt-1 flex min-h-11 items-center gap-1.5 text-[13px] text-danger hover:underline">
        <AlertTriangle className="size-3.5" /> Not saved · Retry
      </button>
    );
  return (
    <p className="mt-1 flex min-h-6 items-center gap-1.5 text-[13px] text-muted">
      {status === "saving" ? <Loader2 className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />}
      {status === "saving" ? "Saving…" : valid ? "Unsaved changes" : "Fill the empty lines to save"}
    </p>
  );
}
