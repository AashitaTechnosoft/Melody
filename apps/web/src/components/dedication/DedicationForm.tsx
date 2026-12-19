"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import { DEDICATION_INPUT_LIMITS, DEDICATION_OCCASIONS, LANGUAGES, PHOTO_LIMITS, type DedicationOccasion, type Language, type Photo, type Tribute } from "@songmate/shared";
import { api, ApiError, errorMessage } from "@/lib/api";
import { newId } from "@/lib/ideas";
import { languageLabel } from "@/lib/songs";
import { useT, type T } from "@/lib/i18n";
import { Button, Card, Field, Notice, cx } from "@/components/ui";
import { InlineError } from "@/components/ApiState";
import { ActionBar, ChipRow, CreateKindSwitch } from "@/components/create/parts";
import { photoError, uploadPhoto } from "@/components/create/IdeaPhotos";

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
    if (key) return t(key, { count: PHOTO_LIMITS.videoMin });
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
  const [name, setName] = useState("");
  const [relation, setRelation] = useState("");
  const [occasion, setOccasion] = useState<DedicationOccasion>("birthday");
  const [details, setDetails] = useState("");
  const [from, setFrom] = useState("");
  const [language, setLanguage] = useState<Language>("hindi");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [takes, setTakes] = useState<Tribute[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [choosing, setChoosing] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef(new Set<string>());
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    const all = previews.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
      ctrl.current?.abort();
    };
  }, []);

  const person = { name: name.trim(), relation: relation.trim(), occasion, details: details.trim(), from: from.trim(), language };
  const photoIds = photos.map((p) => p.id);
  const ready = person.name !== "" && person.details.length >= DEDICATION_INPUT_LIMITS.detailsMin && photos.length >= PHOTO_LIMITS.videoMin && uploading.length === 0;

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

  const write = async () => {
    if (!ready || writing) return;
    ctrl.current?.abort();
    const mine = new AbortController();
    ctrl.current = mine;
    setWriting(true);
    setError(null);
    try {
      const r = await api.suggestTribute({ person, photoIds, count: 2 }, mine.signal);
      if (!mine.signal.aborted) setTakes(r.takes);
    } catch (err) {
      if (!mine.signal.aborted) setError(err);
    } finally {
      if (ctrl.current === mine) {
        ctrl.current = null;
        setWriting(false);
      }
    }
  };

  const choose = async (i: number) => {
    const tribute = takes?.[i];
    if (!tribute || choosing !== null) return;
    setChoosing(i);
    setError(null);
    try {
      const id = newId();
      await api.saveDedication(id, { person, photoIds, tribute, credit: { show: true, creator: "" } });
      router.push(`/app/for/${id}`);
    } catch (err) {
      setError(err);
      setChoosing(null);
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
        <Field label={t("name")}>
          <input dir="auto" value={name} maxLength={DEDICATION_INPUT_LIMITS.name} onChange={(e) => setName(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("relation")}>
          <input dir="auto" value={relation} maxLength={DEDICATION_INPUT_LIMITS.relation} placeholder={t("relationHint")} onChange={(e) => setRelation(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("occasion")}>
          <ChipRow label={t("occasion")} values={DEDICATION_OCCASIONS} value={occasion} text={(o) => t(`occasion_${o}`)} onChange={setOccasion} />
        </Field>
        <Field label={t("details")}>
          <textarea
            dir="auto"
            value={details}
            rows={5}
            maxLength={DEDICATION_INPUT_LIMITS.details}
            placeholder={t("detailsHint")}
            onChange={(e) => setDetails(e.target.value)}
            className={cx(INPUT, "resize-y")}
          />
        </Field>
        <Field label={t("from")}>
          <input dir="auto" value={from} maxLength={DEDICATION_INPUT_LIMITS.from} onChange={(e) => setFrom(e.target.value)} className={INPUT} />
        </Field>
        <Field label={t("language")}>
          <ChipRow label={t("language")} values={LANGUAGES} value={language} text={languageLabel} onChange={setLanguage} />
        </Field>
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
          {photos.length < PHOTO_LIMITS.videoMin && <p className="mt-2 text-[13px] text-muted">{t("photosNeed", { count: PHOTO_LIMITS.videoMin, max: MAX_PHOTOS })}</p>}
        </Field>
      </div>

      {error != null && <InlineError error={error} className="mt-6" />}

      {takes ? (
        <section className="mt-8 space-y-4" aria-label={t("pickTake")}>
          <p className="text-muted">{t("pickTake")}</p>
          {takes.map((take, i) => (
            <Card key={i} className="space-y-4 p-5">
              <h2 className="text-[15px] font-semibold">{t("take", { n: i + 1 })}</h2>
              <TributeEditor tribute={take} onChange={(next) => setTakes((now) => now && now.map((x, j) => (j === i ? next : x)))} />
              <Button className="w-full" size="lg" disabled={!tributeUsable(take) || choosing !== null} aria-busy={choosing === i} onClick={() => void choose(i)}>
                {choosing === i && <Loader2 className="size-5 animate-spin" aria-hidden />} {t("useThis")}
              </Button>
            </Card>
          ))}
        </section>
      ) : null}

      <ActionBar>
        {writing && <Notice>{t("writing")}</Notice>}
        <Button size="lg" variant={takes ? "secondary" : "primary"} className="w-full" disabled={!ready || writing} onClick={() => void write()}>
          {writing ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Sparkles className="size-5" aria-hidden />} {t("write")}
        </Button>
      </ActionBar>
    </div>
  );
}
