"use client";

import { useEffect } from "react";
import { tr } from "@/lib/words";

/** Asks before the page is left with unsaved changes: closing the tab, following a link or going back. */
export function useLeaveGuard(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.download || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (window.confirm(tr("notesEditor", "askLeave"))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Back and forward. Browsers without this go without asking.
    const nav = (window as { navigation?: EventTarget }).navigation;
    const traverse = (e: Event) => {
      const { navigationType, hashChange, destination } = e as Event & { navigationType?: string; hashChange?: boolean; destination?: { sameDocument: boolean } };
      // Leaving the site is asked about by the browser itself.
      if (navigationType !== "traverse" || hashChange || !destination?.sameDocument || !e.cancelable) return;
      if (!window.confirm(tr("notesEditor", "askLeave"))) e.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    nav?.addEventListener("navigate", traverse);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
      nav?.removeEventListener("navigate", traverse);
    };
  }, [on]);
}
