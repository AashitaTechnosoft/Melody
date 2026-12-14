"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlignLeft, Archive, ArchiveRestore, Check, ChevronLeft, ChevronRight, Copy, Crosshair, Download, FileClock, Heart, Image as ImageIcon, ImagePlus, Loader2, RectangleVertical, Share2, Type, X } from "lucide-react";
import type { Song } from "@songmate/shared";
import { errorMessage } from "@/lib/api";
import { coverCrop, PICTURE_SHAPES, pictureFileName, pictureFontReady, prepareLyricPicture, readSongPicture, scriptOf, songFonts, type PictureShape, type PictureSpec, type SongPictureDesign } from "@/lib/lyricPicture";
import { dropPhoto, keepPhoto, loadPhoto } from "@/lib/photoStore";
import { archiveSong, saveSongPicture } from "@/lib/pictureApi";
import type { Box, Place, TextMark } from "@/lib/pictureText";
import { SHAYARI_FONTS } from "@/lib/shayariFonts";
import { groupSections, SECTION_LABEL } from "@/lib/songs";
import { Button, Chip, Notice, Segmented, cx } from "@/components/ui";
import { FilterPanel, FontPanel } from "@/components/picture/panels";
import { PreviewCanvas } from "@/components/picture/PreviewCanvas";
import { WordStyler } from "@/components/picture/WordStyler";

const INPUT = "w-full rounded-[14px] bg-fg/[0.06] px-4 py-3 text-[15px] text-fg placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent";

function useSections(song: Song) {
  return useMemo(() => {
    const groups = groupSections(song.lines.filter((l) => l.text.trim()));
    const total = new Map<string, number>();
    for (const g of groups) total.set(g.section, (total.get(g.section) ?? 0) + 1);
    const seen = new Map<string, number>();
    return groups.map((g) => {
      const n = (seen.get(g.section) ?? 0) + 1;
      seen.set(g.section, n);
      const label = SECTION_LABEL[g.section];
      return {
        chorus: g.section === "chorus",
        label: (total.get(g.section) ?? 0) > 1 ? `${label} ${n}` : label,
        lines: g.items.map(({ line }) => ({ id: line.id, text: line.text.trim() })),
      };
    });
  }, [song.lines]);
}

/**
 * The picture maker, while `open`: lyrics on a picture, dedicated to someone, to save or share. Laid out
 * like the video studio, on the whole screen: the preview in the middle, the tools beside it (on a phone,
 * tabs at the bottom), one tool's options at a time.
 */
export function LyricPicture({ song, open, onClose }: { song: Song; open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  return (
    <>
      {open && (
        <dialog
          ref={dialog}
          onClose={onClose}
          aria-labelledby="lyric-picture-title"
          className="m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-bg p-0 text-fg backdrop:bg-black/60"
        >
          <Maker song={song} onClose={() => dialog.current?.close()} />
        </dialog>
      )}
    </>
  );
}

/** What the preview shows, ready to be drawn with the words somewhere else while they are dragged. */
type Shown = { draw: (at?: Place | null) => void; place: (at?: Place | null) => { box: Box; center: Place } };
type Where = { box: Box; center: Place };

const DESIGN_MAX = 16 * 1024;

type Tool = "lines" | "dedicate" | "photo" | "text" | "shape";
const TOOLS: { id: Tool; label: string; icon: typeof Type }[] = [
  { id: "lines", label: "Lyrics", icon: AlignLeft },
  { id: "dedicate", label: "Dedicate", icon: Heart },
  { id: "photo", label: "Photo", icon: ImageIcon },
  { id: "text", label: "Text", icon: Type },
  { id: "shape", label: "Shape", icon: RectangleVertical },
];

function Panel({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="space-y-5">
      <div className="max-sm:hidden">
        <h2 className="text-lg font-bold">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

function Maker({ song, onClose }: { song: Song; onClose: () => void }) {
  const sections = useSections(song);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const shownRef = useRef<Shown | null>(null);

  const language = useMemo(() => scriptOf(song.lines.map((l) => l.text)), [song.lines]);
  /** The saved draft (a picture, even if it was saved as a video before videos moved to the studio), or the chorus (else the first section) on its own. */
  const [design, setDesign] = useState<SongPictureDesign>(() => {
    const first = sections.find((s) => s.chorus) ?? sections[0];
    return { ...readSongPicture(song.picture, song, first?.lines.map((l) => l.id) ?? []), kind: "picture" };
  });
  const designKey = JSON.stringify(design);
  const [savedKey, setSavedKey] = useState<string | null>(() => (song.picture ? designKey : null));
  const [saving, setSaving] = useState(false);
  const [archived, setArchived] = useState(song.archived ?? false);
  const [archiving, setArchiving] = useState<"confirm" | "busy" | null>(null);
  const [tool, setTool] = useState<Tool>("lines");

  const chosen = useMemo(() => new Set(design.lines), [design.lines]);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [fits, setFits] = useState(true);
  const [where, setWhere] = useState<Where | null>(null);
  const [page, setPage] = useState(0);
  /** The finished pictures, made ahead of time: Safari only shares straight from a click. */
  const [files, setFiles] = useState<File[] | null>(null);
  const [note, setNote] = useState<{ tone: "info" | "error"; text: ReactNode } | null>(null);

  // A saved draft with a photo: the photo comes back from this device, if it was chosen here.
  const [wantsPhoto] = useState(() => design.photo);
  useEffect(() => {
    if (!wantsPhoto) return;
    let live = true;
    void loadPhoto(`song:${song.id}`).then((p) => {
      if (live && p) setPhoto((old) => old ?? p);
    });
    return () => {
      live = false;
    };
  }, [song.id, wantsPhoto]);

  const pages = useMemo(() => {
    const parts = sections.map((s) => ({ label: s.label, lines: s.lines.filter((l) => chosen.has(l.id)) })).filter((s) => s.lines.length > 0);
    const words = (s: (typeof parts)[number]) => s.lines.map((l) => l.text).join("\n");
    return design.split && parts.length > 1
      ? // A chorus that comes back with the same words would be the same picture again.
        parts.filter((s, i) => parts.findIndex((other) => words(other) === words(s)) === i).map((s) => ({ label: s.label, sections: [s.lines] }))
      : [{ label: "", sections: parts.map((s) => s.lines) }];
  }, [sections, chosen, design.split]);
  const current = Math.min(page, pages.length - 1);

  const spec: PictureSpec = useMemo(
    () => ({
      photo,
      focus: design.focus,
      blur: design.blur,
      light: design.light,
      shape: design.shape,
      to: design.to,
      from: design.from,
      message: design.message,
      title: song.title,
      language,
      font: design.font,
      size: design.size,
      color: design.color,
      pos: design.pos,
      backdrop: design.backdrop,
      backdropColor: design.backdropColor,
      marks: design.marks,
    }),
    [photo, design, song.title, language],
  );

  const patch = (p: Partial<SongPictureDesign>) => {
    setNote(null);
    setDesign((d) => ({ ...d, ...p }));
  };

  useEffect(() => {
    let stale = false;
    let timer = 0;
    let frame = 0;
    void pictureFontReady(spec, pages.flatMap((p) => p.sections.flat().map((l) => l.text))).then(() => {
      frame = requestAnimationFrame(() => {
        const el = canvas.current;
        if (stale || !el) return;
        setFiles(null);
        const shown = prepareLyricPicture(el, { ...spec, sections: pages[current].sections });
        shown.draw();
        shownRef.current = shown;
        setFits(shown.fits);
        setWhere(shown.movable ? shown.place() : null);
        timer = window.setTimeout(async () => {
          const made: File[] = [];
          let all = shown.fits;
          for (const [i, pg] of pages.entries()) {
            const out: HTMLCanvasElement = i === current ? el : document.createElement("canvas");
            if (out !== el) {
              const other = prepareLyricPicture(out, { ...spec, sections: pg.sections });
              other.draw();
              all = other.fits && all;
            }
            const blob = await new Promise<Blob | null>((done) => out.toBlob(done, "image/png"));
            if (stale) return;
            if (blob) made.push(new File([blob], pictureFileName(song.title, pages.length > 1 ? i + 1 : undefined), { type: "image/png" }));
          }
          setFits(all);
          setFiles(made);
        }, 250);
      });
    });
    return () => {
      stale = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [spec, pages, current, song.title]);

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    // In the song's order.
    patch({ lines: song.lines.filter((l) => next.has(l.id)).map((l) => l.id) });
  };

  const pickPhoto = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      const opened = await createImageBitmap(picked);
      setPhoto(opened);
      patch({ photo: true, focus: { x: 0.5, y: 0.5 } });
      void keepPhoto(`song:${song.id}`, opened);
    } catch {
      setNote({ tone: "error", text: "This photo could not be opened. Try a JPG or PNG." });
    }
  };
  const removePhoto = () => {
    setPhoto(null);
    patch({ photo: false });
    void dropPhoto(`song:${song.id}`);
  };

  /** Dragging around the words moves the part of the photo that is in view. */
  const pan = (dx: number, dy: number, shownWidth: number) => {
    if (!photo) return;
    const { w, h } = PICTURE_SHAPES[design.shape];
    const { sw, sh } = coverCrop(photo.width, photo.height, w, h, design.focus);
    const perPx = sw / shownWidth;
    const shift = (at: number, px: number, spare: number) => (spare < 1 ? at : Math.min(1, Math.max(0, at - (px * perPx) / spare)));
    patch({ focus: { x: shift(design.focus.x, dx, photo.width - sw), y: shift(design.focus.y, dy, photo.height - sh) } });
  };
  /** The words follow the finger; the design only changes when they are let go. */
  const moveWords = (at: Place) => {
    const s = shownRef.current;
    if (!s) return;
    s.draw(at);
    setWhere(s.place(at));
  };
  const dropWords = (at: Place) => {
    const s = shownRef.current;
    if (s) patch({ pos: s.place(at).center });
  };

  /** Saves the whole look with the song (the photo stays on this device). */
  const saveDraft = async () => {
    if (new Blob([designKey]).size > DESIGN_MAX) return setNote({ tone: "error", text: "The design is too large to save." });
    setSaving(true);
    setNote(null);
    const key = designKey;
    try {
      await saveSongPicture(song.id, design as unknown as Record<string, unknown>);
      setSavedKey(key);
      setNote({ tone: "info", text: "Draft saved. Open Dedicate a picture on this song again to carry on: everything you set here comes back." });
    } catch (err) {
      setNote({ tone: "error", text: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };
  const archive = async (on: boolean) => {
    setArchiving("busy");
    setNote(null);
    try {
      await archiveSong(song.id, on);
      setArchived(on);
      setNote(
        on
          ? {
              tone: "info",
              text: (
                <>
                  Song archived. You&apos;ll find it in{" "}
                  <Link href="/app/create/history?view=archived" className="font-semibold text-accent hover:underline">
                    Song history
                  </Link>
                  , where you can bring it back.
                </>
              ),
            }
          : { tone: "info", text: "Song back in your songs." },
      );
    } catch (err) {
      setNote({ tone: "error", text: errorMessage(err) });
    } finally {
      setArchiving(null);
    }
  };

  const empty = chosen.size === 0;
  const allIds = sections.flatMap((s) => s.lines.map((l) => l.id));
  const allChosen = allIds.every((id) => chosen.has(id));
  const ready = files !== null && files.length === pages.length && fits && !empty;
  const canShare = typeof navigator.share === "function" && (!files?.length || !!navigator.canShare?.({ files }));
  const canCopy = typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const many = pages.length > 1;

  const download = async () => {
    if (!files) return;
    for (const [i, file] of files.entries()) {
      // Browsers drop saves that start at the same moment.
      if (i > 0) await new Promise((done) => window.setTimeout(done, 400));
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    setNote({ tone: "info", text: files.length > 1 ? `Saving ${files.length} pictures. If your browser asks, allow multiple downloads.` : "Picture downloaded." });
  };

  const share = async () => {
    if (!files?.length) return;
    try {
      await navigator.share({ files, title: song.title });
    } catch (err) {
      // Closing the share menu is not a failure.
      if (!(err instanceof DOMException && err.name === "AbortError")) setNote({ tone: "error", text: "Sharing didn't work. Download the picture and send it instead." });
    }
  };

  const copy = async () => {
    if (!files?.length) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": files[current] })]);
      setNote({ tone: "info", text: "Picture copied. Paste it in a chat or email." });
    } catch {
      setNote({ tone: "error", text: "Copying didn't work. Download the picture instead." });
    }
  };

  const styleLines = useMemo(() => song.lines.filter((l) => chosen.has(l.id) && l.text.trim()).map((l) => ({ key: l.id, text: l.text.trim() })), [song.lines, chosen]);
  const setMarks = (marks: TextMark<string>[]) => patch({ marks });

  const { w, h } = PICTURE_SHAPES[design.shape];
  const fontId = design.font;
  const isSaved = savedKey === designKey;

  const panel =
    tool === "lines" ? (
      <Panel title="Lyrics" sub={`${chosen.size} ${chosen.size === 1 ? "line" : "lines"} on the picture`}>
        <div className="flex flex-wrap gap-2">
          <Chip active={allChosen} onClick={() => toggle(allIds, !allChosen)}>
            All
          </Chip>
          {sections.map((s) => {
            const ids = s.lines.map((l) => l.id);
            const all = ids.every((id) => chosen.has(id));
            return (
              <Chip key={ids[0]} active={all} onClick={() => toggle(ids, !all)}>
                {s.label}
              </Chip>
            );
          })}
        </div>
        {sections.filter((s) => s.lines.some((l) => chosen.has(l.id))).length > 1 && (
          <Segmented
            label="Pictures"
            value={design.split}
            onChange={(split) => {
              patch({ split });
              setPage(0);
            }}
            options={[
              { value: false, label: "All in one picture" },
              { value: true, label: "One per paragraph" },
            ]}
          />
        )}
        <div className="space-y-3 rounded-[14px] bg-fg/[0.04] py-3">
          {sections.map((s) => (
            <div key={s.lines[0].id}>
              <p className="px-4 text-[13px] font-semibold text-accent">{s.label}</p>
              <ul>
                {s.lines.map((l) => (
                  <li key={l.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-1.5 text-[15px]">
                      <input type="checkbox" checked={chosen.has(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} className="size-4 shrink-0 accent-accent" />
                      <span className="min-w-0 break-words">{l.text}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>
    ) : tool === "dedicate" ? (
      <Panel title="Dedicate" sub="Who it is for, who from, and a few words.">
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-muted">For</span>
            <input className={INPUT} value={design.to} maxLength={40} onChange={(e) => patch({ to: e.target.value })} placeholder="Name" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-muted">From</span>
            <input className={INPUT} value={design.from} maxLength={40} onChange={(e) => patch({ from: e.target.value })} placeholder="Your name" />
          </label>
        </div>
        <label className="block">
          <span className="mb-1.5 flex justify-between text-[13px] font-semibold text-muted">
            Message <span className="font-normal tabular-nums">{design.message.length}/120</span>
          </span>
          <textarea className={`${INPUT} resize-none`} rows={2} value={design.message} maxLength={120} onChange={(e) => patch({ message: e.target.value })} placeholder="Short message (optional)" />
        </label>
      </Panel>
    ) : tool === "photo" ? (
      <Panel title="Photo" sub="Your photo stays on this device.">
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => fileInput.current?.click()}>
            <ImagePlus className="size-4" aria-hidden /> {photo ? "Change photo" : "Choose photo"}
          </Button>
          {(photo || design.photo) && (
            <Button variant="ghost" onClick={removePhoto}>
              <X className="size-4" aria-hidden /> Remove
            </Button>
          )}
        </div>
        {design.photo && !photo && (
          <Notice tone="info">
            Your photo stays on the device it was chosen on.{" "}
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => fileInput.current?.click()}>
              Choose it again
            </button>
          </Notice>
        )}
        <FilterPanel
          blur={photo ? design.blur : undefined}
          onBlur={(blur) => patch({ blur })}
          light={design.light}
          onLight={(light) => patch({ light })}
          backdrop={photo ? design.backdrop : undefined}
          onBackdrop={(backdrop) => patch({ backdrop })}
          backdropColor={design.backdropColor}
          onBackdropColor={(backdropColor) => patch({ backdropColor })}
        />
      </Panel>
    ) : tool === "text" ? (
      <Panel title="Text">
        <FontPanel fonts={songFonts(language)} font={fontId} onFont={(font) => patch({ font })} size={design.size} onSize={(size) => patch({ size })} color={design.color} onColor={(color) => patch({ color })} />
        <section>
          <h4 className="mb-2 text-[13px] font-semibold tracking-wide text-muted uppercase">Style words</h4>
          {styleLines.length ? (
            <WordStyler lines={styleLines} marks={design.marks} onChange={setMarks} family={SHAYARI_FONTS[fontId].family ?? undefined} rtl={language === "urdu"} />
          ) : (
            <p className="rounded-[14px] bg-fg/[0.04] px-4 py-3 text-sm text-muted">Choose some lines first.</p>
          )}
        </section>
        {photo && design.pos && (
          <Button variant="ghost" size="sm" className="-ml-3" onClick={() => patch({ pos: null })}>
            <Crosshair className="size-4" aria-hidden /> Put the words back in the middle
          </Button>
        )}
      </Panel>
    ) : (
      <Panel title="Shape" sub="Square for a chat, tall for a status or a story.">
        <Segmented label="Shape" value={design.shape} onChange={(shape) => patch({ shape })} options={(Object.keys(PICTURE_SHAPES) as PictureShape[]).map((value) => ({ value, label: PICTURE_SHAPES[value].label }))} />
      </Panel>
    );

  return (
    <div
      className={cx(
        "grid h-dvh",
        "grid-cols-1 grid-rows-[56px_auto_minmax(0,1fr)_calc(64px+env(safe-area-inset-bottom))] [grid-template-areas:'head'_'stage'_'panel'_'rail']",
        "sm:grid-cols-[92px_minmax(0,1fr)_360px] sm:grid-rows-[64px_minmax(0,1fr)] sm:[grid-template-areas:'head_head_head'_'rail_stage_panel']",
      )}
    >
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
      <header className="flex items-center gap-2 px-1 [grid-area:head] sm:gap-4 sm:border-b sm:border-line sm:px-5">
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close, back to ${song.title}`}
          className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full px-2.5 text-[15px] font-medium text-muted transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent sm:max-w-[30%]"
        >
          <X className="size-5 shrink-0 text-fg sm:size-4 sm:text-current" aria-hidden />
          <span className="truncate max-sm:hidden">{song.title}</span>
        </button>
        <h1 id="lyric-picture-title" className="flex-1 text-[17px] font-bold sm:text-center">
          Dedicate a picture
        </h1>
        <div className="flex gap-2 pr-2 sm:pr-0">
          {canShare ? (
            <Button variant="secondary" disabled={!ready} onClick={() => void share()} className="max-sm:hidden">
              <Share2 className="size-4" aria-hidden /> Share
            </Button>
          ) : (
            canCopy && (
              <Button variant="secondary" disabled={!ready} onClick={() => void copy()} className="max-sm:hidden">
                <Copy className="size-4" aria-hidden /> Copy
              </Button>
            )
          )}
          <Button disabled={!ready} onClick={() => void download()} className="max-sm:h-10 max-sm:px-4 max-sm:text-sm">
            <Download className="size-4" aria-hidden /> {many ? `Download ${pages.length}` : "Download PNG"}
          </Button>
        </div>
      </header>

      <nav aria-label="Tools" className="grid grid-cols-5 border-t border-line pb-[env(safe-area-inset-bottom)] [grid-area:rail] sm:flex sm:flex-col sm:gap-1 sm:border-t-0 sm:border-r sm:px-2 sm:py-3">
        {TOOLS.map(({ id, label, icon: Icon }) => {
          const on = tool === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => setTool(id)}
              className={cx(
                "flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:min-h-16 sm:gap-1.5 sm:rounded-[14px] sm:text-xs",
                on ? "text-accent sm:bg-accent/10" : "text-muted hover:text-fg",
              )}
            >
              <Icon className="size-5 sm:size-[22px]" aria-hidden />
              {label}
            </button>
          );
        })}
      </nav>

      <main className="flex h-[min(46dvh,400px)] flex-col items-center justify-center gap-2 bg-fg/[0.03] px-4 py-3 [grid-area:stage] sm:h-auto sm:py-6">
        <PreviewCanvas
          canvasRef={canvas}
          w={w}
          h={h}
          label="Preview of your lyric picture"
          className="max-h-[calc(min(46dvh,400px)-3.5rem)] sm:max-h-[calc(100dvh-64px-6.5rem)]"
          box={where?.box ?? null}
          center={where?.center}
          movable={!!photo}
          onMove={moveWords}
          onDrop={dropWords}
          onPan={photo ? pan : undefined}
        />
        {many ? (
          <div className="flex items-center justify-center gap-3 text-sm">
            <Button variant="ghost" className="!px-3" aria-label="Previous picture" disabled={current === 0} onClick={() => setPage(current - 1)}>
              <ChevronLeft className="size-5" aria-hidden />
            </Button>
            <span className="min-w-28 text-center tabular-nums" aria-live="polite">
              {pages[current].label} · {current + 1} of {pages.length}
            </span>
            <Button variant="ghost" className="!px-3" aria-label="Next picture" disabled={current === pages.length - 1} onClick={() => setPage(current + 1)}>
              <ChevronRight className="size-5" aria-hidden />
            </Button>
          </div>
        ) : (
          photo && <p className="text-center text-[13px] text-muted max-sm:hidden">Drag the lyrics to move them. Drag the photo around them to move the photo.</p>
        )}
      </main>

      <aside aria-label={TOOLS.find((x) => x.id === tool)?.label} className="min-h-0 overflow-y-auto overscroll-contain border-t border-line px-4 pt-4 pb-6 [grid-area:panel] sm:border-t-0 sm:border-l sm:p-5">
        {(empty || !fits) && (
          <Notice tone="warn" className="mb-4">
            {empty ? "Choose at least one line." : "That's too much for this picture. Choose fewer lines, a taller shape or one picture per paragraph."}
          </Notice>
        )}
        {panel}
        {note && (
          <Notice tone={note.tone} className="mt-5">
            {note.text}
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
          <Button variant="secondary" size="sm" className="flex-1" disabled={saving || isSaved} onClick={() => void saveDraft()}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : isSaved ? <Check className="size-4" aria-hidden /> : <FileClock className="size-4" aria-hidden />}
            {saving ? "Saving…" : isSaved ? "Draft saved" : "Save draft"}
          </Button>
          {canShare && (
            <Button variant="secondary" size="sm" className="flex-1 sm:hidden" disabled={!ready} onClick={() => void share()}>
              <Share2 className="size-4" aria-hidden /> Share
            </Button>
          )}
          {archived ? (
            <Button variant="ghost" size="sm" className="flex-1" disabled={archiving === "busy"} onClick={() => void archive(false)}>
              <ArchiveRestore className="size-4" aria-hidden /> {archiving === "busy" ? "Restoring…" : "Unarchive song"}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" className="flex-1" disabled={archiving !== null} aria-expanded={archiving === "confirm"} onClick={() => setArchiving("confirm")}>
              <Archive className="size-4" aria-hidden /> Archive song
            </Button>
          )}
        </div>
        {archiving === "confirm" && (
          <div role="alertdialog" aria-label="Archive this song?" className="mt-2 flex flex-wrap items-center gap-2 rounded-[14px] bg-fg/[0.05] px-4 py-3">
            <span className="flex-1 text-sm">Archive this song? It leaves your songs and waits in Song history.</span>
            <Button variant="danger" size="sm" onClick={() => void archive(true)}>
              Archive
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setArchiving(null)}>
              Keep it
            </Button>
          </div>
        )}
      </aside>
    </div>
  );
}
