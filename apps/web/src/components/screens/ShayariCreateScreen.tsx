"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Feather, Loader2, Plus } from "lucide-react";
import {
  AVOID_MAX,
  isRtl,
  SHAYARI_CHANGES,
  SHAYARI_LANGUAGES,
  SHAYARI_LENGTHS,
  SHAYARI_LIMITS,
  SHAYARI_STYLES,
  SHAYARI_THEMES,
  shorterLength,
  thoughtShayariLanguage,
  type SaveShayariInput,
  type SuggestShayariInput,
  type ShayariChange,
  type ShayariLanguage,
  type ShayariLength,
  type ShayariStyle,
  type ShayariText,
  type ShayariTheme,
  type Photo,
  type ThoughtReading,
} from "@songmate/shared";
import { api, isApiError } from "@/lib/api";
import { newId } from "@/lib/ideas";
import { useShayariHandoff } from "@/lib/shayariHandoff";
import { fontFor, SHAYARI_FONTS } from "@/lib/shayariFonts";
import { useHydrated } from "@/lib/store";
import { parseChosen, parseReading, readingField, readingOf, withChosen } from "@/lib/thought";
import { useT } from "@/lib/i18n";
import { useShayariOptions } from "@/components/screens/ShayariListScreen";
import { ErrorState, InlineError } from "@/components/ApiState";
import { EqBars } from "@/components/brand";
import { Advanced } from "@/components/create/Advanced";
import { IdeaInput } from "@/components/create/IdeaInput";
import { useIdeaPhotos } from "@/components/create/IdeaPhotos";
import { parsePhotos } from "@/components/create/useCreateForm";
import { SPARES_UNTIL, useSpare } from "@/components/create/useSpare";
import { ReadingNote, useThoughtReading } from "@/components/create/ThoughtReading";
import { ActionBar, ChipRow, CreateKindSwitch, StepHeader } from "@/components/create/parts";
import { Couplets, PromptLayout, PromptPanel } from "@/components/history/PromptView";
import { ShayariStudio } from "@/components/shayari/ShayariStudio";
import { Button, Card, Chip, EmptyState, Field, LinkButton, PageSkeleton, Segmented, Toggle, cx } from "@/components/ui";

const STORE = "songmate:shayari:draft";

/** The example thoughts' keys in the shayariCreateScreen area. */
const EXAMPLES = ["example1", "example2", "example3", "example4"] as const;

type Step = "idea" | "pick" | "edit" | "studio";

/** What a reading of the thought sets, unless the person picked it. */
const AUTO_FIELDS = ["theme", "style"] as const;
type AutoField = (typeof AUTO_FIELDS)[number];
const AUTO_KEYS: Record<AutoField, readonly string[]> = { theme: ["theme"], style: ["style"] };

/** A take, and the change it was written again with, if any. */
type TakeText = ShayariText & { how?: ShayariChange };

interface Draft {
  v: 1;
  step: Step;
  /** The shayari's id, made up front so saving twice never makes two. */
  id: string;
  thoughts: string;
  lines: ShayariLength;
  theme: ShayariTheme;
  style: ShayariStyle;
  language: ShayariLanguage;
  /** The person chose the language: until then it follows the language and letters the thought is typed in. */
  languagePicked: boolean;
  ghazal: boolean;
  penName: string;
  suggestions: TakeText[] | null;
  /** What the suggestions were written for. */
  askedFor: string | null;
  /** The words being edited, and then made into a card. */
  text: ShayariText | null;
  design: Record<string, unknown>;
  songId: string | null;
  /** Photos added to the thought (POST /api/photos): what the AI saw in them goes into the shayari. */
  photos: Photo[];
  /** The one of `photos` the card starts on; null: none. */
  backgroundPhotoId: string | null;
  /** What the thought was understood as (POST /api/thought/read); null until it is read. */
  reading: ThoughtReading | null;
  /** The trimmed thought `reading` was made from. */
  readingFor: string | null;
  /** What the person picked themselves, so a reading leaves it alone. */
  chosen: AutoField[];
  /** The hand-off from Create this draft started from, or the last one seen (shayariHandoff). */
  from?: string;
}

const fresh = (keep?: Partial<Draft>): Draft => ({
  v: 1,
  step: "idea",
  id: keep?.id ?? newId(),
  thoughts: "",
  lines: 4,
  theme: "auto",
  style: "simple",
  language: "hindi",
  languagePicked: false,
  ghazal: false,
  penName: "",
  suggestions: null,
  askedFor: null,
  text: null,
  design: {},
  songId: null,
  photos: [],
  backgroundPhotoId: null,
  reading: null,
  readingFor: null,
  chosen: [],
  ...keep,
});

/** A new thought. Its shayari is in the language and letters it is typed in, unless the person chose the language. */
const withThoughts = (d: Draft, thoughts: string): Draft => ({ ...d, thoughts, ...(d.languagePicked ? {} : { language: thoughtShayariLanguage(thoughts) }) });

/** The reading of `thoughts`, with the theme and style it suggests where the person picked none. Nothing when the thought is another now. */
function withReading(d: Draft, thoughts: string, reading: ThoughtReading): Draft {
  if (d.thoughts.trim() !== thoughts) return d;
  return { ...d, reading, readingFor: thoughts, ...(d.chosen.includes("theme") ? {} : { theme: reading.theme }), ...(d.chosen.includes("style") ? {} : { style: reading.style }) };
}

function readDraft(): Draft {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Draft | null;
    if (raw?.v === 1 && typeof raw.id === "string") {
      const reading = parseReading(raw.reading);
      // A draft from before readings: what isn't the default was picked.
      const before = AUTO_FIELDS.filter((c) => raw[c] !== undefined && raw[c] !== fresh()[c]);
      return {
        ...fresh(),
        ...raw,
        photos: parsePhotos(raw.photos),
        reading,
        readingFor: reading && typeof raw.readingFor === "string" ? raw.readingFor : null,
        chosen: parseChosen(raw.chosen, AUTO_FIELDS, before),
        // A draft from before: a language other than the default was picked.
        languagePicked: typeof raw.languagePicked === "boolean" ? raw.languagePicked : raw.language !== undefined && raw.language !== fresh().language,
        step: raw.step === "pick" && !raw.suggestions?.length ? "idea" : raw.step,
      };
    }
  } catch {
    // A broken draft is no draft.
  }
  return fresh();
}

const askKey = (d: Draft) =>
  JSON.stringify([d.thoughts.trim(), d.lines, d.theme, d.style, d.language, d.ghazal && d.lines >= 4, d.penName.trim(), ...(d.photos.length ? [d.photos.map((p) => p.id)] : [])]);

/** The request for one take. The reading isn't in askKey: it follows from the thought. */
const askFor = (d: Draft): SuggestShayariInput => ({
  thoughts: d.thoughts.trim(),
  lines: d.lines,
  theme: d.theme,
  style: d.style,
  language: d.language,
  ghazal: d.ghazal && d.lines >= 4,
  penName: d.penName.trim(),
  count: 1,
  ...(d.photos.length ? { photoIds: d.photos.map((p) => p.id) } : {}),
  ...readingField(d),
});

/** What the suggestions were asked for, from `askedFor` (askKey's order). */
function promptOf(askedFor: string | null): Record<string, unknown> | null {
  try {
    const a: unknown = askedFor ? JSON.parse(askedFor) : null;
    if (!Array.isArray(a)) return null;
    const [thoughts, lines, theme, style, language, ghazal, penName] = a as unknown[];
    return { thoughts, lines, theme, style, language, ghazal, penName };
  } catch {
    return null;
  }
}

/** What the studio opens with. */
function studioInput(d: Draft, text: ShayariText): SaveShayariInput {
  const lines = text.lines.map((l) => l.trim()).filter(Boolean);
  return {
    thoughts: d.thoughts.trim() || lines.join(" ").slice(0, SHAYARI_LIMITS.thoughtsMax),
    theme: d.theme,
    style: d.style,
    language: d.language,
    ghazal: d.ghazal && d.lines >= 4,
    penName: d.penName.trim(),
    title: text.title.trim(),
    lines,
    glossary: text.glossary,
    highlights: text.highlights ?? [],
    design: withPhoto(d),
    songId: d.songId,
  };
}

/** A card not designed yet starts on the photo chosen for it (kept by its URL, so it opens on any device). */
function withPhoto(d: Draft): Record<string, unknown> {
  const photo = d.photos.find((p) => p.id === d.backgroundPhotoId);
  if (!photo || Object.keys(d.design).length) return d.design;
  return { v: 1, background: "photo", photoUrl: photo.url };
}

const STEP_NO: Record<Step, 1 | 2 | 3> = { idea: 1, pick: 2, edit: 2, studio: 3 };

/** Shown while the AI writes. */
function Writing() {
  const t = useT("shayariCreateScreen");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-5 py-24 text-center text-muted">
      <EqBars className="h-8" />
      <div role="status">
        <p className="text-fg">{t("writingTakes")}</p>
        <p className="mt-1.5 text-[13px]">{t("writingWait")}</p>
      </div>
      <p className="text-[13px] tabular-nums" aria-hidden>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
    </div>
  );
}

/** Thought, filters, three takes to pick from, then the card studio. */
export function ShayariCreateScreen() {
  const t = useT("shayariCreateScreen");
  const tp = useT("createParts");
  const options = useShayariOptions();
  const hydrated = useHydrated();
  const handed = useShayariHandoff();
  const [draft, setDraft] = useState<Draft>(() => (typeof window === "undefined" ? fresh({ id: "" }) : readDraft()));
  // Every change on screen is the person's: a theme or style in it is theirs from now on.
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p, chosen: withChosen(d.chosen, p, AUTO_KEYS), ...("language" in p ? { languagePicked: true } : {}) }));
  const photos = useIdeaPhotos({
    state: draft,
    update: (fn) => setDraft((d) => ({ ...d, ...fn(d) })),
    what: "shayari",
    text: draft.thoughts,
    setText: (fn) => setDraft((d) => ({ ...d, thoughts: fn(d.thoughts) })),
    max: SHAYARI_LIMITS.thoughtsMax,
    language: draft.language,
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(draft));
    } catch {
      // Full or blocked storage: the draft just isn't kept.
    }
  }, [draft]);

  const [dictating, setDictating] = useState(false);
  /** "Write for me" waits for the thought to be read. */
  const [understanding, setUnderstanding] = useState(false);
  const reader = useThoughtReading({
    text: draft.thoughts,
    enabled: hydrated && draft.step === "idea" && draft.thoughts.trim().length >= SHAYARI_LIMITS.thoughtsMin && draft.thoughts.length <= SHAYARI_LIMITS.thoughtsMax && !dictating,
    has: readingOf(draft) !== null,
    onReading: (thoughts, reading) => setDraft((d) => withReading(d, thoughts, reading)),
  });
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<unknown>(null);
  /** The take being written again, and how. */
  const [changing, setChanging] = useState<{ take: TakeText; how: ShayariChange } | null>(null);
  const [changeError, setChangeError] = useState<{ take: TakeText; error: unknown } | null>(null);
  /** The take a name is being typed for. */
  const [naming, setNaming] = useState<TakeText | null>(null);
  const [name, setName] = useState("");
  const ask = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  /** What the studio starts from, fixed when it opens. */
  const [studioStart, setStudioStart] = useState<SaveShayariInput | null>(() => (draft.step === "studio" && draft.text ? studioInput(draft, draft.text) : null));

  useEffect(() => () => ask.current?.abort(), []);

  const thin = draft.thoughts.trim().length < SHAYARI_LIMITS.thoughtsMin;
  // The next take is written while the first is read.
  const lastTake = useRef<HTMLDivElement>(null);
  const [arrived, setArrived] = useState(0);
  useEffect(() => {
    if (arrived) lastTake.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [arrived]);
  const spare = useSpare<TakeText>({
    from: thin ? null : askKey(draft),
    ahead: draft.step === "pick" && !asking && !!draft.suggestions?.length && draft.suggestions.length < SPARES_UNTIL,
    count: draft.suggestions?.length ?? 0,
    make: async (signal) => {
      const avoid = (draft.suggestions ?? []).slice(-AVOID_MAX).map((s) => ({ title: s.title, lines: s.lines }));
      return (await api.suggestShayari({ ...askFor(draft), avoid }, signal))[0];
    },
    show: (take) => {
      setDraft((d) => ({ ...d, suggestions: [...(d.suggestions ?? []), take], askedFor: askKey(d) }));
      setArrived((n) => n + 1);
    },
  });

  /** Stops whatever the AI is writing. */
  function stopWriting() {
    ask.current?.abort();
    ask.current = null;
    setAsking(false);
    setChanging(null);
    setChangeError(null);
    setNaming(null);
  }

  // Words handed over (Create's lyrics, the home page's box) start a new shayari, once each (also when this page was kept, hidden, since an earlier visit).
  if (handed && draft.from !== handed.id) {
    setDraft(fresh({ thoughts: handed.thoughts, language: handed.language, languagePicked: handed.picked, photos: parsePhotos(handed.photos), backgroundPhotoId: handed.backgroundPhotoId, style: draft.style, penName: draft.penName, from: handed.id, chosen: draft.chosen.filter((c) => c === "style") }));
    setAsking(false);
    setAskError(null);
    setStudioStart(null);
  }

  const lastStep = useRef(draft.step);
  useEffect(() => {
    if (lastStep.current === draft.step) return;
    lastStep.current = draft.step;
    window.scrollTo({ top: 0, behavior: "instant" });
    title.current?.focus({ preventScroll: true });
  }, [draft.step]);

  if (!hydrated) return <PageSkeleton />;

  async function suggest(d: Draft = draft) {
    stopWriting();
    const ctrl = new AbortController();
    ask.current = ctrl;
    const key = askKey(d);
    setAsking(true);
    setAskError(null);
    patch({ step: "pick" });
    try {
      const list = await api.suggestShayari(
        askFor(d),
        ctrl.signal,
      );
      if (ask.current === ctrl) patch({ suggestions: list, askedFor: key });
    } catch (err) {
      if (ask.current === ctrl) setAskError(err);
    } finally {
      if (ask.current === ctrl) {
        ask.current = null;
        setAsking(false);
      }
    }
  }

  /** A take written again with one change; the new one goes right after it, and it stays. */
  async function change(take: TakeText, how: ShayariChange, withName?: string) {
    stopWriting();
    const d = draft;
    const same = d.lines === take.lines.length ? d.lines : (SHAYARI_LENGTHS.find((n) => n === take.lines.length) ?? d.lines);
    const lines = how === "shorter" ? (shorterLength(take.lines.length) ?? same) : same;
    const ctrl = new AbortController();
    ask.current = ctrl;
    setChanging({ take, how });
    try {
      const [written] = await api.suggestShayari(
        {
          thoughts: d.thoughts.trim(),
          lines,
          theme: d.theme,
          style: d.style,
          language: d.language,
          ghazal: d.ghazal && lines >= 4,
          penName: d.penName.trim(),
          count: 1,
          change: { how, title: take.title, lines: take.lines, ...(withName ? { name: withName } : {}) },
          ...(d.photos.length ? { photoIds: d.photos.map((p) => p.id) } : {}),
          ...readingField(d),
        },
        ctrl.signal,
      );
      if (ask.current !== ctrl || !written) return;
      setDraft((now) => ({ ...now, suggestions: (now.suggestions ?? []).flatMap((s) => (s === take ? [s, { ...written, how }] : [s])) }));
    } catch (error) {
      if (ask.current === ctrl) setChangeError({ take, error });
    } finally {
      if (ask.current === ctrl) {
        ask.current = null;
        setChanging(null);
      }
    }
  }

  /** The thought is read first (if the pause didn't), then the same question goes back to its answers, a new one asks again. */
  async function writeForMe() {
    if (understanding) return;
    let d = draft;
    if (!readingOf(d)) {
      setUnderstanding(true);
      const reading = await reader.readNow().finally(() => setUnderstanding(false));
      // The state set by the reading isn't in this render's `draft` yet.
      if (reading) d = withReading(d, d.thoughts.trim(), reading);
    }
    if (d.suggestions?.length && d.askedFor === askKey(d)) patch({ step: "pick" });
    else void suggest(d);
  }

  const editText = (text: ShayariText) => {
    stopWriting();
    patch({ step: "edit", text: { ...text, lines: [...text.lines] } });
  };
  const writeOwn = () => editText({ title: "", lines: Array.from({ length: draft.lines }, () => ""), glossary: [] });

  const openStudio = () => {
    const text = draft.text;
    if (!text) return;
    const start = studioInput(draft, text);
    setStudioStart(start);
    setSaved(false);
    patch({ step: "studio", text: { ...text, lines: start.lines } });
  };

  function back() {
    stopWriting();
    setAskError(null);
    setDraft((d) => ({ ...d, step: d.step === "studio" ? "edit" : d.step === "edit" && d.suggestions?.length ? "pick" : "idea" }));
  }

  const startNew = () => {
    setSaved(false);
    setStudioStart(null);
    setDraft((d) => fresh({ language: d.language, languagePicked: d.languagePicked, style: d.style, penName: d.penName, from: d.from, chosen: d.chosen.filter((c) => c === "style") }));
  };

  // ---- studio
  if (draft.step === "studio" && draft.text && studioStart) {
    return (
      <Page wide>
        <StepHeader titleRef={title} step={3} title={t("studioTitle")} sub={t("studioSub")} onBack={back} />
        <ShayariStudio
          key={draft.id}
          id={draft.id}
          initial={studioStart}
          saved={false}
          onChange={(input) => setDraft((d) => ({ ...d, text: d.text && { ...d.text, title: input.title, lines: input.lines }, design: input.design, songId: input.songId }))}
          onSaved={() => setSaved(true)}
          footer={
            saved && (
              <div className="mt-4 flex flex-wrap gap-2">
                <LinkButton href={`/app/shayari/${draft.id}`} variant="ghost" size="sm">
                  {t("openInMine")}
                </LinkButton>
                <Button variant="ghost" size="sm" onClick={startNew}>
                  <Plus className="size-4" aria-hidden /> {t("writeAnother")}
                </Button>
              </div>
            )
          }
        />
      </Page>
    );
  }

  // ---- edit
  if (draft.step === "edit" && draft.text) {
    const text = draft.text;
    const filled = text.lines.filter((l) => l.trim()).length;
    const setLine = (i: number, v: string) => patch({ text: { ...text, lines: text.lines.map((l, j) => (j === i ? v : l)) } });
    const rtl = isRtl(draft.language);
    const font = SHAYARI_FONTS[fontFor(draft.language, undefined)].family ?? undefined;
    const input = "w-full rounded-[14px] bg-card px-4 py-3 text-lg text-fg placeholder:text-faint";
    return (
      <Page>
        <StepHeader titleRef={title} step={2} title={t("editTitle")} sub={t("editSub")} onBack={back} />
        <div className="space-y-2" dir={rtl ? "rtl" : undefined} style={{ fontFamily: font }}>
          <input className={input} value={text.title} maxLength={SHAYARI_LIMITS.titleMax} placeholder={t("titlePlaceholder")} aria-label={t("titleLabel")} onChange={(e) => patch({ text: { ...text, title: e.target.value } })} />
          {text.lines.map((l, i) => (
            <input
              key={i}
              className={cx(input, i % 2 === 1 && "mb-4")}
              value={l}
              maxLength={SHAYARI_LIMITS.lineMax}
              placeholder={i % 2 === 0 ? t("firstLine") : t("secondLine")}
              aria-label={t("lineN", { n: i + 1 })}
              onChange={(e) => setLine(i, e.target.value)}
            />
          ))}
        </div>
        {text.lines.length < SHAYARI_LIMITS.linesMax && (
          <Button variant="ghost" className="mt-1" onClick={() => patch({ text: { ...text, lines: [...text.lines, "", ""].slice(0, SHAYARI_LIMITS.linesMax) } })}>
            <Plus className="size-4" aria-hidden /> {t("addSher")}
          </Button>
        )}
        {text.glossary.length > 0 && (
          <Card className="mt-6 p-4">
            <h3 className="mb-2 text-[15px] font-semibold">{t("glossary")}</h3>
            <dl className="space-y-1.5" dir={rtl ? "rtl" : undefined} style={{ fontFamily: font }}>
              {text.glossary.map((g) => (
                <div key={g.word} className="flex flex-wrap gap-x-2">
                  <dt className="font-semibold">{g.word}</dt>
                  <dd className="text-muted">{g.meaning}</dd>
                </div>
              ))}
            </dl>
          </Card>
        )}
        <ActionBar>
          {filled < 2 && <p className="text-center text-[13px] text-muted">{t("twoLines")}</p>}
          <Button size="lg" className="w-full" disabled={filled < 2} onClick={openStudio}>
            {t("makeBeautiful")}
          </Button>
        </ActionBar>
      </Page>
    );
  }

  // ---- pick
  if (draft.step === "pick") {
    const list = draft.suggestions ?? [];
    const refused = isApiError(askError, "ai_refused");
    return (
      <Page wide>
        <StepHeader titleRef={title} step={2} title={t("pickTitle")} sub={!asking && list.length > 1 ? t("takesCount", { count: list.length }) : undefined} onBack={back} />
        {asking ? (
          <Writing />
        ) : list.length > 0 ? (
          <PromptLayout prompt={<PromptPanel kind="shayari" prompt={promptOf(draft.askedFor ?? askKey(draft))} onEdit={back} />}>
            {askError != null && <InlineError className="mb-4" error={askError} onRetry={refused ? undefined : () => suggest()} />}
            {spare.error != null && <InlineError className="mb-4" error={spare.error} onRetry={spare.another} />}
            <div className={cx("grid gap-4", list.length > 1 && "md:grid-cols-2")}>
              {list.map((s, i) => (
                <Card key={i} className="flex scroll-mt-24 scroll-mb-44 flex-col p-5" ref={i === list.length - 1 ? lastTake : undefined}>
                  <p className="mb-1 text-[13px] text-muted">
                    {[list.length > 1 && t("takeN", { n: i + 1 }), s.how && t(`change_${s.how}`)].filter(Boolean).join(" · ")}
                  </p>
                  {s.title && (
                    <h2 className="mb-3 text-lg font-semibold" dir={isRtl(draft.language) ? "rtl" : undefined} style={{ fontFamily: SHAYARI_FONTS[fontFor(draft.language, undefined)].family ?? undefined }}>
                      {s.title}
                    </h2>
                  )}
                  <Couplets lines={s.lines} language={draft.language} className="text-lg" />
                  {s.glossary.length > 0 && (
                    <dl className="mt-4 space-y-1 border-t border-line pt-3 text-[13px]" dir={isRtl(draft.language) ? "rtl" : undefined}>
                      {s.glossary.map((g) => (
                        <div key={g.word} className="flex flex-wrap gap-x-1.5">
                          <dt className="font-semibold">{g.word}</dt>
                          <dd className="text-muted">{g.meaning}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <div className="mt-auto pt-5">
                    <div role="group" aria-label={t("changeTake")} className="flex flex-wrap gap-2">
                      {SHAYARI_CHANGES.filter((how) => how !== "shorter" || shorterLength(s.lines.length) !== null).map((how) => {
                        const busy = changing?.take === s && changing.how === how;
                        return (
                          <Chip
                            key={how}
                            aria-pressed={undefined}
                            aria-expanded={how === "name" ? naming === s : undefined}
                            disabled={changing !== null}
                            className="min-h-11 disabled:opacity-60"
                            onClick={() => {
                              if (how !== "name") return void change(s, how);
                              setName("");
                              setNaming(naming === s ? null : s);
                            }}
                          >
                            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t(`change_${how}`)}
                          </Chip>
                        );
                      })}
                    </div>
                    {naming === s && (
                      <form
                        className="mt-2 flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (name.trim()) void change(s, "name", name.trim());
                        }}
                      >
                        <input
                          autoFocus
                          className="min-w-0 flex-1 rounded-[14px] bg-fg/[0.06] px-4 py-2 text-[15px] text-fg placeholder:text-faint"
                          value={name}
                          maxLength={SHAYARI_LIMITS.nameMax}
                          placeholder={t("namePlaceholder")}
                          aria-label={t("nameLabel")}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <Button type="submit" variant="secondary" disabled={!name.trim()}>
                          {t("addName")}
                        </Button>
                      </form>
                    )}
                    <p role="status" className={changing?.take === s ? "mt-2 text-[13px] text-muted" : "sr-only"}>
                      {changing?.take === s ? t("changing") : ""}
                    </p>
                    {changeError?.take === s && <InlineError className="mt-2" error={changeError.error} />}
                  </div>
                  <div className="flex gap-2 pt-3">
                    <Button className="flex-1" onClick={() => editText(s)}>
                      {t("useThis")}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
            <ActionBar>
              <div className="flex justify-center gap-2">
                <Button variant="ghost" disabled={thin || spare.waiting} aria-busy={spare.waiting} onClick={spare.another}>
                  {spare.waiting && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("another")}
                </Button>
                <Button variant="ghost" onClick={writeOwn}>
                  {t("writeOwn")}
                </Button>
              </div>
            </ActionBar>
          </PromptLayout>
        ) : askError != null ? (
          <ErrorState
            error={askError}
            title={refused ? t("refusedTitle") : t("failedTitle")}
            onRetry={refused ? undefined : () => suggest()}
            action={
              <>
                {refused && <Button onClick={back}>{t("changeThought")}</Button>}
                <Button variant="secondary" onClick={writeOwn}>
                  {t("writeOwn")}
                </Button>
              </>
            }
          />
        ) : (
          <EmptyState
            icon={<Feather className="size-6" />}
            title={t("noneTitle")}
            body={t("noneBody")}
            action={
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void suggest()}>{t("tryAgain")}</Button>
                <Button variant="secondary" onClick={writeOwn}>
                  {t("writeOwn")}
                </Button>
              </div>
            }
          />
        )}
      </Page>
    );
  }

  // ---- idea
  const penInput = "w-full rounded-[14px] bg-card px-4 py-3 text-[15px] text-fg placeholder:text-faint";
  return (
    <Page>
      <CreateKindSwitch value="shayari" />
      <StepHeader
        titleRef={title}
        step={STEP_NO.idea}
        title={t("ideaTitle")}
        sub={t("ideaSub")}
        badge={
          <Link href="/app/create/shayari/history" className="inline-flex min-h-11 items-center text-[13px] font-semibold text-accent hover:underline">
            {t("history")}
          </Link>
        }
      />
      <div className="space-y-5">
        <div>
          <IdeaInput
            value={draft.thoughts}
            max={SHAYARI_LIMITS.thoughtsMax}
            rows={4}
            placeholder={t("ideaPlaceholder")}
            onChange={(thoughts) => setDraft((d) => withThoughts(d, thoughts))}
            onDictating={setDictating}
            script={draft.language === "urdu" ? "urdu" : undefined}
            tools={photos.button}
          >
            {photos.strip}
          </IdeaInput>
          {draft.thoughts.length > SHAYARI_LIMITS.thoughtsMax - 100 && (
            <p className="mt-1.5 text-right text-[13px] text-muted tabular-nums">
              {draft.thoughts.length}/{SHAYARI_LIMITS.thoughtsMax}
            </p>
          )}
          <ReadingNote reading={readingOf(draft)} busy={reader.reading} setFor={draft.chosen.length ? null : "shayari"} />
          {!draft.thoughts.trim() && (
            <div role="group" aria-label={t("examples")} className="scrollbar-none -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
              {EXAMPLES.map((key) => (
                <Chip key={key} aria-pressed={undefined} onClick={() => setDraft((d) => withThoughts(d, t(key)))} className="min-h-11 shrink-0 font-normal">
                  {t(key)}
                </Chip>
              ))}
            </div>
          )}
        </div>
        <Advanced chosen={[options.length(draft.lines).label, options.language(draft.language).label, options.theme(draft.theme), options.style(draft.style).label]}>
        <Field label={t("lines")}>
          <Segmented
            label={t("lines")}
            value={draft.lines}
            onChange={(lines) => patch({ lines, ghazal: lines >= 4 && draft.ghazal })}
            options={SHAYARI_LENGTHS.map((n) => ({ value: n, ...options.length(n) }))}
          />
          {draft.lines >= 4 && (
            <div className="mt-2">
              <Toggle checked={draft.ghazal} onChange={(ghazal) => patch({ ghazal })} label={t("ghazal")} />
            </div>
          )}
        </Field>
        <Field label={t("language")}>
          <Segmented
            label={t("language")}
            value={draft.language}
            onChange={(language) => patch({ language })}
            options={SHAYARI_LANGUAGES.map((l) => ({ value: l, ...options.language(l) }))}
          />
        </Field>
        <Field label={t("theme")}>
          <ChipRow label={t("theme")} values={SHAYARI_THEMES} value={draft.theme} text={options.theme} onChange={(theme) => patch({ theme })} />
        </Field>
        <Field label={t("style")}>
          <Segmented
            label={t("style")}
            value={draft.style}
            onChange={(style) => patch({ style })}
            options={SHAYARI_STYLES.map((s) => ({ value: s, ...options.style(s) }))}
          />
        </Field>
        <Field label={t("penName")} hint={t("penNameHint")}>
          <input className={penInput} value={draft.penName} maxLength={SHAYARI_LIMITS.penNameMax} placeholder={t("penNamePlaceholder")} aria-label={t("penName")} onChange={(e) => patch({ penName: e.target.value })} />
        </Field>
        </Advanced>
      </div>
      <ActionBar>
        {draft.thoughts.trim() && thin && <p className="text-center text-[13px] text-muted">{t("tellMore")}</p>}
        <Button size="lg" className="w-full" disabled={thin || dictating || understanding} onClick={() => void writeForMe()}>
          {understanding ? (
            <>
              <Loader2 className="size-5 animate-spin" /> {tp("understanding")}
            </>
          ) : (
            t("writeForMe")
          )}
        </Button>
        <Button variant="ghost" className="w-full" disabled={dictating} onClick={writeOwn}>
          {t("illWriteOwn")}
        </Button>
      </ActionBar>
    </Page>
  );
}

function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx("mx-auto animate-fade-up", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>;
}
