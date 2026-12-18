"use client";

import type { ReactNode } from "react";
import { Music } from "lucide-react";
import type { Song } from "@songmate/shared";
import { isApiError } from "@/lib/api";
import { useSongQuery } from "@/lib/data";
import { ErrorState } from "./ApiState";
import { EmptyState, LinkButton, PageSkeleton } from "./ui";
import { useT } from "@/lib/i18n";

/** Loads a song from the API, with loading, not-found and error states. */
export function WithSong({ id, children }: { id: string; children: (song: Song) => ReactNode }) {
  const t = useT("commonUi");
  const { data: song, error, reload } = useSongQuery(id);
  if (song) return <>{children(song)}</>;
  if (isApiError(error, "not_found"))
    return (
      <EmptyState
        icon={<Music className="size-6" />}
        title={t("songNotFound")}
        body={t("songGone")}
        action={<LinkButton href="/app/search">{t("goToSing")}</LinkButton>}
      />
    );
  if (error) return <ErrorState error={error} onRetry={reload} title={t("songNoLoad")} />;
  return <PageSkeleton />;
}
