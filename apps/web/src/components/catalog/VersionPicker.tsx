"use client";

import { useId } from "react";
import { Circle, CircleCheck, User, Users } from "lucide-react";
import type { SingVersion } from "@/lib/versions";
import { partColor, tint, c } from "@/lib/theme";
import { Badge, Card } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** The versions of a song as a radio group in one grouped card. */
export function VersionPicker({ versions, value, onChange, labelledBy }: { versions: SingVersion[]; value: SingVersion["id"]; onChange: (id: SingVersion["id"]) => void; labelledBy: string }) {
  const t = useT("catalogParts");
  const name = useId();
  return (
    <Card role="radiogroup" aria-labelledby={labelledBy} className="divide-y divide-line overflow-hidden">
      {versions.map((v) => {
        const selected = v.id === value;
        const Icon = v.voice === "both" ? Users : User;
        const tone = partColor[v.voice];
        return (
          <label
            key={v.id}
            className="flex min-h-[4.5rem] cursor-pointer items-center gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-card-hover has-focus-visible:rounded-[24px] has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent"
            style={selected ? { background: tint(c.accent, 8) } : undefined}
          >
            <input type="radio" name={name} value={v.id} checked={selected} onChange={() => onChange(v.id)} className="sr-only" aria-describedby={`${name}-${v.id}`} aria-label={v.original && v.choice === "solo" ? t("labelOriginal", { label: v.label }) : v.label} />
            <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ color: tone, background: tint(tone, 14) }} aria-hidden>
              <Icon className="size-5" strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 font-semibold">
                {v.label}
                {v.original && v.choice === "solo" && <Badge color={c.success}>{t("original")}</Badge>}
              </span>
              <span id={`${name}-${v.id}`} className="mt-0.5 block text-[13px] leading-snug text-muted">
                {v.caption}
              </span>
            </span>
            {selected ? <CircleCheck className="size-[22px] shrink-0 text-accent" aria-hidden /> : <Circle className="size-[22px] shrink-0 text-line-strong" strokeWidth={1.75} aria-hidden />}
          </label>
        );
      })}
    </Card>
  );
}
