/**
 * Notifications in this browser: the service worker (public/sw.js), the browser's push subscription,
 * and saving it to the account (apps/api src/push.ts sends the messages).
 *
 * iPhone and iPad only have web push once the site is added to the Home Screen (iOS 16.4 or newer).
 */
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { isIos, isStandalone } from "./install";
import { tr } from "./words";

/**
 * - `unsupported`: this browser can't get notifications
 * - `needs-install`: iPhone/iPad in the browser: add to Home Screen first
 * - `denied`: the person blocked notifications for this site
 * - `off` / `on`: this browser is (not) subscribed
 * - `unknown`: not checked yet
 */
export type PushState = "unknown" | "unsupported" | "needs-install" | "denied" | "off" | "on";

const SW_URL = "/sw.js";

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

let state: PushState = "unknown";
const listeners = new Set<() => void>();
function set(next: PushState) {
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

/** Registers the service worker (once per page load is enough; the browser keeps it). */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return Promise.resolve(undefined);
  return navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" }).catch((err) => {
    console.warn("[sw] could not register:", err);
    return undefined;
  });
}

/** The active worker: subscribing needs one. */
async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  if (!(await navigator.serviceWorker.getRegistration("/"))) await registerServiceWorker();
  return navigator.serviceWorker.ready;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Works out the state again (after a change, or when the page comes back). */
export async function refreshPush(): Promise<PushState> {
  if (!pushSupported()) {
    set(isIos() && !isStandalone() ? "needs-install" : "unsupported");
    return state;
  }
  if (Notification.permission === "denied") {
    set("denied");
    return state;
  }
  try {
    const sub = await currentSubscription();
    set(sub && Notification.permission === "granted" ? "on" : "off");
  } catch {
    set("off");
  }
  return state;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  if (state === "unknown") void refreshPush();
  // Permission can be changed in the browser's settings while the page is open.
  const onVisible = () => document.visibilityState === "visible" && void refreshPush();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    listeners.delete(onChange);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export function usePushState(): PushState {
  return useSyncExternalStore(subscribe, () => state, () => "unknown");
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** True when `sub` was made with the server's current key (a new key needs a new subscription). */
function madeWith(sub: PushSubscription, key: Uint8Array): boolean {
  const own = sub.options.applicationServerKey;
  if (!own) return false;
  const bytes = new Uint8Array(own);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

/** Subscribes this browser (with the server's key) and saves it to the account. */
async function subscribeAndSave(): Promise<void> {
  const [reg, { publicKey }] = await Promise.all([readyRegistration(), api.pushKey()]);
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !madeWith(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (err) {
      // The browser's own words ("Registration failed - push service error") mean nothing to people.
      console.warn("[push] subscribe failed:", err);
      throw new Error(tr("pwaNotify", "subscribeFailed"));
    }
  }
  await api.savePushSubscription(sub.toJSON());
}

export class PushBlockedError extends Error {
  constructor(readonly permission: NotificationPermission) {
    super(permission === "denied" ? tr("pwaNotify", "blocked") : tr("pwaNotify", "notAllowed"));
  }
}

/**
 * Turns notifications on. Call it straight from a tap: Safari asks for permission only then.
 * Throws PushBlockedError when the person says no, or an ApiError.
 */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error(tr("pwaNotify", "cantShow"));
  // First, before anything else is awaited, so the tap still counts.
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") {
    await refreshPush();
    throw new PushBlockedError(permission);
  }
  try {
    await subscribeAndSave();
  } catch (err) {
    // Not saved to the account: don't leave the browser looking subscribed.
    await currentSubscription()
      .then((s) => s?.unsubscribe())
      .catch(() => {});
    throw err;
  } finally {
    await refreshPush();
  }
}

/** Turns notifications off for this browser (other devices keep theirs). */
export async function disablePush(): Promise<void> {
  try {
    const sub = await currentSubscription();
    if (sub) {
      await api.deletePushSubscription(sub.endpoint).catch(() => {});
      await sub.unsubscribe();
    }
  } finally {
    await refreshPush();
  }
}

/**
 * Saves this browser's subscription for whoever is signed in now, so notifications follow the
 * account (after signing in or out), and renews it if the server's key changed. Quiet: does nothing
 * when notifications are off, and ignores failures.
 */
export async function syncPush(): Promise<void> {
  if (!pushSupported() || Notification.permission !== "granted") return;
  try {
    if (await currentSubscription()) await subscribeAndSave();
  } catch {
    // Offline, or a server without push: the next visit tries again.
  } finally {
    await refreshPush();
  }
}
