"use client";

import type { SongLyrics } from "@songmate/shared";
import { cap } from "@/lib/songs";
import { Button, Card } from "@/components/ui";
import { SITE_WITHOUT_OWN_VOICE } from "@/components/catalog/available";
import { MoreOptions } from "./MoreOptions";
import { OwnVoiceTile } from "./parts";
import { StyleChooser } from "./StyleChooser";
import type { CreateForm } from "./useCreateForm";

/** "How should it sound?" */
export function StyleStep({
  form,
  lyrics,
  onChange,
  onEditLyrics,
  ownVoice,
}: {
  form: CreateForm;
  lyrics: SongLyrics;
  onChange: (p: Partial<CreateForm>) => void;
  onEditLyrics: () => void;
  ownVoice: { available: boolean; loading: boolean };
}) {
  const count = lyrics.lines.filter((l) => l.text.trim()).length;

  return (
    <div className="space-y-8">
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
      <StyleChooser form={form} onChange={onChange} />
      <MoreOptions form={form} onChange={onChange} />
      {!SITE_WITHOUT_OWN_VOICE && <OwnVoiceTile value={form.ownVoice} {...ownVoice} onChange={(v) => onChange({ ownVoice: v })} />}
    </div>
  );
}
