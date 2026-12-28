"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { SignInPanel } from "@/components/auth/SignInPanel";
import type { SignInLook } from "@/components/auth/signInStore";
import { LogoMark } from "@/components/brand";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** The sign-in popup over the page: SignInPanel in a modal dialog. `create` is the narrow one with the mark on its top edge. */
export function SignInDialog({ next, look = "full", onClose }: { next: string; look?: SignInLook; onClose: () => void }) {
  const create = look === "create";
  const t = useT("signin");
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    // No close() on the way out: removing the element does that, and close() would report a closing
    // that nobody asked for.
    if (ref.current && !ref.current.open) ref.current.showModal();
    // The page behind stays where it is.
    const html = document.documentElement;
    const was = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = was;
    };
  }, []);

  const closeButton = (
    <button
      type="button"
      aria-label={t("close")}
      onClick={() => ref.current?.close()}
      className={cx("absolute grid place-items-center rounded-full text-muted hover:bg-fg/[0.06] hover:text-fg", create ? "end-2.5 top-2.5 size-9" : "end-3 top-3 size-11")}
    >
      <X className={create ? "size-4" : "size-5"} aria-hidden />
    </button>
  );

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // A tap on the dim backdrop (the dialog itself, outside its box) closes it.
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      aria-labelledby="signin-title"
      className={cx(
        "m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-y-auto p-0 text-fg backdrop:bg-black/60",
        create ? "max-w-[20rem] bg-transparent" : "max-w-[25rem] rounded-[28px] border border-line bg-elevated backdrop:backdrop-blur-sm",
      )}
    >
      {create ? (
        <div className="relative pt-7">
          <LogoMark className="absolute top-0 left-1/2 z-10 size-14 -translate-x-1/2 !rounded-full" />
          <div className="relative rounded-2xl border border-line bg-elevated px-[18px] pt-12 pb-3">
            {closeButton}
            <SignInPanel next={next} variant="create" onLeave={onClose} />
          </div>
        </div>
      ) : (
        <div className="relative px-5 pt-8 pb-5 sm:px-7">
          {closeButton}
          <SignInPanel next={next} variant="dialog" onLeave={onClose} />
        </div>
      )}
    </dialog>
  );
}
