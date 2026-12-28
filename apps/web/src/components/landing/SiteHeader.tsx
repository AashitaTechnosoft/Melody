"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/ThemeToggle";
import { InstallButton } from "@/components/pwa/InstallApp";
import { LanguagePicker } from "@/components/site/LanguagePicker";
import { openSignIn, signInFirst } from "@/components/auth/signInStore";
import { useAccountToken } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { SITE_NAV } from "@/lib/siteNav";

const link = "min-h-11 items-center whitespace-nowrap text-[15px] font-medium text-muted transition-colors hover:text-fg";

/**
 * The public site's header: logo, the main pages, install, theme and Sign in.
 * Below `md` the page links fold into a menu so the bar stays one line on a phone; below `sm`
 * Sign in and Install move into that menu too, so the bar fits a 320px screen.
 * The bar is a fixed 4rem tall: the landing hero fills the rest of the first screen by that height.
 *
 * Every word is in the app's language. The language picker sits just before Sign in and stays in the bar
 * on every screen size; the header is the positioned box, so its menu can hang from the header's edges on
 * phones.
 */
export function SiteHeader({ signUp = false }: { /** The front page: Sign in and Sign up as two pills. */ signUp?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useT("nav");
  const ts = useT("signin");
  const signedIn = !!useAccountToken() && signUp;
  const pill = "hidden h-9 items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors sm:inline-flex";
  const navLabel = t("navLabel");
  const signin = t("signin");
  const nav = SITE_NAV.map((n) => ({ href: n.href, label: t(n.key) }));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="relative z-30">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-3 sm:gap-3 sm:px-6 md:gap-6 lg:gap-8">
        <Logo />
        <nav aria-label={navLabel} className="hidden items-center gap-5 md:flex lg:gap-6">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} onClick={(e) => signInFirst(e, n.href)} className={`${link} inline-flex`}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-0 sm:gap-2">
          <InstallButton className="hidden sm:block md:hidden lg:block" />
          <InstallButton className="hidden md:block lg:hidden" variant="icon" />
          <ThemeToggle className="!m-0 max-sm:!w-10" />
          <div className="flex items-center max-sm:mx-1">
            <LanguagePicker />
          </div>
          {signedIn ? (
            <Link href="/app" className={`${pill} bg-fg text-bg hover:opacity-90`}>
              {ts("goToApp")}
            </Link>
          ) : (
            <Link href="/signin" onClick={(e) => signInFirst(e, "/app")} className={signUp ? `${pill} border border-line-strong text-fg hover:bg-card` : `${link} hidden px-2 sm:inline-flex`}>
              {signin}
            </Link>
          )}
          {signUp && !signedIn && (
            <button type="button" onClick={() => openSignIn("/app", "create")} className={`${pill} bg-fg text-bg hover:opacity-90`}>
              {t("signup")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? t("close") : t("menu")}
            className="grid size-10 place-items-center rounded-full text-muted hover:bg-fg/[0.05] hover:text-fg sm:size-11 md:hidden"
          >
            {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="site-menu" aria-label={navLabel} className="animate-fade-up border-b border-line bg-bg px-3 pb-4 sm:px-6 md:hidden">
          {[...nav, { href: "/signin", label: signin }].map((n) => (
            <Link
              key={n.href}
              href={n.href}
              onClick={(e) => {
                setOpen(false);
                signInFirst(e, n.href === "/signin" ? "/app" : n.href);
              }}
              className={`${link} flex w-full border-t border-line first:border-t-0`}
            >
              {n.label}
            </Link>
          ))}
          <InstallButton className="border-t border-line sm:hidden" variant="row" />
        </nav>
      )}
    </header>
  );
}
