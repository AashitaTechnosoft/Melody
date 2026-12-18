"use client";

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Box, Place } from "@/lib/pictureText";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

type Drag = { mode: "text"; start: { x: number; y: number }; from: Place; last: Place } | { mode: "pan"; x: number; y: number };

/**
 * The live preview: a canvas the words can be dragged on (mouse, touch or pen), with a dashed outline around
 * them. Dragging anywhere else moves the photo (`onPan`). Places are shares of the picture's width and height.
 */
export function PreviewCanvas({
  canvasRef,
  w,
  h,
  label,
  hidden,
  className,
  box,
  center,
  movable,
  onMove,
  onDrop,
  onPan,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The picture's size in its own units (1080 wide). */
  w: number;
  h: number;
  label: string;
  hidden?: boolean;
  className?: string;
  /** Where the words are, in the picture's units. */
  box: Box | null;
  /** The place the words are kept at, when it isn't the middle of `box`. */
  center?: Place | null;
  movable: boolean;
  /** While dragging: draw the words at `at`. */
  onMove: (at: Place) => void;
  /** Dragging ended (or an arrow key moved them): keep the words at `at`. */
  onDrop: (at: Place) => void;
  /** Dragging outside the words, in screen pixels, with the canvas's width on screen. */
  onPan?: (dx: number, dy: number, shownWidth: number) => void;
}) {
  const t = useT("pictureParts");
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  const [over, setOver] = useState<"text" | "photo" | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Where the canvas sits in the wrapper, to put the outline on it. */
  const [shown, setShown] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => setShown(el.clientWidth ? { left: el.offsetLeft, top: el.offsetTop, width: el.clientWidth, height: el.clientHeight } : null);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [canvasRef, hidden, w, h]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const toPicture = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * w) / r.width, y: ((e.clientY - r.top) * h) / r.height };
  };
  const onText = (p: { x: number; y: number }) => !!box && movable && p.x >= box.x - 28 && p.x <= box.x + box.w + 28 && p.y >= box.y - 28 && p.y <= box.y + box.h + 28;

  const move = (at: Place) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => onMove(at));
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const p = toPicture(e);
    if (onText(p) && box) {
      const from = center ?? { x: (box.x + box.w / 2) / w, y: (box.y + box.h / 2) / h };
      drag.current = { mode: "text", start: p, from, last: from };
      setDragging(true);
    } else if (onPan) drag.current = { mode: "pan", x: e.clientX, y: e.clientY };
    else return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const moveTo = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) {
      if (e.pointerType === "mouse") setOver(onText(toPicture(e)) ? "text" : onPan ? "photo" : null);
      return;
    }
    if (d.mode === "pan") {
      onPan?.(e.clientX - d.x, e.clientY - d.y, e.currentTarget.getBoundingClientRect().width);
      d.x = e.clientX;
      d.y = e.clientY;
      return;
    }
    const p = toPicture(e);
    d.last = { x: d.from.x + (p.x - d.start.x) / w, y: d.from.y + (p.y - d.start.y) / h };
    move(d.last);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (d?.mode === "text") {
      cancelAnimationFrame(frame.current);
      onDrop(d.last);
    }
  };

  const scale = shown ? shown.width / w : 0;
  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        hidden={hidden}
        role="img"
        aria-label={label}
        className={cx("mx-auto block max-w-full rounded-[14px]", (movable || onPan) && "touch-none", over === "text" || dragging ? "cursor-move" : over === "photo" && "cursor-grab", className)}
        style={{ aspectRatio: `${w} / ${h}` }}
        onPointerDown={down}
        onPointerMove={moveTo}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => setOver(null)}
      />
      {!hidden && movable && box && shown && (
        <button
          type="button"
          aria-label={t("wordsHandle")}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.1 : 0.02;
            const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
            if (!d) return;
            e.preventDefault();
            const from = center ?? { x: (box.x + box.w / 2) / w, y: (box.y + box.h / 2) / h };
            onDrop({ x: from.x + d[0], y: from.y + d[1] });
          }}
          className={cx(
            "pointer-events-none absolute rounded-[10px] border-2 border-dashed transition-opacity duration-150 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent",
            dragging ? "border-white opacity-100" : over === "text" ? "border-white/90 opacity-100" : "border-white/70 opacity-60",
          )}
          style={{
            left: shown.left + (box.x - 18) * scale,
            top: shown.top + (box.y - 18) * scale,
            width: (box.w + 36) * scale,
            height: (box.h + 36) * scale,
            boxShadow: "0 0 0 1px rgba(0,0,0,0.35), inset 0 0 0 1px rgba(0,0,0,0.35)",
          }}
        />
      )}
    </div>
  );
}
