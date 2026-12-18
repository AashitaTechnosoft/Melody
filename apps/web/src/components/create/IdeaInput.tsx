"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Loader2, Mic, X } from "lucide-react";
import { LIMITS } from "@/lib/lyrics";
import { InlineError } from "@/components/ApiState";
import { useDictation, type SpeechScript } from "./useDictation";
import { useT } from "@/lib/i18n";

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

const ROUND = "grid size-11 shrink-0 place-items-center rounded-full transition-colors duration-150 active:scale-[0.98]";

/** The idea box: type it, or tap the mic and say it in any language. `tools` sit beside the mic; `children` (photos) under the text. */
export function IdeaInput({
  value,
  onChange,
  onDictating,
  max = LIMITS.thoughtsMax,
  placeholder,
  script,
  id,
  label,
  rows = 6,
  tools,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  onDictating: (on: boolean) => void;
  /** Most characters the box takes. */
  max?: number;
  placeholder?: string;
  /** How spoken Hindi / Urdu is written. Default: Hindi in Devanagari; "urdu" for Urdu script. */
  script?: SpeechScript;
  id?: string;
  label?: string;
  rows?: number;
  /** More buttons at the start of the bar (Photos), shown while nobody is speaking. */
  tools?: ReactNode;
  /** Shown inside the box, under the text. */
  children?: ReactNode;
}) {
  const t = useT("createParts");
  const box = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const [full, setFull] = useState(false);

  const { status, error, elapsedMs, levels, start, finish, cancel, retry } = useDictation(
    (text) => {
      const before = latest.current.trimEnd();
      const next = before ? `${before} ${text}` : text;
      setFull(next.length > max);
      onChange(next.slice(0, max));
      const el = box.current;
      requestAnimationFrame(() => {
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
        el.scrollTop = el.scrollHeight;
      });
    },
    { script },
  );

  const busy = status !== "idle";
  useEffect(() => {
    onDictating(busy);
    return () => onDictating(false);
  }, [busy, onDictating]);

  return (
    <div>
      {/* The focus outline goes round the whole box, photos and buttons too, not just the text. */}
      <div className="rounded-[24px] bg-card has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-accent">
        <textarea
          ref={box}
          value={value}
          onChange={(e) => {
            setFull(false);
            onChange(e.target.value.slice(0, max));
          }}
          id={id}
          // The photo strip takes the room of two lines, so the box's bar stays clear of the sticky button below.
          rows={children ? Math.max(3, rows - 2) : rows}
          aria-label={label ?? t("yourIdea")}
          placeholder={placeholder ?? t("ideaPlaceholder")}
          className="block w-full resize-y rounded-[24px] bg-transparent focus-visible:outline-none! p-5 pb-2 text-lg leading-relaxed placeholder:text-faint sm:p-6 sm:pb-2 sm:text-xl"
        />
        {children}
        <div className="flex min-h-15 items-center justify-end gap-3 px-3 pb-3">
          {status === "idle" && tools && <div className="mr-auto flex items-center gap-2">{tools}</div>}
          {status === "idle" && (
            <button type="button" onClick={() => void start()} aria-label={t("speakIdea")} title={t("speakIdeaTitle")} className={`${ROUND} bg-fg/[0.06] text-fg hover:bg-fg/[0.1]`}>
              <Mic className="size-5" />
            </button>
          )}
          {status === "starting" && (
            <p role="status" className="flex-1 pl-2 text-[15px] text-muted">
              {t("openingMic")}
            </p>
          )}
          {status === "recording" && (
            <>
              <span role="status" className="sr-only">
                {t("listening")}
              </span>
              <span aria-hidden className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden pl-2">
                {levels.map((l, i) => (
                  <span key={i} className="w-[3px] shrink-0 rounded-full bg-accent" style={{ height: `${Math.max(10, l * 100)}%` }} />
                ))}
              </span>
              <span className="text-sm text-muted tabular-nums">{clock(elapsedMs)}</span>
            </>
          )}
          {status === "writing" && (
            <p role="status" className="flex flex-1 items-center gap-2 pl-2 text-[15px] text-muted">
              <Loader2 className="size-4 animate-spin" /> {t("writingDown")}
            </p>
          )}
          {busy && (
            <button type="button" onClick={cancel} aria-label={t("cancel")} title={t("cancel")} className={`${ROUND} bg-fg/[0.06] text-fg hover:bg-fg/[0.1]`}>
              <X className="size-5" />
            </button>
          )}
          {status === "recording" && (
            <button type="button" onClick={() => void finish()} aria-label={t("doneSpeaking")} title={t("done")} className={`${ROUND} bg-accent text-accent-ink hover:bg-accent/90`}>
              <Check className="size-5" />
            </button>
          )}
        </div>
      </div>
      {error != null && <InlineError className="mt-2" error={error} onRetry={retry} />}
      {full && <p className="mt-1.5 text-[13px] text-muted">{t("boxFull")}</p>}
    </div>
  );
}
