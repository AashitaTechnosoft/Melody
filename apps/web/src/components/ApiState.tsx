"use client";

import { useState, type ReactNode } from "react";
import { Loader2, RefreshCw, WifiOff, AlertTriangle } from "lucide-react";
import { API_URL, ApiError, errorMessage } from "@/lib/api";
import { Button, Card, Notice, cx } from "./ui";
import { useT } from "@/lib/i18n";

function useRetry(onRetry?: () => unknown) {
  const [busy, setBusy] = useState(false);
  const retry = onRetry
    ? async () => {
        setBusy(true);
        try {
          await onRetry();
        } finally {
          setBusy(false);
        }
      }
    : undefined;
  return { busy, retry };
}

/** Full-card error with a friendly message and Retry. */
export function ErrorState({ error, onRetry, title, action, className }: { error: unknown; onRetry?: () => unknown; title?: string; action?: ReactNode; className?: string }) {
  const t = useT("commonUi");
  const { busy, retry } = useRetry(onRetry);
  const unreachable = error instanceof ApiError && error.unreachable;
  return (
    <Card className={cx("flex flex-col items-start px-6 py-10 sm:px-8", className)} role="alert">
      <div className="mb-4 text-danger">
        {unreachable ? <WifiOff className="size-6" /> : <AlertTriangle className="size-6" />}
      </div>
      <h3 className="font-display text-lg font-semibold tracking-tight">{title ?? (unreachable ? t("cantReach") : t("wentWrong"))}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{unreachable ? (API_URL ? t("checkServer", { url: API_URL }) : t("checkConnection")) : errorMessage(error)}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        {retry && (
          <Button variant="secondary" onClick={() => void retry()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("retry")}
          </Button>
        )}
        {action}
      </div>
    </Card>
  );
}

/** Compact inline error (inside a card or form) with an optional Retry link. */
export function InlineError({ error, onRetry, className }: { error: unknown; onRetry?: () => unknown; className?: string }) {
  const t = useT("commonUi");
  const { busy, retry } = useRetry(onRetry);
  return (
    <Notice tone="error" className={className}>
      <span>{errorMessage(error)}</span>
      {retry && (
        <button type="button" onClick={() => void retry()} disabled={busy} className="ml-2 inline-flex items-center gap-1 font-medium text-accent hover:underline disabled:opacity-50">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} {t("retry")}
        </button>
      )}
    </Notice>
  );
}
