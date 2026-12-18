"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Notice } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { consentUpload, useConsentUpload } from "./consentUpload";

const action = "-my-2 inline-flex min-h-11 items-center font-semibold text-accent hover:underline";

/** What happened to the voice test's recording, with a way to fix it. Shows nothing when all is well. */
export function ConsentUploadNotice({ hasOlder, className }: { hasOlder: boolean; className?: string }) {
  const t = useT("voiceParts");
  const status = useConsentUpload();
  if (status === "idle") return null;
  if (status === "uploading")
    return (
      <p role="status" className={`flex items-center gap-2 text-[13px] text-muted ${className ?? ""}`}>
        <Loader2 className="size-3.5 animate-spin" aria-hidden /> {t("savingRecording")}
      </p>
    );
  return (
    <Notice tone="warn" className={className}>
      {status === "noProfile" ? (
        <p>{t("noProfile")}</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p>{t(hasOlder ? "notSavedOlder" : "notSaved")}</p>
          {status === "failed" ? (
            <button type="button" onClick={() => void consentUpload.retry()} className={action}>
              {t("retry")}
            </button>
          ) : (
            <Link href="/app/voice-test" className={action}>
              {t("recordAgain")}
            </Link>
          )}
        </div>
      )}
    </Notice>
  );
}
