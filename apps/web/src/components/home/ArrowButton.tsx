"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { cx } from "@/components/ui";

/** The round arrow beside a scroller. */
export function ArrowButton({ way, label, disabled, onClick, className }: { way: "back" | "forward"; label: string; disabled: boolean; onClick: () => void; className?: string }) {
  const Icon = way === "back" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cx("size-8 shrink-0 place-items-center rounded-full bg-card text-fg transition-colors hover:bg-card-hover disabled:opacity-35 disabled:hover:bg-card", className)}
    >
      <Icon className="size-4 rtl:-scale-x-100" aria-hidden />
    </button>
  );
}
