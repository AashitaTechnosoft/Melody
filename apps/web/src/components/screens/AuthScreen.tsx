"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useMe, useToken } from "@/lib/data";
import { safeNext } from "@/lib/safeNext";
import { SignInPanel } from "@/components/auth/SignInPanel";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { MusicScene } from "@/components/site/MusicScene";
import { useT } from "@/lib/i18n";

/** The /signin page: every way to sign in (SignInPanel), beside the music scene. */
export function AuthScreen({ next }: { next?: string }) {
  const t = useT("signin");
  const token = useToken();
  const me = useMe();
  const signedInUser = token && me.data && !me.data.user.isGuest ? me.data.user : null;

  useEffect(() => {
    document.title = `${t("pageTitle")} · Melody`;
  }, [t]);

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader />

      <main className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-4 px-4 pb-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:content-center lg:items-center lg:gap-16 lg:py-10">
        {/* Music, almost no words: a wave band on a phone, a tall card on wide screens */}
        <div className="-mx-4 sm:-mx-6 lg:hidden">
          <MusicScene height={176} disc="sm" />
        </div>
        <div className="hidden overflow-hidden rounded-[28px] bg-card lg:block">
          <MusicScene height={540} notes />
        </div>

        <div className="mx-auto w-full max-w-sm lg:mx-0">
          <SignInPanel
            next={next}
            variant="page"
            notice={
              signedInUser && (
                <p className="mt-5 rounded-[14px] bg-card px-4 py-3 text-sm text-muted">
                  {signedInUser.email || signedInUser.displayName.trim() ? (
                    <>{t.rich("alreadyAs", { who: <span className="font-semibold text-fg">{signedInUser.email || signedInUser.displayName.trim()}</span> })} </>
                  ) : (
                    <>{t("alreadyPasskey")} </>
                  )}
                  <Link href={safeNext(next)} className="text-accent hover:underline">
                    {t("goToApp")}
                  </Link>
                </p>
              )
            }
          />
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
