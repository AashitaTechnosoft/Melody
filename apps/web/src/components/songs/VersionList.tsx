"use client";

import { CheckCircle2, User, Users } from "lucide-react";
import type { Song } from "@songmate/shared";
import { type SingVersion } from "@/lib/versions";
import { partColor, tint } from "@/lib/theme";
import { Badge, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

/** What you and the song sing, worded for a song made in SongMate. */
function caption(v: SingVersion): string {
  if (v.choice === "male") return tr("songParts", "captionMale");
  if (v.choice === "female") return tr("songParts", "captionFemale");
  if (v.choice === "both") return tr("songParts", "captionBoth");
  return v.original ? tr("songParts", "originalKey") : v.caption;
}

/** The versions of a song made in SongMate; the chosen one has an accent border. */
export function VersionList({ song, versions, selected, onChange }: { song: Song; versions: SingVersion[]; selected: SingVersion; onChange: (v: SingVersion) => void }) {
  const t = useT("songParts");
  return (
    <div className="space-y-2.5" role="group" aria-label={t("chooseVersion")}>
      {versions.map((v) => {
        const active = v.id === selected.id;
        const Icon = v.voice === "both" ? Users : User;
        const tone = partColor[v.voice];
        return (
          <button
            key={v.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(v)}
            className={cx(
              "flex min-h-16 w-full items-center gap-3.5 rounded-[24px] border-[1.5px] px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              active ? "border-accent bg-accent/[0.06]" : "border-transparent bg-card hover:bg-card-hover",
            )}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full" style={{ color: tone, background: tint(tone, 14) }}>
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 font-semibold">
                {v.label}
                {v.original && !song.isDuet && <Badge>{t("original")}</Badge>}
              </span>
              <span className="block text-sm text-muted">{caption(v)}</span>
            </span>
            {active && <CheckCircle2 className="size-5 shrink-0 text-accent" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
