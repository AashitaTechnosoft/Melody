"use client";

import { Suspense, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, ChevronRight, Globe, Home, LoaderCircle, LogIn, Mic, Moon, PlusCircle, Settings, SlidersHorizontal, User } from "lucide-react";
import { STORY_LANGS, storyLangInfo } from "@songmate/shared";
import type { ApiUser } from "@/lib/api";
import { useAccount } from "@/lib/data";
import { useLang, useT, type T } from "@/lib/i18n";
import { Logo } from "./brand";
import { useTheme } from "./ThemeToggle";
import { cx } from "./ui";

const NAV = [
  { href: "/app", key: "home", icon: Home },
  { href: "/app/search", key: "sing", icon: Mic },
  { href: "/app/create", key: "create", icon: PlusCircle },
] as const;

/** The profile is reached from the avatar menu in the top right corner, not the nav; Tools sits beside it. */
const PROFILE = "/app/profile";
const TOOLS = "/app/tools";

function isActive(path: string | null, href: string) {
  if (!path) return false;
  if (href === "/app") return path === "/app";
  // Songs and takes are opened from Sing; shayari is made on Create, and its history lives there.
  if (href === "/app/search" && ["/app/catalog", "/app/songs", "/app/takes"].some((p) => path.startsWith(p))) return true;
  if (href === "/app/create" && (path.startsWith("/app/shayari") || path.startsWith("/app/for/"))) return true;
  if (href === PROFILE && path.startsWith("/app/coach")) return true;
  return path === href || path.startsWith(`${href}/`);
}

/** The name a user is shown by: their display name, else the start of their email. */
function shownName(user: ApiUser, t: T<"nav">): string {
  if (user.isGuest) return t("guestSinger");
  return user.displayName.trim() || user.email?.split("@")[0] || t("you");
}

/** A round badge with the first letter of the user's name (accounts have no photo yet); a person icon for guests. */
function Avatar({ user, className }: { user: ApiUser; className?: string }) {
  const t = useT("nav");
  if (user.isGuest) {
    return (
      <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-full bg-fg/[0.08] text-muted", className)}>
        <User className="size-[55%]" strokeWidth={1.75} />
      </span>
    );
  }
  const initial = Array.from(shownName(user, t))[0]?.toLocaleUpperCase() ?? "?";
  return (
    <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-full bg-accent2 font-bold text-bg select-none", className)}>
      {initial}
    </span>
  );
}

const menuRow =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-start text-[15px] font-medium text-fg transition-colors duration-150 hover:bg-fg/[0.05] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/**
 * The avatar in the top right corner, and the menu it opens: the profile, settings, dark mode and the
 * language (its list unfolds inside the menu). Closes on Escape, a click outside, tabbing out, or
 * following a link.
 */
function AccountMenu({ user, active }: { user: ApiUser; active?: boolean }) {
  const t = useT("nav");
  const tc = useT("commonUi");
  const { lang, shown, loading, failed, setLang } = useLang();
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const [langs, setLangs] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = () => {
    setOpen(false);
    setLangs(false);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={wrap}
      className="relative"
      onBlur={(e) => {
        // Safari gives a clicked button no focus, so only a move to something outside counts.
        if (e.relatedTarget && !wrap.current?.contains(e.relatedTarget as Node)) close();
      }}
    >
      <button
        ref={button}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-label={t("yourProfile")}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="grid size-11 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Avatar user={user} className={cx("size-9 text-sm lg:size-10 lg:text-[15px]", (open || active) && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} />
      </button>

      {open && (
        <div
          id={menuId}
          className="sd-menuin absolute top-[calc(100%+6px)] right-0 z-40 max-h-[min(80vh,640px)] w-[300px] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-[18px] border border-line bg-bg p-2 shadow-[0_24px_60px_rgb(0_0_0/0.18)] dark:shadow-[0_24px_60px_rgb(0_0_0/0.7)]"
        >
          <Link href={PROFILE} onClick={close} className="flex items-center gap-3 rounded-xl bg-card px-2.5 py-2 transition-colors duration-150 hover:bg-card-hover">
            <Avatar user={user} className="size-10 text-[15px]" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-fg">{shownName(user, t)}</span>
              <span className="block text-[13px] text-muted">{t("viewProfile")}</span>
            </span>
            <ChevronRight className="size-4 text-faint rtl:-scale-x-100" strokeWidth={2} aria-hidden />
          </Link>

          <div className="mt-2 border-t border-line pt-2">
            {user.isGuest && (
              <Link href="/signin" onClick={close} className={menuRow}>
                <LogIn className="size-[18px] text-muted" strokeWidth={1.75} />
                {t("signin")}
              </Link>
            )}
            <Link href="/app/settings" onClick={close} className={menuRow}>
              <Settings className="size-[18px] text-muted" strokeWidth={1.75} />
              {t("settings")}
            </Link>
            <button type="button" role="switch" aria-checked={theme === "dark"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className={menuRow}>
              <Moon className="size-[18px] text-muted" strokeWidth={1.75} />
              <span className="flex-1">{tc("darkMode")}</span>
              <span aria-hidden dir="ltr" className={cx("h-6 w-10 shrink-0 rounded-full p-0.5 transition-colors duration-200", theme === "dark" ? "bg-accent" : "bg-fg/20")}>
                <span className={cx("block size-5 rounded-full bg-white shadow transition-transform duration-200", theme === "dark" && "translate-x-4")} />
              </span>
            </button>
            <button type="button" aria-expanded={langs} onClick={() => setLangs((v) => !v)} className={menuRow}>
              {loading ? (
                <LoaderCircle className="size-[18px] animate-spin text-muted" aria-hidden />
              ) : (
                <Globe className="size-[18px] text-muted" strokeWidth={1.75} />
              )}
              <span className="flex-1">{t("langTitle")}</span>
              <span lang={shown} dir="auto" className="text-[13px] text-muted">
                {storyLangInfo(shown).native}
              </span>
              <ChevronDown className={cx("size-4 text-faint transition-transform duration-200", langs && "rotate-180")} strokeWidth={2} aria-hidden />
            </button>

            {langs && (
              <div className="mt-1 rounded-xl bg-card p-1">
                <div className="max-h-[240px] overflow-y-auto overscroll-contain">
                  {STORY_LANGS.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      lang={l.code}
                      aria-pressed={l.code === shown}
                      aria-busy={(loading && l.code === lang && l.code !== shown) || undefined}
                      onClick={() => setLang(l.code)}
                      className={cx(menuRow, "justify-between", l.code === shown && "bg-accent/12")}
                    >
                      <span dir={l.dir}>{l.native}</span>
                      {loading && l.code === lang && l.code !== shown ? (
                        <LoaderCircle className="size-4 shrink-0 animate-spin text-muted" aria-hidden />
                      ) : (
                        <Check className={cx("size-4 shrink-0 text-accent", l.code !== shown && "opacity-0")} strokeWidth={2.6} aria-hidden />
                      )}
                    </button>
                  ))}
                </div>
                {failed && (
                  <p role="status" className="px-3 py-2 text-xs leading-normal text-muted">
                    {t("langFailed")}
                  </p>
                )}
                <p className="border-t border-line px-3 py-2 text-xs leading-normal text-faint">{t("moreLangs")}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The way to the tools, beside the avatar. Narrow phones show its icon alone. */
function ToolsLink({ path }: { path: string | null }) {
  const t = useT("nav");
  const active = isActive(path, TOOLS);
  return (
    <Link
      href={TOOLS}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex h-10 min-w-10 items-center justify-center gap-2 rounded-full px-2.5 text-sm font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent sm:px-4",
        active ? "bg-accent/12 text-accent" : "bg-card text-fg hover:bg-card-hover",
      )}
    >
      <SlidersHorizontal className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="max-sm:sr-only">{t("tools")}</span>
    </Link>
  );
}

function CornerInner({ path }: { path: string | null }) {
  const { user } = useAccount();
  return (
    <div className="fixed top-3 right-4 z-30 hidden items-center gap-2 lg:flex">
      <ToolsLink path={path} />
      {user && <AccountMenu user={user} />}
    </div>
  );
}
function CornerWithPath() {
  return <CornerInner path={usePathname()} />;
}
/** Tools and the account menu, pinned to the top right corner on wide screens; phones have them in their top bar. */
export function AccountCorner() {
  return (
    <Suspense fallback={<CornerInner path={null} />}>
      <CornerWithPath />
    </Suspense>
  );
}

const sideLink = (active: boolean) =>
  cx(
    "group flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors duration-150",
    active ? "bg-fg/[0.06] text-fg" : "text-muted hover:bg-fg/[0.04] hover:text-fg",
  );

function SidebarInner({ path }: { path: string | null }) {
  // Plan and credits come from GET /api/me and are shown only while billing is on.
  const { user, plan, billing, billingEnabled } = useAccount();
  const t = useT("nav");
  return (
    <div className="flex h-full flex-col">
      <div className="px-2.5 pt-1 pb-8">
        <Logo href="/" />
      </div>
      <nav className="flex flex-col gap-0.5" aria-label={t("navLabel")}>
        {NAV.map(({ href, key, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined} className={sideLink(active)}>
              <Icon className={cx("size-[18px] transition-colors duration-150", active ? "text-accent" : "text-faint group-hover:text-muted")} strokeWidth={1.75} />
              {t(key)}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-4">
        {billingEnabled && billing && (
          <Link href="/app/settings" className="block border-t border-line px-2.5 pt-4 transition-colors duration-150 hover:text-fg">
            <p className="text-sm font-medium text-fg">
              {plan === "pro" || billing.unlimited
                ? t("proPlan")
                : billing.songCredits === 1
                  ? t("freeSongLeft")
                  : t("freeSongsLeft", { count: billing.songCredits })}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              {plan === "pro" || billing.unlimited ? t("unlimitedSongs") : t("newEachDay", { count: billing.dailyFreeCredits })}
            </p>
          </Link>
        )}
        {user?.isGuest && (
          <div className="border-t border-line pt-3">
            <Link href="/signin" className={sideLink(false)}>
              <LogIn className="size-[18px] text-faint group-hover:text-muted" strokeWidth={1.75} />
              {t("signin")}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function BottomInner({ path }: { path: string | null }) {
  const t = useT("nav");
  if (path?.endsWith("/sing")) return null;
  return (
    <nav aria-label={t("navLabel")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto grid max-w-lg grid-cols-3">
        {NAV.map(({ href, key, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className="flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium"
            >
              <Icon className={cx("size-[22px] transition-colors duration-150", active ? "text-accent" : "text-faint")} strokeWidth={1.75} />
              <span className={active ? "text-fg" : "text-faint"}>{t(key)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function Sidebar() {
  return <SidebarInner path={usePathname()} />;
}
export function SidebarFallback() {
  return <SidebarInner path={null} />;
}
export function BottomNav() {
  return <BottomInner path={usePathname()} />;
}
export function BottomNavFallback() {
  return <BottomInner path={null} />;
}
function TopBarInner({ path }: { path: string | null }) {
  // On short phones the sing studio needs the whole screen; its back button leads out.
  const singing = path?.endsWith("/sing");
  const { user } = useAccount();
  const t = useT("nav");
  return (
    <header className={cx("sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-bg px-4 lg:hidden [&>a]:min-h-11", singing && "max-lg:[@media(max-height:719px)]:hidden")}>
      <Logo href="/app" />
      <div className="flex items-center gap-2">
        {user?.isGuest && (
          <Link href="/signin" className="flex h-11 items-center rounded-md px-2 text-[15px] font-medium whitespace-nowrap text-muted transition-colors duration-150 hover:text-fg">
            {t("signin")}
          </Link>
        )}
        <ToolsLink path={path} />
        {user ? <AccountMenu user={user} active={isActive(path, PROFILE)} /> : <span aria-hidden className="size-11" />}
      </div>
    </header>
  );
}
function TopBarWithPath() {
  return <TopBarInner path={usePathname()} />;
}
/** The path is only known at request time on song pages, so it has its own Suspense boundary. */
export function MobileTopBar() {
  return (
    <Suspense fallback={<TopBarInner path={null} />}>
      <TopBarWithPath />
    </Suspense>
  );
}
