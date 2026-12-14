"use client";

import type { SongLyrics } from "@songmate/shared";
import { GENRE_LABEL, RHYTHM_LABEL, cap } from "@/lib/songs";
import { Button, Card } from "@/components/ui";
import { SITE_WITHOUT_OWN_VOICE } from "@/components/catalog/available";
import { OwnVoiceTile } from "./parts";
import type { CreateForm } from "./useCreateForm";

/** The style picked with the idea, in one line: "Pop + Sufi rock", or the person's own words. */
function soundOf(form: CreateForm): { style: string; more: string } {
  const style = form.styleText.trim() || [form.genre, ...form.blendGenres].map((g) => GENRE_LABEL[g] ?? g).join(" + ");
  const more = [
    form.rhythm !== "auto" && RHYTHM_LABEL[form.rhythm].label,
    form.light && "Light & soft",
    form.tempo !== "medium" && cap(form.tempo ?? "medium"),
    form.instruments.length > 0 && `${form.instruments.length} instrument${form.instruments.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return { style, more: more.join(" · ") };
}

/** The last step: the lyrics and the sound already chosen (style is picked with the idea, not again here), and own voice. */
export function StyleStep({
  form,
  lyrics,
  onChange,
  onEditLyrics,
  onEditStyle,
  ownVoice,
}: {
  form: CreateForm;
  lyrics: SongLyrics;
  onChange: (p: Partial<CreateForm>) => void;
  onEditLyrics: () => void;
  /** Back to the idea step, where the style is chosen. */
  onEditStyle: () => void;
  ownVoice: { available: boolean; loading: boolean };
}) {
  const count = lyrics.lines.filter((l) => l.text.trim()).length;
  const sound = soundOf(form);

  return (
    <div className="space-y-4">
      <Card className="flex items-center gap-3 py-2.5 pr-2.5 pl-5">
        <div className="min-w-0 flex-1 py-1.5">
          <p className="truncate text-lg font-bold tracking-[-0.02em]">{lyrics.title.trim() || "Untitled"}</p>
          <p className="text-[13px] text-muted">
            {count} {count === 1 ? "line" : "lines"} · {form.isDuet ? "Duet" : "Solo"} · {cap(form.language)}
          </p>
        </div>
        <Button variant="ghost" className="text-accent! hover:text-accent" onClick={onEditLyrics} aria-label="Edit lyrics">
          Edit
        </Button>
      </Card>
      <Card className="flex items-center gap-3 py-2.5 pr-2.5 pl-5">
        <div className="min-w-0 flex-1 py-1.5">
          <p className="text-[15px] font-semibold">{sound.style}</p>
          <p className="truncate text-[13px] text-muted">{sound.more ? `${cap(form.mood)} · ${sound.more}` : cap(form.mood)}</p>
        </div>
        <Button variant="ghost" className="text-accent! hover:text-accent" onClick={onEditStyle} aria-label="Change style">
          Change
        </Button>
      </Card>
      {!SITE_WITHOUT_OWN_VOICE && (
        <div className="pt-4">
          <OwnVoiceTile value={form.ownVoice} {...ownVoice} onChange={(v) => onChange({ ownVoice: v })} />
        </div>
      )}
    </div>
  );
}
