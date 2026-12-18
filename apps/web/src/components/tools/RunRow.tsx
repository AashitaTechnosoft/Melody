"use client";

import Link from "next/link";
import { ChevronRight, Loader2 } from "lucide-react";
import type { ToolRun } from "@songmate/shared";
import { isActiveRun, runHref } from "@/lib/tools";
import { useHydrated } from "@/lib/store";
import { relativeDate } from "@/components/songs/songTarget";
import { ToolFallbackIcon, toolName, toolText } from "./toolInfo";
import { useT } from "@/lib/i18n";

export function RunRow({ run }: { run: ToolRun }) {
  const t = useT("toolForms");
  const hydrated = useHydrated();
  const Icon = toolText(run.tool)?.icon ?? ToolFallbackIcon;
  const active = isActiveRun(run);
  const state = active ? `${run.step} · ${run.progress}%` : run.status === "failed" ? t("didntWork") : hydrated ? relativeDate(run.createdAt) : "";
  return (
    <li>
      <Link
        href={runHref(run.id)}
        className="flex min-h-[72px] items-center gap-4 px-4 py-3 transition-colors duration-150 hover:bg-card-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-fg/[0.06] text-muted" aria-hidden>
          {active ? <Loader2 className="size-5 animate-spin text-accent" /> : <Icon className="size-5" strokeWidth={1.75} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{run.source.name ?? t("myRecording")}</span>
          <span className="block truncate text-sm text-muted tabular-nums">
            {toolName(run.tool)}
            {state && <span className={run.status === "failed" ? "text-danger" : undefined}> · {state}</span>}
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
      </Link>
    </li>
  );
}
