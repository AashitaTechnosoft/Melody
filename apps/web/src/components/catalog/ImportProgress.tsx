"use client";

import { AudioLines, CircleCheck, Download, Loader2 } from "lucide-react";
import type { JobView } from "@/lib/api";
import { MusicScene } from "@/components/site/MusicScene";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** `label`: a key in the catalogParts area. */
const STEPS = [
  { label: "stepGetting", icon: Download },
  { label: "stepSeparating", icon: AudioLines },
] as const;

/** The import's steps with a progress bar. Without a job (started elsewhere) the bar only pulses. */
export function ImportProgress({ job, title }: { job: JobView | null; title?: string }) {
  const t = useT("catalogParts");
  const current = !job || job.step === "downloading" ? 0 : job.step === "done" ? STEPS.length : 1;
  const pct = job ? Math.max(3, Math.min(100, Math.round(job.progress))) : undefined;
  return (
    <div className="overflow-hidden rounded-[24px] bg-card p-5 sm:p-6">
      <MusicScene height={128} disc="sm" notes className="-mx-5 -mt-1 mb-4 !w-[calc(100%+2.5rem)] sm:-mx-6 sm:!w-[calc(100%+3rem)]" />
      <h2 className="text-xl leading-tight font-bold tracking-[-0.02em]">{title ?? t("readyTitle")}</h2>
      <p className="mt-1 text-[15px] text-muted">{t("minuteOrTwo")}</p>
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={t("progressLabel")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className={cx("h-full rounded-full bg-accent transition-[width] duration-700", pct === undefined && "w-full animate-pulse opacity-60")} style={pct === undefined ? undefined : { width: `${pct}%` }} />
      </div>
      <ul className="mt-5 space-y-3.5">
        {STEPS.map(({ label, icon: Icon }, i) => (
          <li key={label} className={cx("flex items-center gap-3", i > current && "text-faint")} aria-current={i === current ? "step" : undefined}>
            {i < current ? <CircleCheck className="size-5 shrink-0 text-success" aria-hidden /> : i === current ? <Loader2 className="size-5 shrink-0 animate-spin text-accent" aria-hidden /> : <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />}
            <span>
              {t(label)}
              {i < current && <span className="sr-only"> {t("doneSr")}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
