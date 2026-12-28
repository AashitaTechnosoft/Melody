import { Suspense } from "react";
import { IdeaSync } from "@/components/IdeaSync";
import { InstallBanner } from "@/components/pwa/InstallApp";
import { PushSync } from "@/components/pwa/PushSync";
import { AppFooter } from "@/components/site/AppFooter";
import { RequireAccount } from "@/components/auth/RequireAccount";
import { AccountCorner, BottomNav, BottomNavFallback, MobileTopBar, Sidebar, SidebarFallback } from "@/components/AppNav";

// The account is known only in the browser (its token is in localStorage), so the server always
// renders the sign-in check's skeleton, never a page: Next's instant-navigation check has nothing to check.
export const instant = false;

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAccount>
      <div className="min-h-dvh bg-bg">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-line bg-bg px-4 py-6 lg:block">
          <Suspense fallback={<SidebarFallback />}>
            <Sidebar />
          </Suspense>
        </aside>
        <IdeaSync />
        <PushSync />
        <MobileTopBar />
        <AccountCorner />
        <main className="flex min-h-dvh flex-col lg:pl-64">
          <div className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-16 sm:px-6 lg:px-10 lg:pt-16">
            <InstallBanner />
            {children}
          </div>
          <AppFooter />
        </main>
        <Suspense fallback={<BottomNavFallback />}>
          <BottomNav />
        </Suspense>
      </div>
    </RequireAccount>
  );
}
