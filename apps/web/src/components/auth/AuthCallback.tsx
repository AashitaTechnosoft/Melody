"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ApiError, api, errorMessage } from "@/lib/api";
import { acceptSignIn } from "@/lib/data";
import { safeNext } from "@/lib/safeNext";
import { callbackUrl, takePending } from "@/lib/socialSignIn";
import { Logo } from "@/components/brand";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { LinkButton } from "@/components/ui";
import { useT } from "@/lib/i18n";

/**
 * Where Discord, Facebook and Microsoft send people back: the code in the address is traded for a
 * session, then on to where they were going.
 */
export function AuthCallback() {
  const router = useRouter();
  const t = useT("signin");
  const started = useRef(false);
  const [failed, setFailed] = useState<{ message?: string; late?: boolean; next?: string } | null>(null);

  useEffect(() => {
    // Once only: the code works once.
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    const pending = takePending(query.get("state"));
    if (!pending) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed({ late: true });
      return;
    }
    const code = query.get("code");
    // Turned back at the provider (or it refused): to where they were.
    if (!code) {
      router.replace(safeNext(pending.from));
      return;
    }
    api.oauth({ provider: pending.provider, code, redirectUri: callbackUrl(), codeVerifier: pending.verifier }).then(
      (auth) => {
        acceptSignIn(auth);
        router.replace(safeNext(pending.next));
      },
      (err) => setFailed({ message: err instanceof ApiError ? errorMessage(err) : undefined, next: pending.next }),
    );
  }, [router]);

  return (
    <>
      <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col items-center justify-center gap-5 px-4 text-center">
        <Logo />
        {failed ? (
          <>
            <p className="text-danger" role="alert">
              {failed.message ?? t(failed.late ? "tookTooLong" : "unfinished")}
            </p>
            <LinkButton href={`/signin?next=${encodeURIComponent(safeNext(failed.next))}`}>{t("backToSignIn")}</LinkButton>
          </>
        ) : (
          <p className="flex items-center gap-2 text-muted" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            {t("signingIn")}
          </p>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
