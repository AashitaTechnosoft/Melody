"use client";

import { ChevronDown } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { LyricsPreview } from "./SuggestionPicker";
import type { Suggestion } from "./useCreateForm";
import { useT } from "@/lib/i18n";

/** Lyrics that "New ideas" replaced. */
export function EarlierLyrics({ list, isDuet, onPick }: { list: Suggestion[]; isDuet: boolean; onPick: (s: Suggestion) => void }) {
  const t = useT("createParts");
  if (!list.length) return null;
  return (
    <details className="group mt-6">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[15px] font-medium text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" aria-hidden /> {t("earlierLyrics", { count: list.length })}
      </summary>
      <ul className="mt-2 grid gap-4 sm:grid-cols-2">
        {list.map((s) => (
          <li key={s.id}>
            <Card className="flex h-full flex-col overflow-hidden">
              <div className="max-h-72 flex-1 overflow-y-auto">
                <LyricsPreview lyrics={s.lyrics} isDuet={isDuet} />
              </div>
              <div className="p-3">
                <Button variant="secondary" className="w-full" onClick={() => onPick(s)}>
                  {t("bringBack")}
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </details>
  );
}
