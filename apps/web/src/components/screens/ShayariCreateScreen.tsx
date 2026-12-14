"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Feather, Plus } from "lucide-react";
import {
  isRtl,
  SHAYARI_LANGUAGE_LABEL,
  SHAYARI_LANGUAGES,
  SHAYARI_LENGTH_LABEL,
  SHAYARI_LENGTHS,
  SHAYARI_LIMITS,
  SHAYARI_STYLE_LABEL,
  SHAYARI_STYLES,
  SHAYARI_THEME_LABEL,
  SHAYARI_THEMES,
  type SaveShayariInput,
  type ShayariLanguage,
  type ShayariLength,
  type ShayariStyle,
  type ShayariText,
  type ShayariTheme,
  type Photo,
} from "@songmate/shared";
import { api, isApiError } from "@/lib/api";
import { newId } from "@/lib/ideas";
import { shayariHandoff } from "@/lib/shayariHandoff";
import { fontFor, SHAYARI_FONTS } from "@/lib/shayariFonts";
import { useHydrated } from "@/lib/store";
import { ErrorState, InlineError } from "@/components/ApiState";
import { EqBars } from "@/components/brand";
import { IdeaInput } from "@/components/create/IdeaInput";
import { useIdeaPhotos } from "@/components/create/IdeaPhotos";
import { parsePhotos } from "@/components/create/useCreateForm";
import { ActionBar, ChipRow, CreateKindSwitch, StepHeader } from "@/components/create/parts";
import { Couplets, PromptLayout, PromptPanel } from "@/components/history/PromptView";
import { ShayariStudio } from "@/components/shayari/ShayariStudio";
import { Button, Card, Chip, EmptyState, Field, LinkButton, PageSkeleton, Segmented, Toggle, cx } from "@/components/ui";

const TAKES = 2;
const STORE = "songmate:shayari:draft";

const EXAMPLES = [
  "Waiting all night for one message from her",
  "My mother's hands still smell of home",
  "College friends, the canteen and cutting chai",
  "Starting again after a hard year",
];

type Step = "idea" | "pick" | "edit" | "studio";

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
  ghazal: boolean;
  penName: string;
  suggestions: ShayariText[] | null;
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
  /** The hand-off from Create this draft started from, or the last one seen (shayariHandoff). */
  from?: string;
}

const fresh = (keep?: Partial<Draft>): Draft => ({
  v: 1,
  step: "idea",
  id: keep?.id ?? newId(),
  thoughts: "",
  lines: 2,
  theme: "auto",
  style: "simple",
  language: "hindi",
  ghazal: false,
  penName: "",
  suggestions: null,
  askedFor: null,
  text: null,
  design: {},
  songId: null,
  photos: [],
  backgroundPhotoId: null,
  ...keep,
});

function readDraft(): Draft {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Draft | null;
    if (raw?.v === 1 && typeof raw.id === "string") return { ...fresh(), ...raw, photos: parsePhotos(raw.photos), step: raw.step === "pick" && !raw.suggestions?.length ? "idea" : raw.step };
  } catch {
    // A broken draft is no draft.
  }
  return fresh();
}

const askKey = (d: Draft) =>
  JSON.stringify([d.thoughts.trim(), d.lines, d.theme, d.style, d.language, d.ghazal && d.lines >= 4, d.penName.trim(), ...(d.photos.length ? [d.photos.map((p) => p.id)] : [])]);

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
        <p className="text-fg">Writing {TAKES} shayaris for you…</p>
        <p className="mt-1.5 text-[13px]">This takes about 20 seconds. Please stay on this page.</p>
      </div>
      <p className="text-[13px] tabular-nums" aria-hidden>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>
    </div>
  );
}

/** Thought, filters, three takes to pick from, then the card studio. */
export function ShayariCreateScreen() {
  const hydrated = useHydrated();
  const [draft, setDraft] = useState<Draft>(() => (typeof window === "undefined" ? fresh({ id: "" }) : readDraft()));
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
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
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<unknown>(null);
  const ask = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  /** What the studio starts from, fixed when it opens. */
  const [studioStart, setStudioStart] = useState<SaveShayariInput | null>(() => (draft.step === "studio" && draft.text ? studioInput(draft, draft.text) : null));

  useEffect(() => () => ask.current?.abort(), []);

  // Lyrics handed over from Create start a new shayari, once each (also when this page was kept, hidden, since an earlier visit).
  const handed = shayariHandoff();
  if (handed && draft.from !== handed.id) {
    setDraft(fresh({ thoughts: handed.thoughts, language: handed.language, style: draft.style, penName: draft.penName, from: handed.id }));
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

  const thin = draft.thoughts.trim().length < SHAYARI_LIMITS.thoughtsMin;

  async function suggest() {
    ask.current?.abort();
    const ctrl = new AbortController();
    ask.current = ctrl;
    const key = askKey(draft);
    setAsking(true);
    setAskError(null);
    patch({ step: "pick" });
    try {
      const list = await api.suggestShayari(
        {
          thoughts: draft.thoughts.trim(),
          lines: draft.lines,
          theme: draft.theme,
          style: draft.style,
          language: draft.language,
          ghazal: draft.ghazal && draft.lines >= 4,
          penName: draft.penName.trim(),
          count: TAKES,
          ...(draft.photos.length ? { photoIds: draft.photos.map((p) => p.id) } : {}),
        },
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

  const writeForMe = () => (draft.suggestions?.length && draft.askedFor === askKey(draft) ? patch({ step: "pick" }) : void suggest());

  const editText = (text: ShayariText) => {
    ask.current?.abort();
    setAsking(false);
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
    ask.current?.abort();
    setAsking(false);
    setAskError(null);
    setDraft((d) => ({ ...d, step: d.step === "studio" ? "edit" : d.step === "edit" && d.suggestions?.length ? "pick" : "idea" }));
  }

  const startNew = () => {
    setSaved(false);
    setStudioStart(null);
    setDraft((d) => fresh({ language: d.language, style: d.style, penName: d.penName, from: d.from }));
  };

  // ---- studio
  if (draft.step === "studio" && draft.text && studioStart) {
    return (
      <Page wide>
        <StepHeader titleRef={title} step={3} title="Make it beautiful" sub="Choose a background, a font and a song. Then save it or send it." onBack={back} />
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
                  Open in My shayari
                </LinkButton>
                <Button variant="ghost" size="sm" onClick={startNew}>
                  <Plus className="size-4" aria-hidden /> Write another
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
        <StepHeader titleRef={title} step={2} title="Your shayari" sub="Change any word. Every two lines make a sher." onBack={back} />
        <div className="space-y-2" dir={rtl ? "rtl" : undefined} style={{ fontFamily: font }}>
          <input className={input} value={text.title} maxLength={SHAYARI_LIMITS.titleMax} placeholder="Title (optional)" aria-label="Title" onChange={(e) => patch({ text: { ...text, title: e.target.value } })} />
          {text.lines.map((l, i) => (
            <input
              key={i}
              className={cx(input, i % 2 === 1 && "mb-4")}
              value={l}
              maxLength={SHAYARI_LIMITS.lineMax}
              placeholder={i % 2 === 0 ? "First line" : "Second line"}
              aria-label={`Line ${i + 1}`}
              onChange={(e) => setLine(i, e.target.value)}
            />
          ))}
        </div>
        {text.lines.length < SHAYARI_LIMITS.linesMax && (
          <Button variant="ghost" className="mt-1" onClick={() => patch({ text: { ...text, lines: [...text.lines, "", ""].slice(0, SHAYARI_LIMITS.linesMax) } })}>
            <Plus className="size-4" aria-hidden /> Add a sher
          </Button>
        )}
        {text.glossary.length > 0 && (
          <Card className="mt-6 p-4">
            <h3 className="mb-2 text-[15px] font-semibold">Words & meanings</h3>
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
          {filled < 2 && <p className="text-center text-[13px] text-muted">Write at least two lines.</p>}
          <Button size="lg" className="w-full" disabled={filled < 2} onClick={openStudio}>
            Make it beautiful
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
        <StepHeader titleRef={title} step={2} title="Pick your shayari" sub={!asking && list.length > 1 ? `${list.length} takes on your thought.` : undefined} onBack={back} />
        {asking ? (
          <Writing />
        ) : list.length > 0 ? (
          <PromptLayout prompt={<PromptPanel kind="shayari" prompt={promptOf(draft.askedFor ?? askKey(draft))} onEdit={back} />}>
            {askError != null && <InlineError className="mb-4" error={askError} onRetry={refused ? undefined : suggest} />}
            <div className="grid gap-4 md:grid-cols-2">
              {list.map((s, i) => (
                <Card key={i} className="flex flex-col p-5">
                  <p className="mb-1 text-[13px] text-muted">Take {i + 1}</p>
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
                  <div className="mt-auto flex gap-2 pt-5">
                    <Button className="flex-1" onClick={() => editText(s)}>
                      Use this
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
            <ActionBar>
              <div className="flex justify-center gap-2">
                <Button variant="ghost" onClick={() => void suggest()}>
                  New takes
                </Button>
                <Button variant="ghost" onClick={writeOwn}>
                  Write my own
                </Button>
              </div>
            </ActionBar>
          </PromptLayout>
        ) : askError != null ? (
          <ErrorState
            error={askError}
            title={refused ? "Let's try a different thought" : "Couldn't write shayari"}
            onRetry={refused ? undefined : suggest}
            action={
              <>
                {refused && <Button onClick={back}>Change my thought</Button>}
                <Button variant="secondary" onClick={writeOwn}>
                  Write my own
                </Button>
              </>
            }
          />
        ) : (
          <EmptyState
            icon={<Feather className="size-6" />}
            title="No shayari this time"
            body="Try again, or write your own."
            action={
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void suggest()}>Try again</Button>
                <Button variant="secondary" onClick={writeOwn}>
                  Write my own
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
        title="What's on your heart?"
        sub="A feeling, a person, a moment. We'll turn it into shayari."
        badge={
          <Link href="/app/create/shayari/history" className="inline-flex min-h-11 items-center text-[13px] font-semibold text-accent hover:underline">
            History
          </Link>
        }
      />
      <div className="space-y-7">
        <div>
          <IdeaInput
            value={draft.thoughts}
            max={SHAYARI_LIMITS.thoughtsMax}
            placeholder="e.g. Every evening I still wait for her message…"
            onChange={(thoughts) => patch({ thoughts })}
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
          {!draft.thoughts.trim() && (
            <div role="group" aria-label="Examples" className="scrollbar-none -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
              {EXAMPLES.map((t) => (
                <Chip key={t} aria-pressed={undefined} onClick={() => patch({ thoughts: t })} className="min-h-11 shrink-0 font-normal">
                  {t}
                </Chip>
              ))}
            </div>
          )}
        </div>
        <Field label="Lines">
          <Segmented
            label="Lines"
            value={draft.lines}
            onChange={(lines) => patch({ lines, ghazal: lines >= 4 && draft.ghazal })}
            options={SHAYARI_LENGTHS.map((n) => ({ value: n, label: SHAYARI_LENGTH_LABEL[n].label, caption: SHAYARI_LENGTH_LABEL[n].caption }))}
          />
          {draft.lines >= 4 && (
            <div className="mt-2">
              <Toggle checked={draft.ghazal} onChange={(ghazal) => patch({ ghazal })} label="Ghazal style: every sher ends on the same rhyme and refrain" />
            </div>
          )}
        </Field>
        <Field label="Language">
          <Segmented
            label="Language"
            value={draft.language}
            onChange={(language) => patch({ language })}
            options={SHAYARI_LANGUAGES.map((l) => ({ value: l, label: SHAYARI_LANGUAGE_LABEL[l].label, caption: SHAYARI_LANGUAGE_LABEL[l].caption }))}
          />
        </Field>
        <Field label="Theme">
          <ChipRow label="Theme" values={SHAYARI_THEMES} value={draft.theme} text={(t) => SHAYARI_THEME_LABEL[t]} onChange={(theme) => patch({ theme })} />
        </Field>
        <Field label="Style">
          <Segmented
            label="Style"
            value={draft.style}
            onChange={(style) => patch({ style })}
            options={SHAYARI_STYLES.map((s) => ({ value: s, label: SHAYARI_STYLE_LABEL[s].label, caption: SHAYARI_STYLE_LABEL[s].caption }))}
          />
        </Field>
        <Field label="Pen name" hint="Optional · woven into the last sher">
          <input className={penInput} value={draft.penName} maxLength={SHAYARI_LIMITS.penNameMax} placeholder="e.g. Raahi" aria-label="Pen name" onChange={(e) => patch({ penName: e.target.value })} />
        </Field>
      </div>
      <ActionBar>
        {draft.thoughts.trim() && thin && <p className="text-center text-[13px] text-muted">Tell us a little more (3+ characters).</p>}
        <Button size="lg" className="w-full" disabled={thin || dictating} onClick={writeForMe}>
          Write shayari for me
        </Button>
        <Button variant="ghost" className="w-full" disabled={dictating} onClick={writeOwn}>
          I&apos;ll write my own
        </Button>
      </ActionBar>
    </Page>
  );
}

function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx("mx-auto animate-fade-up", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>;
}
