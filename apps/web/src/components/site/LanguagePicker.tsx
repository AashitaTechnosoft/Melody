"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Globe, LoaderCircle } from "lucide-react";
import { STORY_LANGS, storyLangInfo, type StoryLang } from "@songmate/shared";
import { cx } from "@/components/ui";
import { useLang, useT } from "@/lib/i18n";

/**
 * The app's language menu: a globe button with the language's own name, and a list of every language by
 * its own name. Hindi and English switch at once; the others are translated on the API the first time,
 * with a spinner on the one loading. Closes on Escape, a click outside, or a pick; the arrow keys, Home
 * and End move through the list.
 *
 * In a header (`up` off) the menu hangs below; on phones it hangs from the header's right edge (the
 * button's box is not positioned below `sm`), so it never runs off a narrow screen. `up` opens it above
 * the button, left-aligned, for the sidebar's foot. `compact` keeps only the globe below 400px, for the
 * app's crowded phone top bar. `plain` drops the outline, to match the Tools button beside it in the app.
 */
export function LanguagePicker({ up = false, compact = false, plain = false }: { up?: boolean; compact?: boolean; plain?: boolean }) {
  const { lang, shown, loading, failed, setLang } = useLang();
  const t = useT("nav");
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const options = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button[data-lang]") ?? []);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  // Outside click and Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Opening puts focus on the language in use, so the arrows start from there.
  useEffect(() => {
    if (!open) return;
    const all = options();
    (all.find((b) => b.dataset.lang === shown) ?? all[0])?.focus({ preventScroll: true });
    // Only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onListKey = (e: React.KeyboardEvent) => {
    const all = options();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % all.length;
    else if (e.key === "ArrowUp") next = i < 0 ? all.length - 1 : (i - 1 + all.length) % all.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = all.length - 1;
    if (next < 0) return;
    e.preventDefault();
    all[next]?.focus();
  };

  const pick = (code: StoryLang) => {
    setLang(code);
    close(true);
  };

  return (
    <div
      ref={wrap}
      className={up ? "relative" : "sm:relative"}
      onBlur={(e) => {
        // Tabbing out of the menu closes it.
        if (open && !wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("langLabel", { lang: storyLangInfo(shown).native })}
        aria-busy={loading || undefined}
        className={cx(
          "inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-card px-3 text-sm font-semibold text-fg transition-colors duration-200 max-[359px]:px-2.5",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          plain && "lg:min-h-10",
          open ? "border-accent" : plain ? "border-transparent hover:bg-card-hover" : "border-line hover:border-line-strong",
        )}
      >
        {loading ? (
          <LoaderCircle className="size-[18px] shrink-0 animate-spin text-muted" aria-hidden />
        ) : (
          <Globe className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
        )}
        <span lang={shown} dir="auto" className={compact ? "max-[399px]:sr-only" : "max-[359px]:sr-only"}>
          {storyLangInfo(shown).native}
        </span>
        <ChevronDown
          className={cx("size-3.5 shrink-0 text-faint transition-transform duration-200", open && "rotate-180")}
          strokeWidth={2.4}
          aria-hidden
        />
      </button>

      {open && (
        <div
          id={menuId}
          ref={list}
          onKeyDown={onListKey}
          className={cx(
            "sd-menuin absolute z-40 w-[248px] max-w-[calc(100vw-24px)] rounded-[18px] border border-line bg-card p-1.5",
            up ? "bottom-[calc(100%+8px)] left-0" : "top-[calc(100%-4px)] right-3 sm:top-[calc(100%+8px)] sm:right-0",
            "shadow-[0_24px_60px_rgb(0_0_0/0.18)] dark:shadow-[0_24px_60px_rgb(0_0_0/0.7)]",
          )}
        >
          <p className="px-3 pt-2 pb-1.5 text-xs font-semibold text-faint">{t("langTitle")}</p>
          <div className="max-h-[min(60vh,440px)] overflow-y-auto overscroll-contain">
            {STORY_LANGS.map((l) => {
              const current = l.code === shown;
              const busy = loading && l.code === lang && l.code !== shown;
              return (
                <button
                  key={l.code}
                  type="button"
                  data-lang={l.code}
                  lang={l.code}
                  aria-pressed={current}
                  aria-busy={busy || undefined}
                  onClick={() => pick(l.code)}
                  className={cx(
                    "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-start text-base font-semibold text-fg transition-colors",
                    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                    current ? "bg-accent/12" : "hover:bg-fg/[0.06]",
                  )}
                >
                  <span dir={l.dir}>{l.native}</span>
                  {busy ? (
                    <LoaderCircle className="size-[18px] shrink-0 animate-spin text-muted" aria-hidden />
                  ) : (
                    <Check
                      className={cx("size-[18px] shrink-0 text-accent", current ? "opacity-100" : "opacity-0")}
                      strokeWidth={2.6}
                      aria-hidden
                    />
                  )}
                </button>
              );
            })}
          </div>
          {failed && (
            <p role="status" className="mx-1.5 mt-1.5 rounded-lg bg-fg/[0.04] px-3 py-2 text-xs leading-normal text-muted">
              {t("langFailed")}
            </p>
          )}
          <p className="mt-1.5 border-t border-line px-3 pt-2.5 pb-2 text-xs leading-normal text-faint">{t("moreLangs")}</p>
        </div>
      )}
    </div>
  );
}
