"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Song } from "@songmate/shared";
import { api, ApiError, errorMessage, type JobView } from "@/lib/api";
import { cacheSong, keys } from "@/lib/data";
import { invalidate } from "@/lib/query";
import { ImportProgress } from "@/components/catalog/ImportProgress";
import { Button, Notice } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { tr } from "@/lib/words";

const POLL_MS = 1000;
/** Re-times started in this tab, by song, so leaving the page and coming back shows the progress again. */
const running = new Map<string, string>();

/**
 * "Lyrics out of sync? Re-time": fetches the song again (lyrics, word times and audio) in place.
 * The song can still be sung meanwhile; a failure leaves it as it was.
 */
export function Retime({ song }: { song: Song }) {
  const t = useT("catalogParts");
  const [jobId, setJobId] = useState<string | null>(() => running.get(song.id) ?? null);
  const [job, setJob] = useState<JobView | null>(null);
  const [starting, setStarting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const follow = (id: string) => {
    running.set(song.id, id);
    setJob(null);
    setJobId(id);
  };

  const start = async () => {
    setStarting(true);
    setResult(null);
    try {
      follow((await api.reimportCatalogSong(song.id)).jobId);
    } catch (err) {
      const other = err instanceof ApiError && err.code === "import_running" ? err.info?.jobId : undefined;
      if (typeof other === "string") follow(other);
      else setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!jobId) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const end = (r: { ok: boolean; text: string }) => {
      running.delete(song.id);
      setJobId(null);
      setResult(r);
    };
    const tick = async () => {
      try {
        const j = await api.getJob(jobId, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setJob(j);
        if (j.status === "done") {
          if (j.song) cacheSong(j.song);
          invalidate(keys.songs, keys.song(song.id));
          return end({ ok: true, text: tr("catalogParts", "retimed") });
        }
        if (j.status === "failed") return end({ ok: false, text: j.error ? tr("catalogParts", "retimeFailed", { error: j.error }) : tr("catalogParts", "retimeFailedPlain") });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) return end({ ok: false, text: tr("catalogParts", "retimeStopped") });
        // Network trouble: keep asking.
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, 0);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [jobId, song.id]);

  if (jobId)
    return (
      <div className="mt-6">
        <ImportProgress job={job} title={t("retimingTitle")} />
        <p className="mt-2 text-sm text-muted">{t("stillSing")}</p>
      </div>
    );
  return (
    <div className="mt-6">
      {result && (
        <Notice tone={result.ok ? "info" : "warn"} className="mb-2">
          {result.text}
        </Notice>
      )}
      <p className="flex flex-wrap items-center gap-x-1 text-sm text-muted">
        {t("outOfSync")}
        <Button variant="ghost" size="sm" onClick={start} disabled={starting} className="text-muted">
          <RefreshCw className="size-4" aria-hidden /> {t("retime")}
        </Button>
      </p>
    </div>
  );
}
