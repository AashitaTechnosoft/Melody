"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, BookOpen, Check, Clapperboard, Copy, Crosshair, Download, FileClock, Highlighter, ImagePlus, Loader2, Music, Pause, Play, Save, Share2, Shuffle, SlidersHorizontal, Type, X } from "lucide-react";
import { isRtl, SHAYARI_LIMITS, shayariAsText, type SaveShayariInput, type Shayari, type Song } from "@songmate/shared";
import { errorMessage, isApiError } from "@/lib/api";
import { keys, saveShayari, useSongs } from "@/lib/data";
import { peekQuery } from "@/lib/query";
import { coverCrop, makeCanvas, PICTURE_SHAPES, pictureFileName, type PictureShape } from "@/lib/lyricPicture";
import { LyricVideoError } from "@/lib/lyricVideo";
import { keepPhoto, loadPhoto } from "@/lib/photoStore";
import { archiveShayari } from "@/lib/pictureApi";
import { highlightSpans, type Box, type Place, type Span, type TextMark } from "@/lib/pictureText";
import { BACKGROUNDS, cardFontReady, fromLine, MEANINGS_ON_CARD, NAME_SIZES, ORNAMENTS, prepareCard, readDesign, SONG_LENGTHS, TITLE_LINE, titleSpans, toLine, type CardWords, type ShayariCard, type ShayariDesign, type SongLength } from "@/lib/shayariCard";
import { fontFor, fontsFor, SHAYARI_FONTS } from "@/lib/shayariFonts";
import { cutMusic, decodeMusic, makeShayariVideo, revealAt, type ShayariMusic } from "@/lib/shayariVideo";
import { Button, Chip, Field, Notice, Segmented, Toggle, cx } from "@/components/ui";
import { MenuButton, Slider } from "@/components/picture/controls";
import { FilterPanel, FontPanel } from "@/components/picture/panels";
import { PreviewCanvas } from "@/components/picture/PreviewCanvas";
import { WordStyler } from "@/components/picture/WordStyler";

const INPUT = "w-full rounded-[14px] bg-card px-4 py-3 text-[15px] text-fg placeholder:text-faint";

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

type Status = "draft" | "final";

/** Where the song of the video comes from, and that song decoded. */
type Source = { key: string; music: ShayariMusic; songId: string | null };

function useMusic() {
  const [source, setSource] = useState<Source | null>(null);
  const [result, setResult] = useState<{ key: string; full: AudioBuffer | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!source) return;
    const ctrl = new AbortController();
    decodeMusic(source.music, ctrl.signal).then(
      (full) => setResult({ key: source.key, full, error: null }),
      (err) => {
        if (!ctrl.signal.aborted) setResult({ key: source.key, full: null, error: err instanceof LyricVideoError ? err.message : "This music could not be opened." });
      },
    );
    return () => ctrl.abort();
  }, [source]);
  const current = result && source && result.key === source.key ? result : null;
  return { source, setSource, full: current?.full ?? null, error: current?.error ?? null, loading: !!source && !current };
}

/** Where a song's chorus starts: the best part to play under a shayari. */
const chorusStart = (song: Song) => song.lines.find((l) => l.section === "chorus" && l.endMs > l.startMs)?.startMs ?? 0;

const playable = (s: Song) => s.status === "ready" && !!s.audio?.full;

/**
 * The result page of a shayari: how the card looks, a song for a video, and the ways to keep and send it.
 * Saves to `id` (made by the caller, a UUID). Photos and device audio never leave the device: a photo is kept
 * on this device under the shayari's id, so a saved draft opens with it again.
 */
export function ShayariStudio({
  id,
  initial,
  saved: savedAtStart,
  onChange,
  onSaved,
  footer,
}: {
  id: string;
  initial: SaveShayariInput;
  /** Whether `initial` is already saved as it is. */
  saved: boolean;
  /** Every change, so a draft can be kept. */
  onChange?: (input: SaveShayariInput) => void;
  onSaved?: (s: Shayari) => void;
  footer?: ReactNode;
}) {
  const { language, theme, penName } = initial;
  const rtl = isRtl(language);
  const [title, setTitle] = useState(initial.title);
  const [lines, setLines] = useState(initial.lines);
  const glossary = initial.glossary;
  const [design, setDesign] = useState<ShayariDesign>(() => readDesign(initial.design, language, theme, penName));
  const [songId, setSongId] = useState(initial.songId);
  // The AI's special words, status and archive flag of a saved one: from the caller, else from the copy the page loaded.
  const [stored] = useState(() => peekQuery<Shayari>(keys.shayari(id)));
  const [highlights] = useState<string[]>(() => initial.highlights ?? stored?.highlights ?? []);

  const input: SaveShayariInput = useMemo(
    () => ({ ...initial, title: title.trim(), lines: lines.map((l) => l.trim()), highlights, design: design as unknown as Record<string, unknown>, songId: design.song ? songId : null }),
    [initial, title, lines, highlights, design, songId],
  );
  const inputKey = JSON.stringify(input);
  /** What was saved last, and as what. */
  const [savedAs, setSavedAs] = useState<{ key: string; status: Status } | null>(() => (savedAtStart ? { key: inputKey, status: initial.status ?? stored?.status ?? "final" } : null));
  const [saving, setSaving] = useState<Status | null>(null);
  const [archived, setArchived] = useState(initial.archived ?? stored?.archived ?? false);
  const [archiving, setArchiving] = useState<"confirm" | "busy" | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => onChangeRef.current?.(input), [input]);

  const words: CardWords = useMemo(() => ({ title, lines, glossary, language, highlights }), [title, lines, glossary, language, highlights]);
  /** Anything changed: the preview stops and a video being made for the old card is dropped. */
  const touch = () => {
    stopPreview();
    cancelFilm();
    setNote(null);
  };
  const patch = (p: Partial<ShayariDesign>) => {
    touch();
    setDesign((d) => ({ ...d, ...p }));
  };

  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<ShayariCard | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [fits, setFits] = useState(true);
  /** Where the words are on the card, for the outline to drag them by. */
  const [box, setBox] = useState<Box | null>(null);
  /** The picture, made ahead of time: Safari only shares straight from a click. */
  const [png, setPng] = useState<File | null>(null);
  const [note, setNote] = useState<{ tone: "info" | "error"; text: ReactNode } | null>(null);
  const [meaningsOpen, setMeaningsOpen] = useState(false);
  const [wordsOpen, setWordsOpen] = useState(false);
  const [menu, setMenu] = useState<"font" | "filters" | null>(null);
  const [styling, setStyling] = useState(false);
  const openMenu = (m: "font" | "filters") => (open: boolean) => setMenu(open ? m : null);

  const shownPhoto = design.background === "photo" ? photo : null;
  const fileName = pictureFileName(title.trim() || "shayari").replace("-songmate", "-shayari");

  // A saved draft on a photo: the photo comes back from this device, if it was chosen here, or else from
  // the server when the card was made with one of the idea's photos.
  const [wantsPhoto] = useState(() => (design.background === "photo" ? { url: design.photoUrl } : null));
  useEffect(() => {
    if (!wantsPhoto) return;
    let live = true;
    void (async () => {
      let p = await loadPhoto(`shayari:${id}`);
      if (!p && wantsPhoto.url) {
        try {
          const res = await fetch(wantsPhoto.url);
          if (res.ok) p = await createImageBitmap(await res.blob());
          if (p) void keepPhoto(`shayari:${id}`, p);
        } catch {
          // Gone or unreachable: the card shows its drawn background until a photo is chosen.
        }
      }
      if (live && p) setPhoto((old) => old ?? p);
    })();
    return () => {
      live = false;
    };
  }, [id, wantsPhoto]);

  // Draw the card whenever it changes, then make the PNG on a canvas of its own.
  useEffect(() => {
    let stale = false;
    let timer = 0;
    void cardFontReady(words, design).then(() => {
      if (stale || !canvas.current) return;
      const made = prepareCard(canvas.current, words, design, shownPhoto);
      card.current = made;
      made.draw();
      setFits(made.fits);
      setBox(made.movable ? made.place().box : null);
      setPng(null);
      timer = window.setTimeout(() => {
        const out = makeCanvas(1, 1);
        prepareCard(out, words, design, shownPhoto).draw();
        out.toBlob((blob) => {
          if (!stale && blob) setPng(new File([blob], fileName, { type: "image/png" }));
        }, "image/png");
      }, 250);
    });
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [words, design, shownPhoto, fileName]);

  // ---- music
  const songsQ = useSongs();
  const songs = useMemo(() => (songsQ.data ?? []).filter(playable), [songsQ.data]);
  const music = useMusic();
  const [musicOpen, setMusicOpen] = useState(!!design.song);
  const [mode, setMode] = useState<"song" | "file">(initial.songId || !design.song ? "song" : "file");
  // The saved song comes back once the song list is here.
  const [restored, setRestored] = useState(false);
  if (!restored && songsQ.data) {
    setRestored(true);
    const song = initial.songId ? songs.find((s) => s.id === initial.songId) : undefined;
    if (song && design.song) music.setSource({ key: `song:${song.id}`, music: { kind: "song", url: song.audio!.full!, title: song.title }, songId: song.id });
  }
  const durationMs = music.full ? music.full.duration * 1000 : 0;

  const pickSong = (song: Song) => {
    stopPreview();
    setSongId(song.id);
    music.setSource({ key: `song:${song.id}`, music: { kind: "song", url: song.audio!.full!, title: song.title }, songId: song.id });
    patch({ song: { startMs: chorusStart(song), lengthSec: design.song?.lengthSec ?? 30 } });
  };
  const pickFile = (file: File | undefined) => {
    if (!file) return;
    stopPreview();
    setSongId(null);
    music.setSource({ key: `file:${file.name}:${file.size}:${file.lastModified}`, music: { kind: "file", file }, songId: null });
    patch({ song: { startMs: 0, lengthSec: design.song?.lengthSec ?? 30 } });
  };
  const removeSong = () => {
    stopPreview();
    setSongId(null);
    music.setSource(null);
    patch({ song: null });
  };

  // ---- preview: the card comes alive with the music
  const playing = useRef<{ ac: AudioContext; frame: number } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  function stopPreview() {
    const p = playing.current;
    if (!p) return;
    playing.current = null;
    cancelAnimationFrame(p.frame);
    void p.ac.close();
    setPreviewing(false);
    card.current?.draw();
  }
  useEffect(() => () => stopPreview(), []);

  const preview = async () => {
    if (!music.full || !design.song) return;
    stopPreview();
    // Made in the click itself, or Safari keeps it silent.
    const ac = new AudioContext();
    const p = { ac, frame: 0 };
    playing.current = p;
    setPreviewing(true);
    const clip = await cutMusic(music.full, design.song.startMs, design.song.lengthSec);
    if (playing.current !== p) return;
    const src = ac.createBufferSource();
    src.buffer = clip;
    src.connect(ac.destination);
    src.start();
    const t0 = ac.currentTime;
    const total = clip.duration * 1000;
    const tick = () => {
      if (playing.current !== p) return;
      const ms = (ac.currentTime - t0) * 1000;
      card.current?.draw(revealAt(ms, card.current.steps, total));
      if (ms < total) p.frame = requestAnimationFrame(tick);
      else stopPreview();
    };
    p.frame = requestAnimationFrame(tick);
  };

  // ---- video
  const filmKey = `${inputKey}|${music.source?.key ?? ""}|${photo ? "p" : ""}`;
  const [film, setFilm] = useState<{ key: string; file: File; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const making = useRef<AbortController | null>(null);
  const shownFilm = film?.key === filmKey ? film : null;
  useEffect(() => {
    if (film) return () => URL.revokeObjectURL(film.url);
  }, [film]);
  useEffect(() => () => making.current?.abort(), []);

  const makeFilm = async () => {
    if (!music.full || !design.song) return;
    stopPreview();
    const control = new AbortController();
    making.current = control;
    setNote(null);
    setProgress(0);
    try {
      const clip = await cutMusic(music.full, design.song.startMs, design.song.lengthSec);
      const file = await makeShayariVideo(words, design, shownPhoto, clip, { signal: control.signal, onProgress: (d) => !control.signal.aborted && setProgress(d) });
      if (!control.signal.aborted) setFilm({ key: filmKey, file, url: URL.createObjectURL(file) });
    } catch (err) {
      if (control.signal.aborted) return;
      console.error("shayari video", err);
      setNote({ tone: "error", text: err instanceof LyricVideoError ? err.message : "The video could not be made. Please try again." });
    } finally {
      if (making.current === control) {
        making.current = null;
        setProgress(null);
      }
    }
  };
  function cancelFilm() {
    making.current?.abort();
    making.current = null;
    setProgress(null);
  }

  // ---- keeping and sending
  const text = shayariAsText({ title, lines, penName: design.signature.trim() }, true);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const canShareFile = (f: File | null) => !!f && canShare && !!navigator.canShare?.({ files: [f] });

  const download = (file: File) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const shareFile = async (file: File) => {
    try {
      // The file alone: the words are already in it. Adding text/title made macOS Chrome hand WhatsApp
      // the picture twice plus a message with the file's path and the text.
      await navigator.share({ files: [file] });
    } catch (err) {
      // Closing the share menu is not a failure.
      if (!(err instanceof DOMException && err.name === "AbortError")) setNote({ tone: "error", text: "Sharing didn't work. Download it and send it instead." });
    }
  };

  /** The share menu (where WhatsApp is) when there is one; else save the picture and open WhatsApp with the words. */
  const whatsapp = async () => {
    const file = shownFilm?.file ?? png;
    if (file && canShareFile(file)) return shareFile(file);
    if (file) download(file);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    setNote({ tone: "info", text: `The ${shownFilm ? "video" : "picture"} is downloaded: attach it in WhatsApp.` });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNote({ tone: "info", text: "Shayari copied. Paste it in any chat." });
    } catch {
      setNote({ tone: "error", text: "Copying didn't work here." });
    }
  };

  const failed = (err: unknown) =>
    setNote({
      tone: "error",
      text: isApiError(err, "sign_in_required") ? (
        <>
          {errorMessage(err)}{" "}
          <Link href="/signin" className="font-semibold text-accent hover:underline">
            Sign in
          </Link>
        </>
      ) : (
        errorMessage(err)
      ),
    });

  /** Saves everything: the words, and the whole look (place, font, filters, styled words) as the design. */
  const store = async (status: Status) => {
    const s = await saveShayari(id, { ...input, lines: input.lines.filter(Boolean), status });
    setSavedAs({ key: inputKey, status });
    onSaved?.(s);
    return s;
  };
  const canStore = () => {
    if (input.lines.filter(Boolean).length < 2) return setNote({ tone: "error", text: "Write at least two lines." }), false;
    if (new Blob([JSON.stringify(input.design)]).size > SHAYARI_LIMITS.designBytesMax) return setNote({ tone: "error", text: "The design is too large to save." }), false;
    return true;
  };
  const save = async (status: Status) => {
    if (!canStore()) return;
    setSaving(status);
    setNote(null);
    try {
      await store(status);
      if (status === "draft") setNote({ tone: "info", text: "Draft saved. Open it from My shayari to carry on: everything you set here comes back." });
    } catch (err) {
      failed(err);
    } finally {
      setSaving(null);
    }
  };
  const current = savedAs?.key === inputKey ? savedAs.status : null;

  const archive = async (on: boolean) => {
    if (on && !savedAs && !canStore()) return setArchiving(null);
    setArchiving("busy");
    setNote(null);
    try {
      // Only a saved shayari can be archived: an unsaved one is kept as a draft first.
      if (on && !savedAs) await store("draft");
      await archiveShayari(id, on);
      setArchived(on);
      setNote(
        on
          ? {
              tone: "info",
              text: (
                <>
                  Archived. You&apos;ll find it in{" "}
                  <Link href="/app/create/shayari/history?view=archived" className="font-semibold text-accent hover:underline">
                    Shayari history
                  </Link>
                  , where you can bring it back.
                </>
              ),
            }
          : { tone: "info", text: "Back in My shayari." },
      );
    } catch (err) {
      failed(err);
    } finally {
      setArchiving(null);
    }
  };

  const pickPhoto = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      const opened = await createImageBitmap(picked);
      setPhoto(opened);
      // A photo from this device stays on it.
      patch({ background: "photo", focus: { x: 0.5, y: 0.5 }, photoUrl: null });
      void keepPhoto(`shayari:${id}`, opened);
    } catch {
      setNote({ tone: "error", text: "This photo could not be opened. Try a JPG or PNG." });
    }
  };

  /** Dragging around the words moves the part of the photo in view. */
  const pan = (dx: number, dy: number, shownWidth: number) => {
    if (!shownPhoto) return;
    const { w, h } = PICTURE_SHAPES[design.shape];
    const { sw, sh } = coverCrop(shownPhoto.width, shownPhoto.height, w, h, design.focus);
    const perPx = sw / shownWidth;
    const shift = (at: number, px: number, spare: number) => (spare < 1 ? at : Math.min(1, Math.max(0, at - (px * perPx) / spare)));
    patch({ focus: { x: shift(design.focus.x, dx, shownPhoto.width - sw), y: shift(design.focus.y, dy, shownPhoto.height - sh) } });
  };
  /** The words follow the finger; the design only changes when they are let go. */
  const moveWords = (at: Place) => {
    const c = card.current;
    if (!c) return;
    c.draw(undefined, at);
    setBox(c.place(at).box);
  };
  const dropWords = (at: Place) => {
    const c = card.current;
    if (c) patch({ pos: c.place(at).center });
  };

  const { w, h } = PICTURE_SHAPES[design.shape];
  const fontId = fontFor(language, design.font);
  const meanings = glossary.filter((g) => g.word.trim() && g.meaning.trim());
  const textLines = useMemo(() => lines.map((text, key) => ({ key, text })).filter((l) => l.text.trim()), [lines]);
  // The title too, when the card shows it: first, as on the card.
  const styleLines = useMemo(() => (design.showTitle && title.trim() ? [{ key: TITLE_LINE, text: title }, ...textLines] : textLines), [design.showTitle, title, textLines]);
  const highlightOf = useCallback((_: number, text: string) => highlightSpans(text, highlights), [highlights]);
  const hasHighlights = highlights.length > 0 && textLines.some((l) => highlightOf(l.key, l.text).length > 0);
  // Under the user's own styles: the title is bold; the lines have the special words, when shown.
  const baseOf = useCallback((key: number, text: string): Span[] => (key === TITLE_LINE ? titleSpans(text) : design.highlights ? highlightOf(key, text) : []), [design.highlights, highlightOf]);
  const setMarks = (marks: TextMark[]) => patch({ marks });

  return (
    <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="md:sticky md:top-16 md:self-start">
        {shownFilm ? (
          <video src={shownFilm.url} controls playsInline aria-label="Your shayari video" className="mx-auto block max-h-[60dvh] max-w-full rounded-[14px] bg-black" style={{ aspectRatio: `${w} / ${h}` }} />
        ) : null}
        <PreviewCanvas
          canvasRef={canvas}
          w={w}
          h={h}
          hidden={!!shownFilm}
          label={`Your shayari card: ${lines.join(" / ")}`}
          className="max-h-[60dvh] shadow-card"
          box={box}
          movable={!!shownPhoto}
          onMove={moveWords}
          onDrop={dropWords}
          onPan={shownPhoto ? pan : undefined}
        />
        {shownFilm && (
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => download(shownFilm.file)}>
              <Download className="size-4" aria-hidden /> Download video
            </Button>
            {canShareFile(shownFilm.file) && (
              <Button variant="secondary" size="sm" onClick={() => void shareFile(shownFilm.file)}>
                <Share2 className="size-4" aria-hidden /> Share video
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setFilm(null)}>
              Back to the picture
            </Button>
          </div>
        )}
        {shownPhoto && !shownFilm && <p className="mt-2 text-center text-[13px] text-muted">Drag the words to move them. Drag the photo around them to move the photo.</p>}

        <div className="relative mt-3 flex flex-wrap items-center gap-2">
          <MenuButton label="Font" icon={<Type className="size-4" aria-hidden />} summary={SHAYARI_FONTS[fontId].label} open={menu === "font"} onOpenChange={openMenu("font")}>
            <FontPanel fonts={fontsFor(language)} font={fontId} onFont={(font) => patch({ font })} size={design.size} onSize={(size) => patch({ size })} color={design.color} onColor={(color) => patch({ color })} />
          </MenuButton>
          {shownPhoto && (
            <MenuButton label="Filters" icon={<SlidersHorizontal className="size-4" aria-hidden />} summary={design.backdrop === "opaque" ? "Opaque" : undefined} open={menu === "filters"} onOpenChange={openMenu("filters")}>
              <FilterPanel
                blur={design.blur}
                onBlur={(blur) => patch({ blur })}
                light={design.light}
                onLight={(light) => patch({ light })}
                backdrop={design.backdrop}
                onBackdrop={(backdrop) => patch({ backdrop })}
                backdropColor={design.backdropColor}
                onBackdropColor={(backdropColor) => patch({ backdropColor })}
              />
            </MenuButton>
          )}
          <button
            type="button"
            aria-expanded={styling}
            onClick={() => setStyling((o) => !o)}
            className={cx("inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors duration-150 active:scale-[0.98]", styling ? "bg-accent/10 text-accent" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]")}
          >
            <Highlighter className="size-4" aria-hidden /> Style words
          </button>
          {shownPhoto && design.pos && (
            <Button variant="ghost" size="sm" onClick={() => patch({ pos: null })}>
              <Crosshair className="size-4" aria-hidden /> Centre
            </Button>
          )}
        </div>
        {hasHighlights && <Toggle checked={design.highlights} onChange={(v) => patch({ highlights: v })} label="Highlight the special words" />}
        {styling && (
          <div className="mt-2">
            <WordStyler lines={styleLines} marks={design.marks} onChange={setMarks} base={baseOf} family={SHAYARI_FONTS[fontId].family ?? undefined} rtl={rtl} />
          </div>
        )}

        <div className="mt-4 flex gap-2">
          <Button className="flex-1" disabled={!!saving || current === "final"} onClick={() => void save("final")}>
            {saving === "final" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : current === "final" ? <Check className="size-4" aria-hidden /> : <Save className="size-4" aria-hidden />}
            {saving === "final" ? "Saving…" : current === "final" ? "Saved to My shayari" : savedAs?.status === "final" ? "Save changes" : "Save"}
          </Button>
          <Button variant="secondary" disabled={!!saving || current === "draft"} onClick={() => void save("draft")}>
            {saving === "draft" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : current === "draft" ? <Check className="size-4" aria-hidden /> : <FileClock className="size-4" aria-hidden />}
            {saving === "draft" ? "Saving…" : current === "draft" ? "Draft saved" : "Save draft"}
          </Button>
        </div>
        <div className={cx("mt-2 grid gap-2", canShare ? "grid-cols-2" : "grid-cols-3")}>
          <Button variant="secondary" disabled={!png} onClick={() => png && download(png)}>
            <Download className="size-4" aria-hidden /> PNG
          </Button>
          {canShare && (
            <Button variant="secondary" disabled={!png} onClick={() => png && void shareFile(png)}>
              <Share2 className="size-4" aria-hidden /> Share
            </Button>
          )}
          <Button variant="secondary" className="text-[#128c4b]" disabled={!png} onClick={() => void whatsapp()}>
            <WhatsAppIcon /> WhatsApp
          </Button>
          <Button variant="secondary" onClick={() => void copy()}>
            <Copy className="size-4" aria-hidden /> Copy text
          </Button>
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          <Button variant="ghost" className="flex-1" aria-expanded={meaningsOpen} onClick={() => setMeaningsOpen((o) => !o)}>
            <BookOpen className="size-4" aria-hidden /> Words & meanings
          </Button>
          {archived ? (
            <Button variant="ghost" className="flex-1" disabled={archiving === "busy"} onClick={() => void archive(false)}>
              <ArchiveRestore className="size-4" aria-hidden /> {archiving === "busy" ? "Restoring…" : "Unarchive"}
            </Button>
          ) : (
            <Button variant="ghost" className="flex-1" disabled={archiving !== null} aria-expanded={archiving === "confirm"} onClick={() => setArchiving("confirm")}>
              <Archive className="size-4" aria-hidden /> Archive
            </Button>
          )}
        </div>
        {archiving && archiving !== "busy" && (
          <div role="alertdialog" aria-label="Archive this shayari?" className="mt-2 flex flex-wrap items-center gap-2 rounded-[14px] bg-card px-4 py-3">
            <span className="flex-1 text-sm">Archive this shayari? It leaves My shayari and waits in Shayari history.</span>
            <Button variant="danger" size="sm" onClick={() => void archive(true)}>
              Archive
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setArchiving(null)}>
              Keep it
            </Button>
          </div>
        )}
        {!fits && (
          <Notice tone="warn" className="mt-3">
            That&apos;s a lot for this card. Try a taller shape or a smaller text size.
          </Notice>
        )}
        {design.background === "photo" && !photo && (
          <Notice tone="info" className="mt-3">
            Your photo stays on the device it was chosen on.{" "}
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => fileInput.current?.click()}>
              Choose it again
            </button>
          </Notice>
        )}
        {note && (
          <Notice tone={note.tone} className="mt-3">
            {note.text}
          </Notice>
        )}
        {meaningsOpen && (
          <div className="mt-4 rounded-[18px] bg-card p-4">
            <h3 className="mb-2 text-[15px] font-semibold">Words & meanings</h3>
            {meanings.length ? (
              <dl className="space-y-2" dir={rtl ? "rtl" : undefined} style={{ fontFamily: SHAYARI_FONTS[fontId].family ?? undefined }}>
                {meanings.map((g) => (
                  <div key={g.word} className="flex flex-wrap gap-x-2">
                    <dt className="font-semibold">{g.word}</dt>
                    <dd className="text-muted">{g.meaning}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-sm text-muted">Every word here is an everyday one.</p>
            )}
            {MEANINGS_ON_CARD && meanings.length > 0 && (
              <div className="mt-2">
                <Toggle checked={design.meanings} onChange={(v) => patch({ meanings: v })} label="Show meanings on the card" />
              </div>
            )}
          </div>
        )}
        {footer}
      </div>

      <div className="min-w-0 space-y-7">
        <Field label="Background">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {BACKGROUNDS.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-pressed={design.background === b.id}
                onClick={() => patch({ background: b.id })}
                className={cx("flex flex-col items-center gap-1.5 rounded-[14px] p-1.5 text-[12px] transition-colors", design.background === b.id ? "bg-accent/10 font-semibold text-accent" : "text-muted hover:bg-fg/[0.05]")}
              >
                <span className={cx("block h-12 w-full rounded-[10px] border border-line", design.background === b.id && "ring-2 ring-accent")} style={{ background: b.swatch }} />
                {b.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={design.background === "photo"}
              onClick={() => (photo ? patch({ background: "photo" }) : fileInput.current?.click())}
              className={cx("flex flex-col items-center gap-1.5 rounded-[14px] p-1.5 text-[12px] transition-colors", design.background === "photo" ? "bg-accent/10 font-semibold text-accent" : "text-muted hover:bg-fg/[0.05]")}
            >
              <span className={cx("grid h-12 w-full place-items-center rounded-[10px] border border-dashed border-line-strong", design.background === "photo" && "ring-2 ring-accent")}>
                <ImagePlus className="size-5" aria-hidden />
              </span>
              My photo
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void pickPhoto(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {design.background !== "photo" && design.background !== "plain" && (
              <Button variant="ghost" size="sm" onClick={() => patch({ seed: Math.floor(Math.random() * 2 ** 31) })}>
                <Shuffle className="size-4" aria-hidden /> Shuffle
              </Button>
            )}
            {design.background === "photo" && photo && (
              <>
                <Button variant="ghost" size="sm" onClick={() => fileInput.current?.click()}>
                  <ImagePlus className="size-4" aria-hidden /> Change photo
                </Button>
                <span className="self-center text-[13px] text-muted">Your photo stays on this device.</span>
              </>
            )}
          </div>
        </Field>

        <Field label="Layout">
          <div className="space-y-2">
            <Segmented label="Shape" value={design.shape} onChange={(shape) => patch({ shape })} options={(Object.keys(PICTURE_SHAPES) as PictureShape[]).map((value) => ({ value, label: PICTURE_SHAPES[value].label }))} />
            <Segmented
              label="Alignment"
              value={design.align}
              onChange={(align) => patch({ align })}
              options={[
                { value: "center", label: "Centred" },
                { value: "start", label: rtl ? "Right" : "Left" },
              ]}
            />
          </div>
        </Field>

        <Field label="Ornament">
          <div className="flex flex-wrap gap-2">
            {ORNAMENTS.map((o) => (
              <Chip key={o.id} active={design.ornament === o.id} onClick={() => patch({ ornament: o.id })}>
                {o.label}
              </Chip>
            ))}
          </div>
          <div className="mt-1">
            <Toggle checked={design.showTitle} onChange={(showTitle) => patch({ showTitle })} label="Show the title" />
          </div>
        </Field>

        <Field label="To & from" hint="Shown on the card">
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">To</span>
              <input className={INPUT} value={design.dedication} maxLength={40} onChange={(e) => patch({ dedication: e.target.value })} placeholder="e.g. Ammi" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[13px] text-muted">From</span>
              <input className={INPUT} value={design.signature} maxLength={40} onChange={(e) => patch({ signature: e.target.value })} placeholder="Your name" />
            </label>
          </div>
          {(design.dedication.trim() || design.signature.trim()) && (
            <>
              <p className="mt-2 text-[13px] text-muted" dir={rtl ? "rtl" : undefined}>
                {[toLine(design.dedication, language), fromLine(design.signature)].filter(Boolean).join("   ·   ")}
              </p>
              <div className="mt-3">
                <Slider label="Name size" value={design.nameSize} min={NAME_SIZES[0]} max={NAME_SIZES[1]} onChange={(v) => patch({ nameSize: v })} low="Smaller" high="Bigger" />
              </div>
            </>
          )}
        </Field>

        <Field label="Words" hint={wordsOpen ? undefined : `${lines.length} lines`}>
          {wordsOpen ? (
            <div className="space-y-2" dir={rtl ? "rtl" : undefined}>
              <input
                className={INPUT}
                value={title}
                maxLength={SHAYARI_LIMITS.titleMax}
                onChange={(e) => {
                  touch();
                  setTitle(e.target.value);
                  // Styled words of the title being rewritten no longer point at the same words.
                  if (design.marks.some((m) => m.line === TITLE_LINE)) setDesign((d) => ({ ...d, marks: d.marks.filter((m) => m.line !== TITLE_LINE) }));
                }}
                placeholder="Title"
                aria-label="Title"
              />
              {lines.map((l, i) => (
                <input
                  key={i}
                  className={cx(INPUT, i % 2 === 1 && "mb-3")}
                  value={l}
                  maxLength={SHAYARI_LIMITS.lineMax}
                  onChange={(e) => {
                    touch();
                    setLines((old) => old.map((x, j) => (j === i ? e.target.value : x)));
                    // Styled words of a line being rewritten no longer point at the same words.
                    if (design.marks.some((m) => m.line === i)) setDesign((d) => ({ ...d, marks: d.marks.filter((m) => m.line !== i) }));
                  }}
                  aria-label={`Line ${i + 1}`}
                />
              ))}
            </div>
          ) : (
            <Button variant="secondary" className="w-full" onClick={() => setWordsOpen(true)}>
              Edit the words
            </Button>
          )}
        </Field>

        <Field label="Add a song" hint="For a video to share">
          {!musicOpen ? (
            <Button variant="secondary" className="w-full" onClick={() => setMusicOpen(true)}>
              <Music className="size-4" aria-hidden /> Add a song
            </Button>
          ) : (
            <div className="space-y-4 rounded-[18px] bg-card p-4">
              <Segmented
                label="Where the song comes from"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "song", label: "My Melody songs" },
                  { value: "file", label: "From this device" },
                ]}
              />
              {mode === "song" ? (
                songsQ.loading ? (
                  <p className="text-sm text-muted">Loading your songs…</p>
                ) : songs.length === 0 ? (
                  <p className="text-sm text-muted">
                    No finished songs yet.{" "}
                    <Link href="/app/create" className="font-semibold text-accent hover:underline">
                      Create one
                    </Link>{" "}
                    or use a file from this device.
                  </p>
                ) : (
                  <select
                    aria-label="Song"
                    className={cx(INPUT, "bg-bg")}
                    value={music.source?.songId ?? ""}
                    onChange={(e) => {
                      const s = songs.find((x) => x.id === e.target.value);
                      if (s) pickSong(s);
                    }}
                  >
                    <option value="" disabled>
                      Choose a song
                    </option>
                    {songs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                )
              ) : (
                <div>
                  <input
                    ref={audioInput}
                    type="file"
                    accept="audio/*"
                    hidden
                    onChange={(e) => {
                      pickFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <Button variant="secondary" className="w-full" onClick={() => audioInput.current?.click()}>
                    <Music className="size-4" aria-hidden /> {music.source?.music.kind === "file" ? music.source.music.file.name : "Choose an audio file"}
                  </Button>
                  <p className="mt-1.5 text-[13px] text-muted">The file stays on this device.</p>
                </div>
              )}

              {design.song && !music.source && <p className="text-[13px] text-muted">Choose the song again to make a video.</p>}
              {music.loading && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> Opening the song…
                </p>
              )}
              {music.error && <Notice tone="error">{music.error}</Notice>}

              {music.full && design.song && (
                <>
                  <Slider
                    label="Starts at"
                    value={Math.min(design.song.startMs, Math.max(0, durationMs - 1000))}
                    min={0}
                    max={Math.max(0, Math.floor(durationMs - 1000))}
                    step={500}
                    shown={`${clock(design.song.startMs)} of ${clock(durationMs)}`}
                    onChange={(startMs) => patch({ song: { ...design.song!, startMs } })}
                  />
                  <Segmented
                    label="Length"
                    value={design.song.lengthSec}
                    onChange={(lengthSec: SongLength) => patch({ song: { ...design.song!, lengthSec } })}
                    options={SONG_LENGTHS.map((s) => ({ value: s, label: `${s} s` }))}
                  />
                  {progress === null ? (
                    <div className="flex gap-2">
                      <Button variant="secondary" className="flex-1" onClick={() => (previewing ? stopPreview() : void preview())}>
                        {previewing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />} {previewing ? "Stop" : "Preview"}
                      </Button>
                      <Button className="flex-1" onClick={() => void makeFilm()}>
                        <Clapperboard className="size-4" aria-hidden /> {shownFilm ? "Make again" : "Make video"}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="mb-1.5 text-sm tabular-nums">Making your video… {Math.round(progress * 100)}%</p>
                        <div role="progressbar" aria-label="Making your video" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-fg/10">
                          <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
                        </div>
                      </div>
                      <Button variant="ghost" className="!px-3" onClick={cancelFilm}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </>
              )}
              <Button variant="ghost" size="sm" onClick={() => (design.song ? removeSong() : setMusicOpen(false))}>
                <X className="size-4" aria-hidden /> {design.song ? "Remove the song" : "Close"}
              </Button>
            </div>
          )}
        </Field>
      </div>
    </div>
  );
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}
