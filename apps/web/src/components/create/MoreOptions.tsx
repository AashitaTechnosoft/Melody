"use client";

import { ChevronDown } from "lucide-react";
import { INSTRUMENTS, RHYTHMS, type Instrument } from "@songmate/shared";
import { LIMITS } from "@/lib/lyrics";
import { INSTRUMENT_LABEL, RHYTHM_LABEL } from "@/lib/songs";
import { Chip, Field, Segmented } from "@/components/ui";
import { ChipRow } from "./parts";
import { isGhazal, type CreateForm } from "./useCreateForm";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

const TEMPOS = [
  { value: "slow", word: "tempoSlow" },
  { value: "medium", word: "tempoMedium" },
  { value: "fast", word: "tempoFast" },
] as const;

/** What was changed from the defaults ("Dadra · Fast · 2 instruments"), or what is inside. */
function summary(form: CreateForm): string {
  const set = [
    form.rhythm !== "auto" && RHYTHM_LABEL[form.rhythm].label,
    form.light && tr("createStyle", "lightSoft"),
    form.tempo !== "medium" && tr("createStyle", TEMPOS.find((t) => t.value === form.tempo)?.word ?? "tempoMedium"),
    form.instruments.length > 0 && (form.instruments.length === 1 ? tr("createStyle", "instrumentOne") : tr("createStyle", "instrumentMany", { count: form.instruments.length })),
  ].filter(Boolean);
  return set.length ? set.join(" · ") : tr("createStyle", "moreSummary");
}

/** Rhythm, feel, tempo and instruments, closed until asked for: the style alone makes a good song. */
export function MoreOptions({ form, onChange }: { form: CreateForm; onChange: (p: Partial<CreateForm>) => void }) {
  const t = useT("createStyle");
  const picked = form.instruments;
  const full = picked.length >= LIMITS.instrumentsMax;
  const toggle = (i: Instrument) => onChange({ instruments: picked.includes(i) ? picked.filter((x) => x !== i) : full ? picked : [...picked, i] });

  return (
    // Its own group name: it sits inside Advanced, which is a group too and is open whenever this is seen.
    <details className="group/more border-t border-line pt-2">
      <summary className="-mx-2 flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-2 hover:bg-fg/[0.04] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">{t("moreOptions")}</span>
          <span className="line-clamp-2 text-[13px] break-words text-muted">{summary(form)}</span>
        </span>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform duration-200 group-open/more:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-8 pt-5 pb-1">
        <Field label={t("rhythm")} hint={form.rhythm !== "auto" ? RHYTHM_LABEL[form.rhythm].beat : isGhazal(form.genre) ? t("autoGhazal") : t("autoStyle")}>
          <ChipRow label={t("rhythm")} values={RHYTHMS} value={form.rhythm} text={(r) => RHYTHM_LABEL[r].label} onChange={(rhythm) => onChange({ rhythm })} />
        </Field>
        <div className="grid gap-7 sm:grid-cols-2">
          <Field label={t("feel")}>
            <Segmented
              label={t("feel")}
              value={form.light}
              onChange={(light) => onChange({ light })}
              options={[
                { value: false, label: t("fullBand") },
                { value: true, label: t("lightSoft") },
              ]}
            />
          </Field>
          <Field label={t("tempo")}>
            <Segmented label={t("tempo")} value={form.tempo} onChange={(tempo) => onChange({ tempo })} options={TEMPOS.map(({ value, word }) => ({ value, label: t(word) }))} />
          </Field>
        </div>
        <Field label={t("instruments")} hint={full ? t("upTo", { count: LIMITS.instrumentsMax }) : picked.length ? t("pickedCount", { count: picked.length }) : t("optional")}>
          <div role="group" aria-label={t("instruments")} className="flex flex-wrap gap-2">
            {INSTRUMENTS.map((i) => {
              const on = picked.includes(i);
              return (
                <Chip key={i} active={on} disabled={full && !on} onClick={() => toggle(i)} className="min-h-11 disabled:opacity-40">
                  {INSTRUMENT_LABEL[i]}
                </Chip>
              );
            })}
          </div>
        </Field>
      </div>
    </details>
  );
}
