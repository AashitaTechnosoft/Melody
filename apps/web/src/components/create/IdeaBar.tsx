"use client";

import { Check, CloudOff, History, Loader2, Plus, TriangleAlert } from "lucide-react";
import { useSaveStatus } from "@/lib/ideas";
import { useAccountToken } from "@/lib/data";
import { Button, LinkButton, cx } from "@/components/ui";

/** Where the idea being written is kept. */
export function SaveNote({ id, className }: { id: string; className?: string }) {
  const status = useSaveStatus(id);
  const signedIn = useAccountToken() !== null;
  const note = {
    account: { icon: Check, text: "Saved" },
    saving: { icon: Loader2, text: "Saving…" },
    device: signedIn ? { icon: CloudOff, text: "Saved on this device for now" } : { icon: Check, text: "Saved on this device" },
    unsaved: { icon: TriangleAlert, text: "Can't save: this browser's storage is full or blocked. Keep this page open." },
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
  return (
    <div className="-mr-3 flex shrink-0">
      {started && (
        <Button variant="ghost" className="px-3!" disabled={!canStartNew} onClick={onNew} aria-label="New idea" title="New idea">
          <Plus className="size-4" aria-hidden /> <span className="max-sm:hidden">New idea</span>
        </Button>
      )}
      <LinkButton href="/app/create/history" variant="ghost" className="px-3!" aria-label="History" title="History">
        <History className="size-4" aria-hidden /> <span className="max-sm:hidden">History</span>
      </LinkButton>
    </div>
  );
}
