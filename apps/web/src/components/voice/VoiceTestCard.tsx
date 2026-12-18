"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MusicScene } from "@/components/site/MusicScene";
import { useT } from "@/lib/i18n";

/** No voice profile yet: the music scene, a title and one way in (the voice test). */
export function VoiceTestCard({ title }: { title: string }) {
  const t = useT("voiceParts");
  return (
    <Link
      href="/app/voice-test"
      className="group flex flex-col overflow-hidden rounded-[24px] bg-card pb-5 transition-colors duration-150 hover:bg-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:pb-6"
    >
      <MusicScene height={180} disc="sm" />
      <span className="flex items-center justify-between gap-3 px-5 sm:px-6">
        <span className="min-w-0">
          <span className="block text-xl leading-tight font-bold tracking-[-0.02em] sm:text-2xl">{title}</span>
          <span className="mt-0.5 block text-sm text-muted">{t("takeTest")}</span>
        </span>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden>
          <ArrowRight className="size-5" strokeWidth={2.25} />
        </span>
      </span>
    </Link>
  );
}
