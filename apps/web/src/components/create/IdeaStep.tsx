"use client";

import { useMemo, type ReactNode } from "react";
import { Lightbulb, ListMusic } from "lucide-react";
import { LANGUAGES, MOODS, tidyLyrics, type PasteKind } from "@songmate/shared";
import { count, LIMITS } from "@/lib/lyrics";
import { cap } from "@/lib/songs";
import { Chip, Field, Segmented, cx } from "@/components/ui";
import { IdeaInput } from "./IdeaInput";
import { useIdeaPhotos } from "./IdeaPhotos";
import { ChipRow } from "./parts";
import { MoreOptions } from "./MoreOptions";
import { StyleChooser } from "./StyleChooser";
import { readsAs, setForm, withThoughts, type CreateForm } from "./useCreateForm";

const EXAMPLES = [
  "Missing my best friend who moved to another city",
  "Finally believing in myself after a hard year",
];

export const IDEA_BOX_ID = "idea-box";

const PLACEHOLDER: Record<PasteKind, string> = {
  thought: "A rainy evening in Mumbai, the day we met…",
  lyrics: "Paste or write your lyrics, in any shape. Verses, chorus, chords and timestamps are sorted out for you.",
};

/** Idea or lyrics: how the box is read. */
function ReadAsSwitch({ value, onChange }: { value: PasteKind; onChange: (v: PasteKind) => void }) {
  const options = [
    { value: "thought" as const, label: "Idea", icon: Lightbulb },
    { value: "lyrics" as const, label: "Lyrics", icon: ListMusic },
  ];
  return (
    <div role="group" aria-label="This is my" className="inline-flex rounded-full bg-fg/[0.06] p-0.5">
      {options.map(({ value: v, label, icon: Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cx(
            "inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors duration-150",
            value === v ? "bg-bg font-semibold text-fg shadow-card dark:bg-card-hover" : "text-muted hover:text-fg",
          )}
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Above the box: idea or lyrics, and what was spotted. Below it: characters left, and warnings. Tidying
 * 4,000 characters takes well under a millisecond, so the line count is the real one.
 */
function useBoxInfo(form: CreateForm, kind: PasteKind) {
  const text = form.thoughts;
  const tidy = useMemo(() => (kind === "lyrics" && text.trim() ? tidyLyrics(text, form.isDuet) : null), [kind, text, form.isDuet]);
  const cut = tidy?.report.cut ?? 0;
  return { text, lines: (tidy?.lyrics.lines.length ?? 0) + cut, cut };
}

function BoxHeader({ form, kind, onChange, actions }: { form: CreateForm; kind: PasteKind; onChange: (p: Partial<CreateForm>) => void; actions?: ReactNode }) {
  const { text, lines, cut } = useBoxInfo(form, kind);
  const spotted = form.readAs === "auto" && kind === "lyrics";
  return (
    <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
      <ReadAsSwitch
        value={kind}
        onChange={(readAs) => {
          onChange({ readAs });
          requestAnimationFrame(() => document.getElementById(IDEA_BOX_ID)?.focus({ preventScroll: true }));
        }}
      />
      <p className="ml-auto min-w-0 text-right text-[13px] text-muted max-sm:hidden">
        {kind === "lyrics" && text.trim() ? (
          <>
            {spotted && <span className="hidden sm:inline">Lyrics spotted · </span>}
            <span className={cx("tabular-nums", cut > 0 && "font-semibold text-warning")}>
              {lines} / {LIMITS.linesMax} lines
            </span>
          </>
        ) : kind === "lyrics" ? (
          "Paste them as they are"
        ) : null}
      </p>
      {actions}
    </div>
  );
}

function BoxMeter({ form, kind }: { form: CreateForm; kind: PasteKind }) {
  const { text, cut } = useBoxInfo(form, kind);
  if (!text.trim()) return null;
  const max = kind === "lyrics" ? LIMITS.boxMax : LIMITS.thoughtsMax;
  const long = text.length > max;
  const near = text.length > max - (kind === "lyrics" ? 1000 : 200);
  if (!near && !cut) return null;
  return (
    <div className="mt-2 px-1 text-[13px]">
      {near && (
        <p className={cx("text-right tabular-nums", long ? "font-semibold text-warning" : "text-muted")}>
          {count(text.length)} / {count(max)}
        </p>
      )}
      {kind === "lyrics" && cut > 0 && (
        <p className="mt-1 text-warning">
          Longer than one song (about 8 minutes): the last {cut} line{cut === 1 ? "" : "s"} will be left out.
        </p>
      )}
      {kind === "thought" && long && <p className="mt-1 text-warning">An idea can be up to {count(LIMITS.thoughtsMax)} characters. If these are your lyrics, switch to Lyrics.</p>}
    </div>
  );
}

/** Step 1 of a song: a prompt, or the person's own lyrics. */
export function IdeaStep({
  form,
  onChange,
  onDictating,
  actions,
  saveNote,
}: {
  form: CreateForm;
  onChange: (p: Partial<CreateForm>) => void;
  /** The user is speaking their idea, or it is being written down. */
  onDictating: (on: boolean) => void;
  /** New idea and History, on the row of Idea / Lyrics. */
  actions?: ReactNode;
  /** Whether the idea is saved, under the box. */
  saveNote?: ReactNode;
}) {
  const kind = readsAs(form);
  const lyrics = kind === "lyrics";
  const photos = useIdeaPhotos({
    state: form,
    update: (fn) => setForm((f) => ({ ...f, ...fn(f) })),
    what: "song",
    text: form.thoughts,
    setText: (fn) => setForm((f) => ({ ...f, ...withThoughts(f, fn(f.thoughts)) })),
    max: LIMITS.boxMax,
    language: form.language,
  });
  return (
    <div className="space-y-8">
      <div>
        <BoxHeader form={form} kind={kind} onChange={onChange} actions={actions} />
        <IdeaInput
          id={IDEA_BOX_ID}
          value={form.thoughts}
          onChange={(thoughts) => onChange(withThoughts(form, thoughts))}
          onDictating={onDictating}
          max={LIMITS.boxMax}
          label={lyrics ? "Your lyrics" : "Your idea"}
          placeholder={PLACEHOLDER[kind]}
          rows={lyrics ? 12 : 6}
          tools={photos.button}
        >
          {photos.strip}
        </IdeaInput>
        <BoxMeter form={form} kind={kind} />
        {saveNote}
        {!form.thoughts.trim() && !lyrics && (
          <div role="group" aria-label="Examples" className="scrollbar-none -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
            {EXAMPLES.map((t) => (
              <Chip key={t} aria-pressed={undefined} onClick={() => onChange(withThoughts(form, t))} className="min-h-11 shrink-0 font-normal">
                {t}
              </Chip>
            ))}
          </div>
        )}
      </div>
      <Field label="Song type">
        <Segmented
          label="Song type"
          value={form.isDuet}
          onChange={(isDuet) => onChange({ isDuet })}
          options={[
            { value: false, label: "Solo" },
            { value: true, label: "Duet" },
          ]}
        />
      </Field>
      <Field label="Language">
        <ChipRow label="Language" values={LANGUAGES} value={form.language} text={cap} onChange={(language) => onChange({ language, languagePicked: true })} />
      </Field>
      <Field label="Mood">
        <ChipRow label="Mood" values={MOODS} value={form.mood} text={cap} onChange={(mood) => onChange({ mood })} />
      </Field>
      <StyleChooser form={form} onChange={onChange} />
      <MoreOptions form={form} onChange={onChange} />
    </div>
  );
}
