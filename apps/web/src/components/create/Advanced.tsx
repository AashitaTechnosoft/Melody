"use client";

import type { ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useT } from "@/lib/i18n";

/**
 * Every choice a create page doesn't need, closed: the page asks for the words only, and what the system
 * chose from them is said in one line here, to be changed by whoever wants to.
 */
export function Advanced({ chosen, children }: { chosen: (string | false | undefined)[]; children: ReactNode }) {
  const t = useT("createStyle");
  return (
    <details className="group rounded-[20px] border border-line">
      <summary className="flex min-h-15 cursor-pointer list-none items-center gap-3 rounded-[20px] px-4 py-2.5 hover:bg-fg/[0.04] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <SlidersHorizontal className="size-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{t("moreOptions")}</span>
          <span className="line-clamp-2 text-[13px] break-words text-muted">{chosen.filter(Boolean).join(" · ")}</span>
        </span>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-7 border-t border-line p-4 sm:p-5">{children}</div>
    </details>
  );
}
