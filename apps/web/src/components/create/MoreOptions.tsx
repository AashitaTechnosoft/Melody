"use client";

import { ChevronDown } from "lucide-react";
import { INSTRUMENTS, RHYTHMS, type Instrument } from "@songmate/shared";
import { LIMITS } from "@/lib/lyrics";
import { INSTRUMENT_LABEL, RHYTHM_LABEL } from "@/lib/songs";
import { Chip, Field, Segmented } from "@/components/ui";
import { ChipRow } from "./parts";
import { isGhazal, type CreateForm } from "./useCreateForm";

const TEMPOS = [
  { value: "slow", label: "Slow" },
  { value: "medium", label: "Medium" },
  { value: "fast", label: "Fast" },
] as const;

/** What was changed from the defaults ("Dadra · Fast · 2 instruments"), or what is inside. */
function summary(form: CreateForm): string {
  const set = [
    form.rhythm !== "auto" && RHYTHM_LABEL[form.rhythm].label,
    form.light && "Light & soft",
    form.tempo !== "medium" && TEMPOS.find((t) => t.value === form.tempo)?.label,
    form.instruments.length > 0 && `${form.instruments.length} instrument${form.instruments.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return set.length ? set.join(" · ") : "Rhythm, feel, tempo, instruments";
}

/** Rhythm, feel, tempo and instruments, closed until asked for: the style alone makes a good song. */
export function MoreOptions({ form, onChange }: { form: CreateForm; onChange: (p: Partial<CreateForm>) => void }) {
  const picked = form.instruments;
  const full = picked.length >= LIMITS.instrumentsMax;
  const toggle = (i: Instrument) => onChange({ instruments: picked.includes(i) ? picked.filter((x) => x !== i) : full ? picked : [...picked, i] });

  return (
    <details className="group border-t border-line pt-2">
      <summary className="-mx-2 flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-2 hover:bg-fg/[0.04] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">More options</span>
          <span className="block truncate text-[13px] text-muted">{summary(form)}</span>
        </span>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-8 pt-5 pb-1">
        <Field label="Rhythm" hint={form.rhythm !== "auto" ? RHYTHM_LABEL[form.rhythm].beat : isGhazal(form.genre) ? "Auto: a dadra or keherwa taal" : "Auto: fits the style"}>
          <ChipRow label="Rhythm" values={RHYTHMS} value={form.rhythm} text={(r) => RHYTHM_LABEL[r].label} onChange={(rhythm) => onChange({ rhythm })} />
        </Field>
        <div className="grid gap-7 sm:grid-cols-2">
          <Field label="Feel">
            <Segmented
              label="Feel"
              value={form.light}
              onChange={(light) => onChange({ light })}
              options={[
                { value: false, label: "Full band" },
                { value: true, label: "Light & soft" },
              ]}
            />
          </Field>
          <Field label="Tempo">
            <Segmented label="Tempo" value={form.tempo} onChange={(tempo) => onChange({ tempo })} options={[...TEMPOS]} />
          </Field>
        </div>
        <Field label="Instruments" hint={full ? `Up to ${LIMITS.instrumentsMax}` : picked.length ? `${picked.length} picked` : "Optional"}>
          <div role="group" aria-label="Instruments" className="flex flex-wrap gap-2">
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
