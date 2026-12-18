"use client";

import Link from "next/link";
import { ChevronRight, PencilLine, SlidersHorizontal } from "lucide-react";
import { useToolRuns, useToolsInfo } from "@/lib/tools";
import { ErrorState } from "@/components/ApiState";
import { ListGroup, ListSkeleton } from "@/components/songs/SongRows";
import { RunRow } from "@/components/tools/RunRow";
import { TOOL_LIST } from "@/components/tools/toolInfo";
import { EmptyState, PageHeader, SectionTitle, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

const card = "flex min-h-[84px] items-center gap-4 rounded-[18px] bg-card px-5 py-4 transition-colors duration-150";

export function ToolsScreen() {
  const t = useT("toolsScreen");
  const infoQ = useToolsInfo();
  const runsQ = useToolRuns();
  const status = new Map(infoQ.data?.tools.map((x) => [x.id, x]));
  return (
    <div className="animate-fade-up mx-auto max-w-4xl">
      <PageHeader title={t("title")} sub={t("sub")} />

      <div className="grid gap-3 sm:grid-cols-2">
        {TOOL_LIST.map(({ id, name, short, icon: Icon }) => {
          const s = status.get(id);
          const off = s && !s.available;
          const body = (
            <>
              <Icon className={cx("size-6 shrink-0", off ? "text-faint" : "text-accent")} strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{name}</span>
                <span className="block text-sm text-muted">{off ? s.reason : short}</span>
              </span>
              {!off && <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />}
            </>
          );
          return off ? (
            <div key={id} className={cx(card, "opacity-60")}>
              {body}
            </div>
          ) : (
            <Link key={id} href={`/app/tools/${id}`} className={cx(card, "hover:bg-card-hover")}>
              {body}
            </Link>
          );
        })}
        <Link href="/app/tools/notes" className={cx(card, "hover:bg-card-hover")}>
          <PencilLine className="size-6 shrink-0 text-accent" strokeWidth={1.75} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{t("noteEditor")}</span>
            <span className="block text-sm text-muted">{t("noteEditorSub")}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
        </Link>
      </div>

      <section className="mt-12">
        <SectionTitle title={t("yourResults")} />
        {runsQ.error ? (
          <ErrorState error={runsQ.error} onRetry={runsQ.reload} title={t("resultsLoadFailed")} />
        ) : runsQ.loading ? (
          <ListSkeleton />
        ) : !runsQ.data?.length ? (
          <EmptyState icon={<SlidersHorizontal className="size-6" />} title={t("nothingYet")} body={t("nothingYetBody")} />
        ) : (
          <ListGroup>
            {runsQ.data.map((r) => (
              <RunRow key={r.id} run={r} />
            ))}
          </ListGroup>
        )}
      </section>
    </div>
  );
}
