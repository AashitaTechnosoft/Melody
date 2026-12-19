"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Home, LogIn, Mic, PlusCircle, Settings, SlidersHorizontal, User } from "lucide-react";
import type { ApiUser } from "@/lib/api";
import { useAccount } from "@/lib/data";
import { useT, type T } from "@/lib/i18n";
import { LanguagePicker } from "./site/LanguagePicker";
import { Logo } from "./brand";
import { ThemeToggle } from "./ThemeToggle";
import { cx } from "./ui";

const NAV = [
  { href: "/app", key: "home", icon: Home },
  { href: "/app/search", key: "sing", icon: Mic },
  { href: "/app/create", key: "create", icon: PlusCircle },
  { href: "/app/tools", key: "tools", icon: SlidersHorizontal },
] as const;

/** The profile is reached from the account card (sidebar) or the avatar (phone top bar), not the nav. */
const PROFILE = "/app/profile";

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

const sideLink = (active: boolean) =>
  cx(
    "group flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors duration-150",
    active ? "bg-fg/[0.06] text-fg" : "text-muted hover:bg-fg/[0.04] hover:text-fg",
  );

function SidebarInner({ path }: { path: string | null }) {
  // Plan and credits come from GET /api/me and are shown only while billing is on.
  const { user, plan, billing, billingEnabled } = useAccount();
  const t = useT("nav");
  const settingsActive = isActive(path, "/app/settings");
  const profileActive = isActive(path, PROFILE);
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
        <div className="flex flex-col gap-0.5 border-t border-line pt-3">
          {user && (
            <Link
              href={PROFILE}
              aria-current={profileActive ? "page" : undefined}
              className={cx(
                "group mb-1 flex items-center gap-3 rounded-2xl px-2.5 py-2 transition-colors duration-150",
                profileActive ? "bg-card-hover ring-1 ring-line-strong" : "bg-card hover:bg-card-hover",
              )}
            >
              <Avatar user={user} className="size-10 text-[15px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-fg">{shownName(user, t)}</span>
                <span className="block text-[13px] text-muted">{t("viewProfile")}</span>
              </span>
              <ChevronRight className="size-4 text-faint transition-colors duration-150 group-hover:text-muted" strokeWidth={2} />
            </Link>
          )}
          {user?.isGuest && (
            <Link href="/signin" className={sideLink(false)}>
              <LogIn className="size-[18px] text-faint group-hover:text-muted" strokeWidth={1.75} />
              {t("signin")}
            </Link>
          )}
          <div className="flex items-center gap-1">
            <Link href="/app/settings" aria-current={settingsActive ? "page" : undefined} className={cx(sideLink(settingsActive), "flex-1")}>
              <Settings className={cx("size-[18px]", settingsActive ? "text-accent" : "text-faint group-hover:text-muted")} strokeWidth={1.75} />
              {t("settings")}
            </Link>
            <ThemeToggle />
          </div>
          <div className="px-1 pt-1">
            <LanguagePicker up />
          </div>
        </div>
      </div>
    </div>
  );
}

function BottomInner({ path }: { path: string | null }) {
  const t = useT("nav");
  if (path?.endsWith("/sing")) return null;
  return (
    <nav aria-label={t("navLabel")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="mx-auto grid max-w-lg grid-cols-4">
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
        <ThemeToggle />
        <LanguagePicker compact />
        {user?.isGuest && (
          <Link href="/signin" className="flex h-11 items-center rounded-md px-2 text-[15px] font-medium whitespace-nowrap text-muted transition-colors duration-150 hover:text-fg">
            {t("signin")}
          </Link>
        )}
        {user ? (
          <Link href={PROFILE} aria-label={t("yourProfile")} className="-m-1 grid size-11 place-items-center rounded-full">
            <Avatar user={user} className={cx("size-[34px] text-sm", isActive(path, PROFILE) && "ring-2 ring-accent ring-offset-2 ring-offset-bg")} />
          </Link>
        ) : (
          <span aria-hidden className="size-[34px]" />
        )}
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
