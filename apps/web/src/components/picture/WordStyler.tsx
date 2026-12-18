"use client";

import { useMemo, useRef, useState, type PointerEvent } from "react";
import { Bold, Eraser, Italic, X } from "lucide-react";
import { restyle, stylesOf, wordsOf, type Span, type StyleChange, type TextMark, type WordStyle } from "@/lib/pictureText";
import { cx } from "@/components/ui";
import { Swatches, TEXT_COLORS } from "@/components/picture/controls";
import { useT } from "@/lib/i18n";

const keyOf = (line: number, word: number) => `${line}:${word}`;

/**
 * The words on the picture, to pick and style: tap words (or drag across them) to select them, then colour
 * them, make them bold or slanted. Always whole words, so Hindi and Urdu letters keep joining up.
 */
export function WordStyler<L extends number | string>({
  lines,
  marks,
  onChange,
  base,
  family,
  rtl,
}: {
  /** The lines on the picture: `key` is what marks point at. */
  lines: { key: L; text: string }[];
  /** The user's own marks. */
  marks: TextMark<L>[];
  onChange: (marks: TextMark<L>[]) => void;
  /** Spans from elsewhere (the AI's special words), shown under the user's own. */
  base?: (key: L, text: string) => Span[];
  family?: string;
  rtl?: boolean;
}) {
  const t = useT("pictureParts");
  const laid = useMemo(
    () =>
      lines.map((l) => {
        const words = wordsOf(l.text);
        const under = base?.(l.key, l.text) ?? [];
        const mine = marks.filter((m) => m.line === l.key);
        return { ...l, words, under: stylesOf(words, under), styles: stylesOf(words, [...under, ...mine]) };
      }),
    [lines, marks, base],
  );
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  // Words since gone (lines edited or unchosen) can't stay picked.
  const valid = useMemo(() => new Set(laid.flatMap((l, li) => l.words.map((_, wi) => keyOf(li, wi)))), [laid]);
  const chosen = useMemo(() => new Set([...picked].filter((k) => valid.has(k))), [picked, valid]);

  /** Every word in reading order, for a drag across lines. */
  const order = useMemo(() => laid.flatMap((l, li) => l.words.map((_, wi) => keyOf(li, wi))), [laid]);
  const press = useRef<{ from: string; moved: boolean; before: ReadonlySet<string> } | null>(null);

  const wordAt = (e: PointerEvent) => (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-word]")?.dataset.word ?? null;
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const k = wordAt(e);
    if (!k || e.button > 0) return;
    press.current = { from: k, moved: false, before: chosen };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p) return;
    const k = wordAt(e);
    if (!k || (k === p.from && !p.moved)) return;
    p.moved = true;
    const [a, b] = [order.indexOf(p.from), order.indexOf(k)].sort((x, y) => x - y);
    setPicked(new Set(order.slice(a, b + 1)));
  };
  const up = () => {
    const p = press.current;
    press.current = null;
    if (!p || p.moved) return;
    const next = new Set(p.before);
    if (next.has(p.from)) next.delete(p.from);
    else next.add(p.from);
    setPicked(next);
  };

  const selected = laid.flatMap((l, li) => l.words.map((_, wi) => ({ li, wi })).filter(({ wi }) => chosen.has(keyOf(li, wi))));
  const all = (f: (s: WordStyle) => boolean) => selected.length > 0 && selected.every(({ li, wi }) => f(laid[li].styles[wi]));
  const allBold = all((s) => !!s.bold);
  const allItalic = all((s) => !!s.italic);
  const shared = selected.length ? laid[selected[0].li].styles[selected[0].wi].color : undefined;
  const color = shared && shared !== "auto" && all((s) => s.color === shared) ? shared : null;

  /** Applies `change` to the picked words; `per` can give each word its own. */
  const apply = (change: StyleChange | ((under: WordStyle) => StyleChange)) => {
    let next = marks;
    laid.forEach((l, li) => {
      const mine = selected.filter((s) => s.li === li).map((s) => s.wi);
      if (!mine.length) return;
      if (typeof change !== "function") next = restyle(next, l.key, l.text, mine, change);
      else
        for (const wi of mine) next = restyle(next, l.key, l.text, [wi], change(l.under[wi]));
    });
    onChange(next);
  };

  return (
    <div className="rounded-[18px] bg-card p-3">
      <p className="mb-2 px-1 text-[13px] text-muted">{t("tapWords")}</p>
      <div
        className="max-h-72 cursor-pointer space-y-1.5 overflow-y-auto px-1 select-none"
        style={{ fontFamily: family, touchAction: "pan-y" }}
        dir={rtl ? "rtl" : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (press.current = null)}
      >
        {laid.map((l, li) => (
          <p key={String(l.key)} className="text-[17px] leading-[2.1]">
            {l.words.map((wd, wi) => {
              const s = l.styles[wi];
              const k = keyOf(li, wi);
              const tint = s.color && s.color !== "auto" ? s.color : s.accent && s.color !== "auto" ? "var(--sm-accent)" : null;
              return (
                <span key={wi}>
                  {wi > 0 && " "}
                  <button
                    type="button"
                    data-word={k}
                    aria-pressed={chosen.has(k)}
                    onClick={(e) => {
                      // Keyboards only: pointers are handled above.
                      if (e.detail !== 0) return;
                      const next = new Set(chosen);
                      if (next.has(k)) next.delete(k);
                      else next.add(k);
                      setPicked(next);
                    }}
                    className={cx("rounded-md px-0.5 transition-colors", chosen.has(k) ? "bg-accent/20 ring-2 ring-accent" : "hover:bg-fg/[0.06]")}
                    style={{
                      fontWeight: s.bold ? 700 : undefined,
                      fontStyle: s.italic ? "italic" : undefined,
                      textDecorationLine: tint ? "underline" : undefined,
                      textDecorationColor: tint ?? undefined,
                      textDecorationThickness: tint ? 4 : undefined,
                      textUnderlineOffset: tint ? 6 : undefined,
                    }}
                  >
                    {wd.text}
                  </button>
                </span>
              );
            })}
          </p>
        ))}
      </div>
      {selected.length > 0 && (
        <div role="toolbar" aria-label={t("styleWords")} className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold">{selected.length === 1 ? t("wordOne") : t("wordMany", { count: selected.length })}</span>
            <span className="flex-1" />
            <button type="button" aria-label={t("bold")} aria-pressed={allBold} onClick={() => apply({ bold: !allBold })} className={cx("grid size-9 place-items-center rounded-[10px] transition-colors", allBold ? "bg-accent/15 text-accent" : "bg-fg/[0.06] hover:bg-fg/[0.1]")}>
              <Bold className="size-4" aria-hidden />
            </button>
            <button type="button" aria-label={t("italic")} aria-pressed={allItalic} onClick={() => apply({ italic: !allItalic })} className={cx("grid size-9 place-items-center rounded-[10px] transition-colors", allItalic ? "bg-accent/15 text-accent" : "bg-fg/[0.06] hover:bg-fg/[0.1]")}>
              <Italic className="size-4" aria-hidden />
            </button>
            <button type="button" onClick={() => apply("clear")} className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-fg/[0.06] px-3 text-[13px] font-semibold hover:bg-fg/[0.1]">
              <Eraser className="size-4" aria-hidden /> {t("clear")}
            </button>
            <button type="button" aria-label={t("done")} onClick={() => setPicked(new Set())} className="grid size-9 place-items-center rounded-[10px] text-muted hover:bg-fg/[0.06] hover:text-fg">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <Swatches
            label={t("wordsColour")}
            value={color}
            colors={TEXT_COLORS}
            auto={t("auto")}
            onChange={(c) => apply(c ? { color: c } : (under) => ({ color: under.accent ? "auto" : undefined }))}
          />
        </div>
      )}
    </div>
  );
}
