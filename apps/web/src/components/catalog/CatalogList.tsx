"use client";

import Link from "next/link";
import { CircleCheck, ChevronRight } from "lucide-react";
import { formatMs, type CatalogHit } from "@songmate/shared";
import { Card, Skeleton } from "@/components/ui";
import { CatalogThumb } from "./CatalogThumb";
import { useT } from "@/lib/i18n";

type Row = Pick<CatalogHit, "videoId" | "title" | "artist" | "durationMs" | "thumbnailUrl">;

/** Songs in one grouped card. `imported` marks those already in the library. */
export function CatalogList({ rows, label, imported }: { rows: Row[]; label: string; imported?: (videoId: string) => boolean }) {
  const t = useT("catalogParts");
  return (
    <Card className="overflow-hidden">
      <ul aria-label={label} className="divide-y divide-line">
        {rows.map((r) => {
          const meta = [r.artist, r.durationMs > 0 ? formatMs(r.durationMs) : ""].filter(Boolean).join(" · ");
          return (
            <li key={r.videoId}>
              <Link
                href={`/app/catalog/${encodeURIComponent(r.videoId)}`}
                className="flex items-center gap-3.5 p-3 pr-4 transition-colors duration-150 hover:bg-card-hover focus-visible:-outline-offset-2"
              >
                <CatalogThumb url={r.thumbnailUrl} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold tracking-[-0.01em]">{r.title}</span>
                  {meta && <span className="mt-0.5 block truncate text-sm text-muted tabular-nums">{meta}</span>}
                </span>
                {imported?.(r.videoId) ? (
                  <>
                    <CircleCheck className="size-5 shrink-0 text-success" strokeWidth={1.75} aria-hidden />
                    <span className="sr-only">{t("inYourSongs")}</span>
                  </>
                ) : (
                  <ChevronRight className="size-5 shrink-0 text-faint" strokeWidth={1.75} aria-hidden />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function CatalogListSkeleton({ label }: { label: string }) {
  return (
    <Card className="divide-y divide-line" aria-busy="true" aria-label={label} role="status">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3.5 p-3">
          <Skeleton className="size-14 rounded-[14px]" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3.5 w-3/5" />
          </div>
        </div>
      ))}
    </Card>
  );
}
