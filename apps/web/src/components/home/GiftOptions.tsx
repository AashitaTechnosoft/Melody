"use client";

import { DEDICATION_INPUT_LIMITS, LANGUAGES } from "@songmate/shared";
import { Advanced } from "@/components/create/Advanced";
import { ChipRow } from "@/components/create/parts";
import { INPUT } from "@/components/dedication/DedicationForm";
import { Field, Segmented, Toggle } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { languageLabel } from "@/lib/songs";
import type { HomeGift } from "./useHomeGift";

/** For someone's "More options" on home: an occasion of their own, who they are to you, from whom, the language, the voice and the credit. */
export function GiftOptions({ gift }: { gift: HomeGift }) {
  const t = useT("dedication");
  const { choices, change, relation, from, language, occasion, own } = gift;
  const voice = t(choices.voice === "male" ? "voiceMale" : "voiceFemale");
  return (
    <Advanced chosen={[own || (occasion ? t(`occasion_${occasion}`) : ""), relation.trim(), languageLabel(language), from.trim(), `${t("voice")}: ${voice}`]}>
      <Field label={t("occasion")} hint={t("occasionOwn")}>
        <input dir="auto" value={choices.ownOccasion} maxLength={DEDICATION_INPUT_LIMITS.occasionName} aria-label={t("occasionOwn")} placeholder={t("occasionOwnHint")} onChange={(e) => change({ ownOccasion: e.target.value })} className={INPUT} />
      </Field>
      <Field label={t("relationOptional")}>
        <input dir="auto" value={relation} maxLength={DEDICATION_INPUT_LIMITS.relation} aria-label={t("relationOptional")} placeholder={t("relationHint")} onChange={(e) => change({ relation: e.target.value })} className={INPUT} />
      </Field>
      <Field label={t("from")}>
        <input dir="auto" value={from} maxLength={DEDICATION_INPUT_LIMITS.from} aria-label={t("from")} onChange={(e) => change({ from: e.target.value })} className={INPUT} />
      </Field>
      <Field label={t("language")}>
        <ChipRow label={t("language")} values={LANGUAGES} value={language} text={languageLabel} onChange={(language) => change({ language })} />
      </Field>
      <Field label={t("voice")}>
        <Segmented
          label={t("voice")}
          value={choices.voice}
          onChange={(voice) => change({ voice })}
          options={[
            { value: "male", label: t("voiceMale") },
            { value: "female", label: t("voiceFemale") },
          ]}
        />
      </Field>
      <Toggle checked={choices.credit.show} onChange={(show) => change({ credit: { ...choices.credit, show } })} label={t("credit")} />
      {choices.credit.show && (
        <Field label={t("creator")}>
          <input dir="auto" value={choices.credit.creator} maxLength={DEDICATION_INPUT_LIMITS.creator} aria-label={t("creator")} onChange={(e) => change({ credit: { ...choices.credit, creator: e.target.value } })} className={INPUT} />
        </Field>
      )}
    </Advanced>
  );
}
