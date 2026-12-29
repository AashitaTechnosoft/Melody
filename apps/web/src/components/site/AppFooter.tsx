"use client";

import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { SiteFooter } from "@/components/landing/SiteFooter";

/**
 * The site footer under app pages; the Home, Sing and Create pages have none. On phones it leaves room for what
 * is pinned to the bottom of the screen: the tab bar, or in the sing studio the taller player controls.
 */
function AppFooterInner() {
  const path = usePathname() ?? "";
  // Without the footer, phones still need the space it left for the tab bar's safe area.
  if (path === "/app" || path === "/app/search" || path === "/app/create" || path.startsWith("/app/create/"))
    return <div className="pb-[env(safe-area-inset-bottom)] lg:hidden" />;
  const singing = path.endsWith("/sing");
  return <SiteFooter className={singing ? "max-lg:pb-40" : "max-lg:pb-[calc(4rem+env(safe-area-inset-bottom))]"} />;
}

/** The path is only known at request time on song pages, so it has its own Suspense boundary. */
export function AppFooter() {
  return (
    <Suspense fallback={null}>
      <AppFooterInner />
    </Suspense>
  );
}
