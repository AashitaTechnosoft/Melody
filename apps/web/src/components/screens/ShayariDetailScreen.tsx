"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Trash2 } from "lucide-react";
import type { SaveShayariInput, Shayari } from "@songmate/shared";
import { deleteShayari, useShayari } from "@/lib/data";
import { ErrorState, InlineError } from "@/components/ApiState";
import { ShayariStudio } from "@/components/shayari/ShayariStudio";
import { Button, PageSkeleton } from "@/components/ui";
import { useT } from "@/lib/i18n";

const toInput = (s: Shayari): SaveShayariInput => ({
  thoughts: s.thoughts,
  theme: s.theme,
  style: s.style,
  language: s.language,
  ghazal: s.ghazal,
  penName: s.penName,
  title: s.title,
  lines: s.lines,
  glossary: s.glossary,
  design: s.design,
  songId: s.songId,
});

function Studio({ shayari }: { shayari: Shayari }) {
  const t = useT("shayariScreen");
  const router = useRouter();
  // Fixed when the page opens: saving updates the cache, and the studio keeps its own state.
  const [initial] = useState(() => toInput(shayari));
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteShayari(shayari.id);
      router.push("/app/shayari");
    } catch (err) {
      setError(err);
      setDeleting(false);
    }
  };

  return (
    <ShayariStudio
      id={shayari.id}
      initial={initial}
      saved
      footer={
        <div className="mt-6 border-t border-line pt-4">
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted">{t("askDelete")}</span>
              <Button variant="danger" size="sm" disabled={deleting} onClick={() => void remove()}>
                {deleting ? t("deleting") : t("delete")}
              </Button>
              <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirming(false)}>
                {t("keep")}
              </Button>
            </div>
          ) : (
            <Button variant="ghost" size="sm" className="text-danger" onClick={() => setConfirming(true)}>
              <Trash2 className="size-4" aria-hidden /> {t("delete")}
            </Button>
          )}
          {error != null && <InlineError className="mt-2" error={error} />}
        </div>
      }
    />
  );
}

export function ShayariDetailScreen({ id }: { id: string }) {
  const t = useT("shayariScreen");
  const q = useShayari(id);
  return (
    <div className="mx-auto max-w-5xl animate-fade-up">
      <Link href="/app/shayari" className="-ml-2 mb-2 inline-flex h-11 items-center gap-0.5 rounded-xl pr-3 pl-1 text-[15px] font-medium text-accent hover:bg-fg/[0.04]">
        <ChevronLeft className="size-5" aria-hidden /> {t("back")}
      </Link>
      {q.error ? (
        <ErrorState error={q.error} onRetry={q.reload} title={t("openFailed")} />
      ) : !q.data ? (
        <PageSkeleton />
      ) : (
        <>
          <h1 className="mb-6 text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em]">{q.data.title || t("yourShayari")}</h1>
          <Studio key={q.data.id} shayari={q.data} />
        </>
      )}
    </div>
  );
}
