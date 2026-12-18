"use client";

import { Check, CloudOff, History, Loader2, Plus, TriangleAlert } from "lucide-react";
import { useSaveStatus } from "@/lib/ideas";
import { useAccountToken } from "@/lib/data";
import { Button, LinkButton, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** Where the idea being written is kept. */
export function SaveNote({ id, className }: { id: string; className?: string }) {
  const status = useSaveStatus(id);
  const signedIn = useAccountToken() !== null;
  const t = useT("createParts");
  const note = {
    account: { icon: Check, text: t("saved") },
    saving: { icon: Loader2, text: t("saving") },
    device: signedIn ? { icon: CloudOff, text: t("savedDeviceForNow") } : { icon: Check, text: t("savedDevice") },
    unsaved: { icon: TriangleAlert, text: t("cantSave") },
  };
  const n = status && note[status];
  return (
    <p role="status" className={cx("flex min-h-5 items-center gap-1.5 text-[13px]", status === "unsaved" ? "text-warning" : "text-muted", className)}>
      {n && (
        <>
          <n.icon className={cx("size-3.5 shrink-0", status === "saving" && "animate-spin")} aria-hidden /> {n.text}
        </>
      )}
    </p>
  );
}

/** Beside Idea / Lyrics: starting over, and the history. Icons only on a phone. */
export function IdeaActions({ id, canStartNew, onNew }: { id: string; canStartNew: boolean; onNew: () => void }) {
  const started = useSaveStatus(id) !== null;
  const t = useT("createParts");
  return (
    <div className="-mr-3 flex shrink-0">
      {started && (
        <Button variant="ghost" className="px-3!" disabled={!canStartNew} onClick={onNew} aria-label={t("newIdea")} title={t("newIdea")}>
          <Plus className="size-4" aria-hidden /> <span className="max-sm:hidden">{t("newIdea")}</span>
        </Button>
      )}
      <LinkButton href="/app/create/history" variant="ghost" className="px-3!" aria-label={t("history")} title={t("history")}>
        <History className="size-4" aria-hidden /> <span className="max-sm:hidden">{t("history")}</span>
      </LinkButton>
    </div>
  );
}
