"use client";

/**
 * The sign-in popup's switch. A link into the app calls `signInFirst` on click: signed out, the popup
 * opens over the same page (SignInPopup.tsx, mounted once in the root layout) instead of leaving for
 * /signin, and goes on to the link's page after signing in.
 */
import { useSyncExternalStore, type MouseEvent } from "react";
import { accountToken } from "@/lib/api";

/** `create` is the short popup of the front page: Google, Apple and phone, with email one tap away. */
export type SignInLook = "full" | "create";

/** Null: closed. Else where to go once signed in, and which popup. */
let wanted: { next: string; look: SignInLook } | null = null;
const listeners = new Set<() => void>();

function set(value: typeof wanted) {
  wanted = value;
  listeners.forEach((tell) => tell());
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export const closeSignIn = () => set(null);
/** Opens the popup over this page (for a button; a link uses signInFirst). */
export const openSignIn = (next: string, look: SignInLook = "full") => set({ next, look });

export const useSignInWanted = () =>
  useSyncExternalStore(
    subscribe,
    () => wanted,
    () => null,
  );

export function signInFirst(e: MouseEvent, next: string) {
  // Signed in, or asked for a new tab or window: the link does what links do.
  if (accountToken() || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  // Already on the sign-in page.
  if (window.location.pathname === "/signin") return;
  e.preventDefault();
  openSignIn(next);
}
