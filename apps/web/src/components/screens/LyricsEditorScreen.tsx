"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowLeftRight, Check, ChevronLeft, CloudUpload, Loader2, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { midiToName, type Part, type SectionKind, type SingChoice, type Song } from "@songmate/shared";
import { api, errorMessage, isApiError } from "@/lib/api";
import { cacheSong, deleteSong, keys, useVoiceProfile } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { formatShift, groupSections, isCatalog, keyAfter, languageLabel, melodyRange, nextPart, SECTION_LABEL, songHref, styleLabel, suggestedTranspose, voiceTypeLabel } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { WithSong } from "@/components/WithSong";
import { DeleteSongDialog } from "@/components/songs/DeleteSongDialog";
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

const fromSong = (s: Song): Draft => ({ title: s.title, lines: s.lines.map(({ section, text, part, spoken }) => ({ section, text, part, ...(spoken && { spoken }) })) });
const isValid = (d: Draft) => d.title.trim().length > 0 && d.lines.length > 0 && d.lines.every((l) => l.text.trim().length > 0);

export function LyricsEditorScreen({ id }: { id: string }) {
  return <WithSong id={id}>{(song) => (isCatalog(song) ? <NotEditable song={song} /> : <Editor key={song.id} song={song} />)}</WithSong>;
}

/** An existing song keeps its own words and timing. */
function NotEditable({ song }: { song: Song }) {
  const t = useT("lyricsEditor");
  return (
    <div className="mx-auto max-w-3xl animate-fade-up">
      <PageHeader title={song.title} sub={t("cantEdit")} action={<LinkButton href={songHref(song)}>{t("openSong")}</LinkButton>} />
    </div>
  );
}

/**
 * Lyrics are edited locally and saved with a debounced PUT /api/songs/:id. The server
 * re-times lines and re-numbers their ids, so inputs are keyed by position, and the local
 * draft is only replaced by server data after a section rewrite.
 */
function Editor({ song }: { song: Song }) {
  const t = useT("lyricsEditor");
  const router = useRouter();
  const profile = useVoiceProfile();
  const [draft, setDraft] = useState<Draft>(() => fromSong(song));
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<unknown>(null);
  const [regen, setRegen] = useState<SectionKind | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  /** The person's own words (Song.lyricsLocked): no AI rewrites until they unlock them. */
  const [wordsLocked, setWordsLocked] = useState(!!song.lyricsLocked);
  const [unlocking, setUnlocking] = useState(false);
  const [addKind, setAddKind] = useState<SectionKind>("bridge");
  const tSong = useT("songDetail");
  const [askDelete, setAskDelete] = useState(false);
  // Next keeps a page you leave, hidden: the popup must not still be open on it.
  useLayoutEffect(() => () => setAskDelete(false), []);

  const latest = useRef(draft);
  const editVer = useRef(0);
  const savedVer = useRef(0);
  const inflight = useRef<Promise<boolean> | null>(null);
  /** The song is being, or has been, deleted: nothing more is saved. */
  const deleted = useRef(false);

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
    if (deleted.current) return false;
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
        if (!isValid(latest.current)) setActionError(new Error(t("fillEmptyFirst")));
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

  // Lets the AI rewrite sections of the person's own words (PUT /api/songs/:id { lyricsLocked: false }).
  const unlockWords = async () => {
    setActionError(null);
    setUnlocking(true);
    try {
      if (!(await flush())) return;
      cacheSong(await api.updateSong(song.id, { lyricsLocked: false }));
      setWordsLocked(false);
    } catch (err) {
      setActionError(err);
    } finally {
      setUnlocking(false);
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

  const remove = async () => {
    // A save that lands after the delete would put the song back in the lists.
    deleted.current = true;
    try {
      await inflight.current;
      await deleteSong(song.id);
    } catch (err) {
      deleted.current = false;
      void flush();
      throw err;
    }
    router.replace("/app/search");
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
      <div className="mb-1 flex items-center justify-between gap-3">
        <Link
          href={song.status === "ready" ? `/app/songs/${song.id}` : "/app/search"}
          className="-ml-2 inline-flex h-11 items-center gap-0.5 rounded-xl pr-3 pl-1 text-[15px] font-medium text-accent hover:bg-fg/[0.04]"
        >
          <ChevronLeft className="size-5" /> {song.status === "ready" ? t("backToSong") : t("sing")}
        </Link>
        <Button variant="ghost" className="-mr-3 px-3! text-sm text-danger!" disabled={regen != null || starting} onClick={() => setAskDelete(true)}>
          <Trash2 className="size-4" aria-hidden /> {tSong("deleteSong")}
        </Button>
      </div>
      {askDelete && <DeleteSongDialog title={draft.title.trim() || song.title} onDelete={remove} onClose={() => setAskDelete(false)} />}

      <header className="mb-6">
        <input
          value={draft.title}
          maxLength={120}
          disabled={locked}
          onChange={(e) => update((d) => ({ ...d, title: e.target.value }))}
          aria-label={t("songTitle")}
          placeholder={t("songTitle")}
          className="-mx-2 w-[calc(100%+1rem)] rounded-xl bg-transparent px-2 text-[2.25rem] leading-[1.2] font-bold tracking-[-0.04em] sm:text-5xl transition-colors placeholder:text-faint hover:bg-fg/[0.03] focus-visible:bg-fg/[0.04] focus-visible:outline-offset-0"
        />
        <p className="mt-1 text-muted">
          {styleLabel(song)} · {song.isDuet ? t("duet") : t("solo")} · {languageLabel(song.language)} · {t("bpm", { count: song.bpm })}
        </p>
        {!notEditable && <SaveIndicator status={status} valid={isValid(draft)} onRetry={() => void flush()} />}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {generating && (
            <Notice tone="warn">
              {t("musicBeingMade")}{" "}
              <Link href={`/app/songs/${song.id}/generating`} className="font-semibold text-accent hover:underline">
                {t("viewProgress")}
              </Link>
            </Notice>
          )}
          {notEditable && (
            <Notice tone="warn">
              {t("cantEdit")}{" "}
              <Link href={songHref(song)} className="font-semibold text-accent hover:underline">
                {t("openSong")}
              </Link>
            </Notice>
          )}
          {status === "error" && !generating && !notEditable && saveError != null && (
            <Notice tone="error">
              {t("couldntSave", { error: errorMessage(saveError) })}{" "}
              <button type="button" onClick={() => void flush()} className="font-semibold text-accent hover:underline">
                {t("retry")}
              </button>
            </Notice>
          )}
          {wordsLocked && !notEditable && (
            <Notice>
              {t("ownWords")}{" "}
              <button type="button" disabled={locked || unlocking} onClick={() => void unlockWords()} className="font-semibold text-accent hover:underline disabled:opacity-50">
                {unlocking ? t("unlocking") : t("letAiRewrite")}
              </button>
            </Notice>
          )}
          {song.isDuet && !notEditable && <p className="text-[15px] text-muted">{t("duetHint")}</p>}

          {groups.map((g, gi) => {
            const busy = regen === g.section && firstOfKind.has(gi);
            return (
              <Card key={`${g.section}-${g.items[0].index}`} className="px-5 pt-1 pb-1">
                <div className="flex min-h-12 items-center justify-between gap-3">
                  <h2 className="text-[15px] font-bold tracking-[-0.01em]">{SECTION_LABEL[g.section]}</h2>
                  {firstOfKind.has(gi) && !wordsLocked && (
                    // The API rewrites the first block of a section kind, so later repeats get no button.
                    <Button variant="ghost" className="-mr-3 px-3! text-sm" disabled={locked} aria-label={t("rewriteSection", { section: SECTION_LABEL[g.section] })} onClick={() => void regenerate(g.section)}>
                      {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                      {busy ? t("rewriting") : t("rewrite")}
                    </Button>
                  )}
                </div>
                <ul className={cx("divide-y divide-line transition-opacity", busy && "opacity-40")}>
                  {g.items.map(({ line, index }) => (
                    <li key={index} className="flex flex-wrap items-center gap-x-2 py-1.5 sm:flex-nowrap sm:items-start">
                      <textarea
                        rows={1}
                        value={line.text}
                        placeholder={t("writeLine")}
                        maxLength={200}
                        disabled={locked}
                        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.preventDefault()}
                        onChange={(e) => setLine(index, { text: e.target.value.replace(/\s*\n\s*/g, " ") })}
                        aria-label={t("lineN", { n: index + 1 })}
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
                        aria-label={t("removeLine", { n: index + 1 })}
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
                  <Plus className="size-4" /> {t("addLine")}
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
              aria-label={t("sectionType")}
            >
              {ADDABLE.map((k) => (
                <option key={k} value={k} className="bg-bg text-fg">
                  {SECTION_LABEL[k]}
                </option>
              ))}
            </select>
            <Button variant="secondary" onClick={addSection} disabled={locked || lines.length >= MAX_LINES}>
              <Plus className="size-4" /> {t("addSection")}
            </Button>
            {song.isDuet && (
              <Button variant="secondary" onClick={swapParts} disabled={locked}>
                <ArrowLeftRight className="size-4" /> {t("swapParts")}
              </Button>
            )}
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-10 lg:self-start">
          <Card className="p-5">
            <h2 className="text-[15px] font-bold">{t("keyTitle")}</h2>
            {profile ? (
              <>
                <p className="mt-0.5 text-[13px] text-muted">
                  {t("comfortable", { voice: voiceTypeLabel(profile), low: midiToName(profile.comfortLowMidi), high: midiToName(profile.comfortHighMidi) })}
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
                            {t(c === "solo" ? "fullSong" : c === "male" ? "malePart" : c === "female" ? "femalePart" : "bothPart")}
                          </span>
                          <span className="font-semibold">{keyAfter(song, shift)}</span>
                        </div>
                        <p className="mt-0.5 text-[13px] text-muted">
                          {r ? `${t("melodyRange", { low: midiToName(r.low), high: midiToName(r.high) })} · ` : ""}
                          {formatShift(shift)}
                        </p>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-[13px] text-muted">{t("originalKey", { key: song.key })}</p>
              </>
            ) : (
              <p className="mt-0.5 text-[13px] text-muted">
                {t.rich("forKeyThatFits", {
                  link: (
                    <Link href="/app/voice-test" className="font-semibold text-accent hover:underline">
                      {t("takeVoiceTest")}
                    </Link>
                  ),
                })}
              </p>
            )}
          </Card>

          {emptyLines > 0 && (
            <Notice tone="warn">
              {emptyLines > 1 ? t("fillEmptyMany", { count: emptyLines }) : t("fillEmptyOne")}
            </Notice>
          )}
          {!draft.title.trim() && <Notice tone="warn">{t("giveTitle")}</Notice>}
          {actionError != null && !generating && !notEditable && <Notice tone="error">{errorMessage(actionError)}</Notice>}
          <Button size="lg" className="w-full" disabled={!isValid(draft) || locked || generating} onClick={() => void createMusic()}>
            {starting && <Loader2 className="size-5 animate-spin" />} {song.status === "ready" ? t("createAgain") : t("createMusic")}
          </Button>
          {song.status === "ready" && status !== "saved" && !notEditable && <p className="text-center text-[13px] text-muted">{t("newLyricsNewMusic")}</p>}
          <p className="text-center text-[13px] text-muted">
            {lines.length === 1 ? t("linesAboutOne", { seconds: Math.round(song.durationMs / 1000) }) : t("linesAboutMany", { count: lines.length, seconds: Math.round(song.durationMs / 1000) })}
          </p>
        </aside>
      </div>
    </div>
  );
}

function SaveIndicator({ status, valid, onRetry }: { status: SaveStatus; valid: boolean; onRetry: () => void }) {
  const t = useT("lyricsEditor");
  if (status === "saved")
    return (
      <p className="mt-1 flex min-h-6 items-center gap-1.5 text-[13px] text-muted">
        <Check className="size-3.5" /> {t("saved")}
      </p>
    );
  if (status === "error")
    return (
      <button type="button" onClick={onRetry} className="mt-1 flex min-h-11 items-center gap-1.5 text-[13px] text-danger hover:underline">
        <AlertTriangle className="size-3.5" /> {t("notSavedRetry")}
      </button>
    );
  return (
    <p className="mt-1 flex min-h-6 items-center gap-1.5 text-[13px] text-muted">
      {status === "saving" ? <Loader2 className="size-3.5 animate-spin" /> : <CloudUpload className="size-3.5" />}
      {status === "saving" ? t("saving") : valid ? t("unsaved") : t("fillToSave")}
    </p>
  );
}
