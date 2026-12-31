"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, Plus, Sparkles, X } from "lucide-react";
import { DEDICATION_INPUT_LIMITS, DEDICATION_OCCASIONS, LANGUAGES, PHOTO_LIMITS, readPersonWords, type DedicationOccasion, type Language, type Photo, type Tribute } from "@songmate/shared";
import { api, ApiError, errorMessage } from "@/lib/api";
import { makeOnOpen, takenByDedication, useDedicationStart, type DedicationStart } from "@/lib/dedicationHandoff";
import { newId } from "@/lib/ideas";
import { languageLabel } from "@/lib/songs";
import { useT, type T } from "@/lib/i18n";
import { Button, Field, Notice, cx } from "@/components/ui";
import { InlineError } from "@/components/ApiState";
import { Advanced } from "@/components/create/Advanced";
import { ActionBar, ChipRow, CreateKindSwitch } from "@/components/create/parts";
import { photoError, uploadPhoto } from "@/components/create/IdeaPhotos";
import { usePersonReading } from "./usePersonReading";

/** The most photos a video takes (the form allows no more than that). */
const MAX_PHOTOS = Math.min(PHOTO_LIMITS.videoMax, DEDICATION_INPUT_LIMITS.photos);

/** The words for the API's error codes of this section (the codes the routes answer with). */
const ERROR_KEYS = {
  song_not_ready: "errSongNotReady",
  recitation_missing: "errRecitationMissing",
  photos_missing: "errPhotosMissing",
  tribute_missing: "errTributeMissing",
  tribute_changed: "errTributeChanged",
  recite_failed: "errReciteFailed",
  recite_unavailable: "errReciteUnavailable",
  sign_in_required: "signInNeeded",
} as const;

/** What to tell the person about an error: our words for this section's codes, else the client's. */
export function dedicationError(err: unknown, t: T<"dedication">): string {
  if (err instanceof ApiError) {
    const key = ERROR_KEYS[err.code as keyof typeof ERROR_KEYS];
    if (key) return t(key);
  }
  return errorMessage(err);
}

export const INPUT =
  "w-full rounded-[14px] bg-fg/[0.06] px-4 py-3 text-[15px] text-fg outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-accent";

/** A shayari is usable when none of its lines is empty (the server refuses empty ones). */
export const tributeUsable = (t: Tribute) => !!t.headline.trim() && [...t.opening, ...t.closing].every((l) => l.trim());

/** The shayari's headline and lines, each editable in place. The person's words: never put through `t()`. */
export function TributeEditor({ tribute, onChange }: { tribute: Tribute; onChange: (t: Tribute) => void }) {
  const t = useT("dedication");
  const lines = (which: "opening" | "closing") => (
    <div className="space-y-2">
      {tribute[which].map((line, i) => (
        <input
          key={i}
          dir="auto"
          value={line}
          maxLength={DEDICATION_INPUT_LIMITS.tributeLine}
          aria-label={`${t(which)} ${i + 1}`}
          onChange={(e) => onChange({ ...tribute, [which]: tribute[which].map((l, j) => (j === i ? e.target.value : l)) })}
          className={INPUT}
        />
      ))}
    </div>
  );
  return (
    <div className="space-y-5">
      <Field label={t("headline")}>
        <input dir="auto" value={tribute.headline} maxLength={DEDICATION_INPUT_LIMITS.tributeLine} onChange={(e) => onChange({ ...tribute, headline: e.target.value })} className={INPUT} />
      </Field>
      <Field label={t("opening")}>{lines("opening")}</Field>
      <Field label={t("closing")}>{lines("closing")}</Field>
    </div>
  );
}

interface Uploading {
  key: string;
  preview: string;
}

let nextKey = 0;

export function DedicationForm() {
  const t = useT("dedication");
  const router = useRouter();
  const [details, setDetails] = useState("");
  // Null: the person typed or picked nothing there, so it is read from what they wrote about them.
  const [pickedName, setName] = useState<string | null>(null);
  const [pickedRelation, setRelation] = useState<string | null>(null);
  const [pickedOccasion, setOccasion] = useState<DedicationOccasion | null>(null);
  const [pickedFrom, setFrom] = useState<string | null>(null);
  const [pickedLanguage, setLanguage] = useState<Language | null>(null);
  const { reading, busy } = usePersonReading(details);
  const name = pickedName ?? reading.name;
  const relation = pickedRelation ?? reading.relation;
  // Added by the person ("Diwali"); null while one of the examples is picked.
  const [ownOccasion, setOwnOccasion] = useState<string | null>(null);
  const occasion = ownOccasion !== null ? "justBecause" : (pickedOccasion ?? reading.occasion);
  const occasionName = ownOccasion?.trim() ?? "";
  const from = pickedFrom ?? reading.from;
  const language = pickedLanguage ?? reading.language ?? "hindi";
  // "Create" was pressed: what is still missing is said.
  const [tried, setTried] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef(new Set<string>());
  const ctrl = useRef<AbortController | null>(null);

  // What was typed on the home page fills the form (also when this page was kept, hidden, since an earlier visit).
  const handed = useDedicationStart();
  const [applied, setApplied] = useState<DedicationStart | null>(null);
  if (handed && handed !== applied) {
    setApplied(handed);
    setOccasion(handed.occasion);
    setOwnOccasion(null);
    // Who the new words are about: the name typed there, else the one they give.
    const theirs = handed.name || readPersonWords(handed.details).name;
    // Somebody else: the last person's name, relation, photos and shayari don't belong to them.
    if (theirs && name.trim() && name.trim() !== theirs) {
      setName(null);
      setRelation(null);
      setPhotos([]);
    }
    if (handed.name) setName(handed.name);
    if (handed.details) setDetails(handed.details);
    setError(null);
  }
  useEffect(() => {
    if (applied) takenByDedication(applied);
  }, [applied]);

  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
      ctrl.current?.abort();
    };
  }, []);

  const person = {
    name: name.trim(),
    relation: relation.trim(),
    occasion: occasion ?? "justBecause",
    ...(occasionName ? { occasionName } : {}),
    details: details.trim(),
    from: from.trim(),
    language,
  };
  const photoIds = photos.map((p) => p.id);
  const hasOccasion = ownOccasion !== null ? occasionName !== "" : !!occasion;
  const hasPhotos = photos.length >= PHOTO_LIMITS.videoMin;
  const ask = tried && !name.trim();
  const filled = [pickedName === null && reading.name, pickedRelation === null && reading.relation, pickedOccasion === null && ownOccasion === null && reading.occasion, pickedFrom === null && reading.from].some(Boolean);

  const add = async (files: File[]) => {
    setPhotoNote(null);
    const take = files.slice(0, Math.max(0, MAX_PHOTOS - photos.length - uploading.length));
    await Promise.all(
      take.map(async (file) => {
        const key = `up-${nextKey++}`;
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        setUploading((u) => [...u, { key, preview }]);
        try {
          const photo = await uploadPhoto(file);
          setPhotos((now) => (now.length >= MAX_PHOTOS ? now : [...now, photo]));
        } catch (err) {
          setPhotoNote(photoError(err));
        } finally {
          setUploading((u) => u.filter((x) => x.key !== key));
          URL.revokeObjectURL(preview);
          previews.current.delete(preview);
        }
      }),
    );
  };

  const remove = (id: string) => {
    setPhotos((now) => now.filter((p) => p.id !== id));
    // Best effort: a photo nobody uses any more.
    void api.deletePhoto(id).catch(() => {});
  };

  /** One press: the shayari is written and saved, and its screen opens making the song and video. */
  const create = async () => {
    if (writing || uploading.length) return;
    if (!person.name || !hasOccasion || !hasPhotos) {
      setTried(true);
      if (!person.name) {
        nameInput.current?.focus({ preventScroll: true });
        nameInput.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return;
    }
    ctrl.current?.abort();
    const mine = new AbortController();
    ctrl.current = mine;
    setWriting(true);
    setError(null);
    try {
      const [tribute] = (await api.suggestTribute({ person, photoIds, count: 1 }, mine.signal)).takes;
      if (mine.signal.aborted || !tribute) return setWriting(false);
      const id = newId();
      await api.saveDedication(id, { person, photoIds, tribute, credit: { show: true, creator: "" } });
      makeOnOpen(id);
      router.push(`/app/for/${id}`);
    } catch (err) {
      if (!mine.signal.aborted) setError(err);
      setWriting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl animate-fade-up">
      <CreateKindSwitch value="forSomeone" />
      <header className="mb-7">
        <h1 className="text-[2.25rem] leading-[1.08] font-bold tracking-[-0.04em] sm:text-5xl">{t("title")}</h1>
        <p className="mt-2 text-muted">{t("intro")}</p>
      </header>

      <div className="space-y-6">
        <Field label={t("photos")} hint={t("photoCount", { count: photos.length, max: MAX_PHOTOS })}>
          <ul className="flex flex-wrap gap-2.5">
            {photos.map((p, i) => (
              <li key={p.id} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- a stored photo, shown as it is */}
                <img src={p.url} alt="" className="size-20 rounded-xl object-cover sm:size-[84px]" />
                <button
                  type="button"
                  onClick={() => remove(p.id)}
                  aria-label={t("removePhoto", { n: i + 1 })}
                  className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-fg text-bg shadow-card ring-2 ring-bg hover:bg-fg/85"
                >
                  <X className="size-3.5" strokeWidth={2.5} />
                </button>
              </li>
            ))}
            {uploading.map((u) => (
              <li key={u.key} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local preview */}
                <img src={u.preview} alt="" className="size-20 rounded-xl object-cover opacity-45 sm:size-[84px]" />
                <span className="absolute inset-0 grid place-items-center">
                  <Loader2 className="size-5 animate-spin text-fg" aria-hidden />
                </span>
              </li>
            ))}
            {photos.length + uploading.length < MAX_PHOTOS && (
              <li>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = "";
                    void add(files);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  aria-label={t("addPhotos")}
                  title={t("addPhotos")}
                  className="grid size-20 place-items-center rounded-xl bg-card text-muted transition-colors duration-150 hover:bg-card-hover hover:text-fg sm:size-[84px]"
                >
                  <ImagePlus className="size-6" aria-hidden />
                </button>
              </li>
            )}
          </ul>
          {photoNote && (
            <p role="alert" className="mt-2 text-[13px] text-warning">
              {photoNote}
            </p>
          )}
          {!hasPhotos && <p className={cx("mt-2 text-[13px]", tried ? "font-medium text-accent" : "text-muted")}>{t("photosNeed", { max: MAX_PHOTOS })}</p>}
        </Field>
        <Field label={t("name")}>
          <input
            ref={nameInput}
            dir="auto"
            value={name}
            maxLength={DEDICATION_INPUT_LIMITS.name}
            aria-label={t("name")}
            aria-invalid={ask || undefined}
            aria-describedby={ask ? "ask-name" : undefined}
            onChange={(e) => setName(e.target.value)}
            className={cx(INPUT, ask && "ring-2 ring-accent")}
          />
          {ask && (
            <p id="ask-name" role="status" className="mt-2 text-[13px] font-medium text-accent">
              {t("needName")}
            </p>
          )}
        </Field>
        <Field label={t("occasion")}>
          <div role="group" aria-label={t("occasion")} className="flex flex-wrap gap-1.5">
            {[...DEDICATION_OCCASIONS, null].map((o) => {
              const on = o === null ? ownOccasion !== null : ownOccasion === null && occasion === o;
              return (
                <button
                  key={o ?? "own"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (o === null) setOwnOccasion((now) => now ?? "");
                    else {
                      setOwnOccasion(null);
                      setOccasion(o);
                    }
                  }}
                  className={cx("inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors duration-150", on ? "bg-fg text-bg" : "bg-fg/[0.06] text-fg hover:bg-fg/[0.1]")}
                >
                  {o === null && <Plus className="size-4" aria-hidden />}
                  {o === null ? t("occasionOwn") : t(`occasion_${o}`)}
                </button>
              );
            })}
          </div>
          {ownOccasion !== null && (
            <input
              autoFocus
              dir="auto"
              value={ownOccasion}
              maxLength={DEDICATION_INPUT_LIMITS.occasionName}
              aria-label={t("occasionOwn")}
              placeholder={t("occasionOwnHint")}
              onChange={(e) => setOwnOccasion(e.target.value)}
              className={cx(INPUT, "mt-2.5")}
            />
          )}
          {tried && !hasOccasion && (
            <p role="status" className="mt-2 text-[13px] font-medium text-accent">
              {t("needOccasion")}
            </p>
          )}
        </Field>
        <Field label={t("relationOptional")}>
          <input dir="auto" value={relation} maxLength={DEDICATION_INPUT_LIMITS.relation} placeholder={t("relationHint")} onChange={(e) => setRelation(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("detailsOptional")}>
          <textarea
            dir="auto"
            value={details}
            rows={3}
            maxLength={DEDICATION_INPUT_LIMITS.details}
            placeholder={t("detailsHint")}
            onChange={(e) => setDetails(e.target.value)}
            className={cx(INPUT, "resize-y")}
          />
          <p aria-live="polite" className={cx("flex items-start gap-1.5 text-[13px] text-muted", (busy || filled) && "mt-2")}>
            {busy ? (
              <>
                <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-hidden /> {t("readingWords")}
              </>
            ) : filled ? (
              <>
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden /> {t("filledFromWords")}
              </>
            ) : null}
          </p>
        </Field>
        <Advanced chosen={[languageLabel(language), from.trim()]}>
        <Field label={t("from")}>
          <input dir="auto" value={from} maxLength={DEDICATION_INPUT_LIMITS.from} onChange={(e) => setFrom(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("language")}>
          <ChipRow label={t("language")} values={LANGUAGES} value={language} text={languageLabel} onChange={setLanguage} />
        </Field>
        </Advanced>
      </div>

      {error != null && <InlineError error={error} className="mt-6" />}

      <ActionBar>
        {writing && <Notice>{t("writing")}</Notice>}
        <Button size="lg" className="w-full" disabled={writing || uploading.length > 0} aria-busy={writing} onClick={() => void create()}>
          {writing ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Sparkles className="size-5" aria-hidden />} {t("create")}
        </Button>
      </ActionBar>
    </div>
  );
}
