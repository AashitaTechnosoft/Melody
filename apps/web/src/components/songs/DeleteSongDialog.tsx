"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { InlineError } from "@/components/ApiState";
import { Button } from "@/components/ui";
import { useT } from "@/lib/i18n";

/**
 * The popup that asks before a song is deleted. `onDelete` does the deleting and takes the popup away
 * when it has worked; if it fails, the popup stays and says why.
 */
export function DeleteSongDialog({ title, onDelete, onClose }: { title: string; onDelete: () => Promise<void>; onClose: () => void }) {
  const t = useT("songDetail");
  const ref = useRef<HTMLDialogElement>(null);
  const questionId = useId();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(err);
      setDeleting(false);
    }
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => deleting && e.preventDefault()}
      // A tap on the dim backdrop (the dialog itself, outside its box) closes it.
      onClick={(e) => e.target === e.currentTarget && !deleting && ref.current?.close()}
      aria-labelledby={questionId}
      className="m-auto w-[calc(100%-2rem)] max-w-[22rem] rounded-[24px] border border-line bg-elevated p-0 text-fg backdrop:bg-black/60"
    >
      <div className="space-y-4 p-5">
        <p id={questionId} className="break-words">
          {t.rich("deleteConfirm", { title: <span className="font-semibold">“{title}”</span> })}
        </p>
        {error != null && <InlineError error={error} />}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={deleting} onClick={() => ref.current?.close()}>
            {t("cancel")}
          </Button>
          <Button variant="danger" className="flex-1" disabled={deleting} onClick={() => void remove()}>
            {deleting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} {t("delete")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
