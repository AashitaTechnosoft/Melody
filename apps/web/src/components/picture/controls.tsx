"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Palette } from "lucide-react";
import { cx } from "@/components/ui";
import { isLightColor } from "@/lib/pictureText";
import { useT } from "@/lib/i18n";

/** A colour's name: a `pictureParts` word. */
type ColorName = "white" | "black" | "gold" | "saffron" | "red" | "pink" | "sky" | "green" | "cream" | "maroon" | "navy" | "plum";

export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  low,
  high,
  shown,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  low?: string;
  high?: string;
  shown?: string;
}) {
  return (
    <label className="block">
      <span className="mb-2 flex justify-between text-[15px] font-semibold">
        {label}
        {shown && <span className="font-normal text-muted tabular-nums">{shown}</span>}
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="sm-range w-full" />
      {(low || high) && (
        <span className="mt-1.5 flex justify-between text-[13px] text-muted" aria-hidden>
          <span>{low}</span>
          <span>{high}</span>
        </span>
      )}
    </label>
  );
}

/** Colours for words. */
export const TEXT_COLORS: { value: string; name: ColorName }[] = [
  { value: "#ffffff", name: "white" },
  { value: "#1d1d1f", name: "black" },
  { value: "#ffd54a", name: "gold" },
  { value: "#f7a35c", name: "saffron" },
  { value: "#e8344a", name: "red" },
  { value: "#ff8fb1", name: "pink" },
  { value: "#7cc4ff", name: "sky" },
  { value: "#7ee0a1", name: "green" },
];

/** Colours for the solid panel behind the words. */
export const PANEL_COLORS: { value: string; name: ColorName }[] = [
  { value: "#111114", name: "black" },
  { value: "#ffffff", name: "white" },
  { value: "#f3e7cb", name: "cream" },
  { value: "#7a1626", name: "maroon" },
  { value: "#13233f", name: "navy" },
  { value: "#2c1f4a", name: "plum" },
];

/** A row of colour dots, an "Auto" choice (when `auto` is given) and any colour of one's own. */
export function Swatches({
  label,
  value,
  onChange,
  colors,
  auto,
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  colors: { value: string; name: ColorName }[];
  /** The label of "no colour of its own". */
  auto?: string;
}) {
  const t = useT("pictureParts");
  const own = value !== null && !colors.some((c) => c.value === value);
  const dot = "relative grid size-9 shrink-0 place-items-center rounded-full ring-1 ring-line-strong transition-transform active:scale-95";
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {auto && (
        <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} className={cx("h-9 rounded-full px-3 text-[13px] font-semibold transition-colors", value === null ? "bg-accent/10 text-accent ring-2 ring-accent" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]")}>
          {auto}
        </button>
      )}
      {colors.map((c) => (
        <button key={c.value} type="button" aria-label={t(c.name)} title={t(c.name)} aria-pressed={value === c.value} onClick={() => onChange(c.value)} className={cx(dot, value === c.value && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} style={{ background: c.value }}>
          {value === c.value && <Check className="size-4" style={{ color: isLightColor(c.value) ? "#1d1d1f" : "#ffffff" }} aria-hidden />}
        </button>
      ))}
      <label className={cx(dot, "cursor-pointer overflow-hidden", own && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} title={t("anotherColour")} style={own ? { background: value! } : { background: "conic-gradient(#e8344a, #ffd54a, #7ee0a1, #7cc4ff, #b388ff, #e8344a)" }}>
        <span className="sr-only">{t("anotherColour")}</span>
        {!own && <Palette className="size-4 text-white drop-shadow" aria-hidden />}
        <input type="color" value={value ?? "#ffffff"} onChange={(e) => onChange(e.target.value.toLowerCase())} className="absolute inset-0 cursor-pointer opacity-0" />
      </label>
    </div>
  );
}

/**
 * A button that opens a small panel under the row it sits in. Only one is open at a time: the parent keeps
 * which. Closes on Escape and on a click outside.
 */
export function MenuButton({ label, icon, open, onOpenChange, summary, children }: { label: string; icon: ReactNode; open: boolean; onOpenChange: (open: boolean) => void; summary?: string; children: ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Opens upwards when there is more room above; never taller than the room it has. */
  const [room, setRoom] = useState<{ up: boolean; max: number }>({ up: false, max: 480 });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 16;
    const above = r.top - 16;
    setRoom(below >= 380 || below >= above ? { up: false, max: Math.max(200, below) } : { up: true, max: Math.max(200, above) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) onOpenChange(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only the menu closes, not a dialog it sits in.
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, onOpenChange]);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
        className={cx(
          "inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors duration-150 active:scale-[0.98]",
          open ? "bg-accent/10 text-accent" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]",
        )}
      >
        {icon}
        {label}
        {summary && <span className="max-w-24 truncate font-normal text-muted">{summary}</span>}
        <ChevronDown className={cx("size-4 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={label}
          className={cx(
            "absolute inset-x-0 z-30 space-y-5 overflow-y-auto overscroll-contain rounded-[18px] bg-bg p-4 shadow-card ring-1 ring-line sm:right-auto sm:w-[23rem] dark:bg-card",
            room.up ? "bottom-full mb-2" : "top-full mt-2",
          )}
          style={{ maxHeight: room.max }}
        >
          {children}
        </div>
      )}
    </>
  );
}

/** A heading inside a menu's panel. */
export function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-2 text-[13px] font-semibold tracking-wide text-muted uppercase">{title}</h4>
      {children}
    </section>
  );
}
