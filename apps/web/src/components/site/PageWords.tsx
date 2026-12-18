"use client";

import { useEffect, useRef } from "react";
import { APP_AREAS, type AppArea, type AppKey } from "@songmate/shared";
import { useT } from "@/lib/i18n";

/**
 * Words for server components (pages, not-found, the loading skeleton), which can't call `useT` themselves:
 * `<Say area="appPages" k="notFound" />` puts one word in the language on screen.
 */
export function Say<A extends AppArea>({ area, k }: { area: A; k: AppKey<A> }) {
  const t = useT(area);
  return <>{t(k)}</>;
}

/**
 * The browser tab's title in the language on screen. The page's `metadata` title is the English word
 * (`APP_AREAS.appPages.en[k]`, which Next writes as "<word> · Melody"); this puts the shown language's word in
 * its place, also when Next writes its English title after this ran. A title someone else set (a screen
 * showing a song's name) is left alone.
 */
export function PageTitle({ k }: { k: AppKey<"appPages"> }) {
  const t = useT("appPages");
  const mine = `${t(k)} · Melody`;
  /** The title this put up last, to change it when the language changes. */
  const last = useRef<string | null>(null);
  useEffect(() => {
    const english = `${APP_AREAS.appPages.en[k]} · Melody`;
    if (document.title === english || document.title === last.current) document.title = mine;
    last.current = mine;
    if (mine === english) return;
    const watch = new MutationObserver(() => {
      if (document.title === english) document.title = mine;
    });
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [k, mine]);
  return null;
}
