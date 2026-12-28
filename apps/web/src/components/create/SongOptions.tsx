"use client";

import type { ReactNode } from "react";
import { LANGUAGES, MOODS } from "@songmate/shared";
import { GENRE_LABEL, languageLabel, moodLabel } from "@/lib/songs";
import { useT } from "@/lib/i18n";
import { Field, Segmented } from "@/components/ui";
import { Advanced } from "./Advanced";
import { MoreOptions } from "./MoreOptions";
import { ChipRow } from "./parts";
import { StyleChooser } from "./StyleChooser";
import type { CreateForm } from "./useCreateForm";

/**
 * A song's "More options", on the Create page and on home: solo or duet, language, mood, style, rhythm and
 * instruments, with what is chosen said on the closed line.
 */
export function SongOptions({
  form,
  onChange,
  idPrefix,
  children,
}: {
  form: CreateForm;
  onChange: (p: Partial<CreateForm>) => void;
  /** For the ids inside: the Create page and home can both be in the document, one of them kept hidden. */
  idPrefix?: string;
  /** Shown last, inside. */
  children?: ReactNode;
}) {
  const t = useT("createParts");
  return (
    <Advanced chosen={[languageLabel(form.language), moodLabel(form.mood), form.styleText.trim() || GENRE_LABEL[form.genre], form.isDuet ? t("duet") : t("solo")]}>
      <Field label={t("songType")}>
        <Segmented
          label={t("songType")}
          value={form.isDuet}
          onChange={(isDuet) => onChange({ isDuet })}
          options={[
            { value: false, label: t("solo") },
            { value: true, label: t("duet") },
          ]}
        />
      </Field>
      <Field label={t("language")}>
        <ChipRow label={t("language")} values={LANGUAGES} value={form.language} text={languageLabel} onChange={(language) => onChange({ language, languagePicked: true })} />
      </Field>
      <Field label={t("mood")}>
        <ChipRow label={t("mood")} values={MOODS} value={form.mood} text={moodLabel} onChange={(mood) => onChange({ mood })} />
      </Field>
      <StyleChooser form={form} onChange={onChange} idPrefix={idPrefix} />
      <MoreOptions form={form} onChange={onChange} />
      {children}
    </Advanced>
  );
}
