"use client";

import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { GENRE_GROUPS, type Genre, type Mood } from "@songmate/shared";
import { useStyleSamples } from "@/lib/data";
import { cap, GENRE_LABEL } from "@/lib/songs";
import { Field, cx } from "@/components/ui";
import { ChipRow } from "./parts";
import { useSamplePlayer } from "./useSamplePlayer";

const ALL = "all";
const groupIds = [ALL, ...GENRE_GROUPS.map((g) => g.id)];
const groupOf = (genre: Genre) => GENRE_GROUPS.find((g) => g.genres.includes(genre))?.id ?? ALL;
const groupText = (id: string) => GENRE_GROUPS.find((g) => g.id === id)?.label ?? "All";

/**
 * The styles of one music type (or all of them, grouped). A style with a sample in the chosen mood
 * has a play button; listening doesn't choose it. Without samples it is a plain style picker.
 */
export function StylePicker({ value, mood, onChange }: { value: Genre; mood: Mood; onChange: (genre: Genre) => void }) {
  const samples = useStyleSamples().data;
  const [group, setGroup] = useState(() => groupOf(value));
  const { element, playing, failed, toggle, stop } = useSamplePlayer();

  // A new mood has other samples, and a new music type may hide the playing one's stop button.
  // (Leaving the step removes the element, which stops it.)
  useEffect(() => stop, [mood, group, stop]);

  const shown = GENRE_GROUPS.filter((g) => group === ALL || g.id === group);
  const failedHere = failed && shown.some((g) => g.genres.some((s) => samples?.[s]?.[mood] === failed));

  return (
    <Field label="Style" hint={`${GENRE_LABEL[value]}${samples?.[value]?.[mood] ? ` · ${cap(mood)} sample` : ""}`}>
      {element}
      <ChipRow label="Music type" values={groupIds} value={group} text={groupText} onChange={setGroup} />
      <div className="mt-4 space-y-5">
        {shown.map((g) => (
          <div key={g.id} role="group" aria-label={g.label}>
            {group === ALL && <p className="mb-2 text-[13px] text-muted">{g.label}</p>}
            <div className="grid gap-2 sm:grid-cols-2">
              {g.genres.map((genre) => {
                const url = samples?.[genre]?.[mood];
                const on = genre === value;
                return (
                  <div key={genre} className={cx("flex min-h-12 items-center rounded-2xl transition-colors duration-150", on ? "bg-accent/[0.12] text-accent" : "bg-card hover:bg-card-hover")}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => onChange(genre)}
                      className={cx("min-h-12 min-w-0 flex-1 truncate rounded-2xl px-4 text-left text-[15px]", on ? "font-semibold" : "font-medium")}
                    >
                      {GENRE_LABEL[genre]}
                    </button>
                    {url && (
                      <button
                        type="button"
                        aria-label={`${playing === url ? "Stop" : "Play"} ${GENRE_LABEL[genre]} sample, ${mood}`}
                        onClick={() => toggle(url)}
                        className="mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-accent hover:bg-fg/[0.06]"
                      >
                        {playing === url ? <Pause className="size-5" /> : <Play className="size-5" />}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {failedHere && (
        <p role="status" className="mt-2 text-[13px] text-muted">
          That sample couldn&apos;t play. Try again soon.
        </p>
      )}
    </Field>
  );
}
