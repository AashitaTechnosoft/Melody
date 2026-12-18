"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { InlineError } from "@/components/ApiState";
import { Button } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { ButtonRow } from "./Group";

/** A destructive row that asks first, in place. `onConfirm` may throw: the error is shown and the question stays. */
export function ConfirmRow({ icon, title, question, confirmLabel, onConfirm }: { icon: LucideIcon; title: string; question: ReactNode; confirmLabel: string; onConfirm: () => unknown }) {
  const t = useT("voiceParts");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  const mounted = useRef(true);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Focus follows the swap between the row and its question.
  useEffect(() => {
    if (asking) cancelRef.current?.focus();
    else if (wasAsking.current) box.current?.querySelector("button")?.focus();
    wasAsking.current = asking;
  }, [asking]);

  if (!asking)
    return (
      <div ref={box}>
        <ButtonRow icon={icon} title={title} tone="danger" onClick={() => setAsking(true)} />
      </div>
    );

  return (
    <div className="p-4" role="group" aria-label={title}>
      <p className="text-sm">{question}</p>
      {error != null && <InlineError error={error} className="mt-3" />}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
              if (mounted.current) setAsking(false);
            } catch (err) {
              if (mounted.current) setError(err);
            } finally {
              if (mounted.current) setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="size-4 animate-spin" />} {confirmLabel}
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          ref={cancelRef}
          onClick={() => {
            setAsking(false);
            setError(null);
          }}
        >
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
