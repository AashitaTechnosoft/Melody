/**
 * The browser's half of "Continue with Apple / Discord / Facebook / Microsoft" (the server's is
 * apps/api/src/social.ts). Apple signs in from its own popup. The others take the whole page to the
 * provider, which sends it back to /auth/callback with a one-time code.
 */

export type RedirectProvider = "discord" | "facebook" | "microsoft";

/** What is kept while the person is away on the provider's page. */
export interface PendingSignIn {
  provider: RedirectProvider;
  state: string;
  verifier?: string;
  /** Where to go once signed in. */
  next: string;
  /** Where they were: where to go if they turn back. */
  from: string;
  at: number;
}

const KEY = "songmate.signin";
const PENDING_MS = 10 * 60_000;

const AUTHORIZE: Record<RedirectProvider, { url: string; scope: string; pkce: boolean }> = {
  discord: { url: "https://discord.com/oauth2/authorize", scope: "identify email", pkce: true },
  facebook: { url: "https://www.facebook.com/dialog/oauth", scope: "email,public_profile", pkce: false },
  microsoft: { url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", scope: "openid profile email", pkce: true },
};

/** The one address every provider sends people back to (and has to be told about). */
export const callbackUrl = () => `${window.location.origin}/auth/callback`;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (bytes: number) => base64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** Takes the page to the provider. Throws when the browser won't keep what is needed for the way back. */
export async function leaveForProvider(provider: RedirectProvider, clientId: string, next: string): Promise<void> {
  const { url, scope, pkce } = AUTHORIZE[provider];
  const state = random(24);
  const verifier = pkce ? random(48) : undefined;
  const pending: PendingSignIn = { provider, state, verifier, next, from: `${window.location.pathname}${window.location.search}`, at: Date.now() };
  window.sessionStorage.setItem(KEY, JSON.stringify(pending));
  const to = new URL(url);
  const params = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: callbackUrl(), scope, state });
  if (verifier) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    params.set("code_challenge", base64url(new Uint8Array(hash)));
    params.set("code_challenge_method", "S256");
  }
  to.search = params.toString();
  window.location.assign(to);
}

/** The sign-in this tab started, if `state` is its own: given once, and only for ten minutes. */
export function takePending(state: string | null): PendingSignIn | null {
  try {
    const pending = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as PendingSignIn | null;
    if (!pending || !state || pending.state !== state) return null;
    window.sessionStorage.removeItem(KEY);
    return Date.now() - pending.at < PENDING_MS ? pending : null;
  } catch {
    return null;
  }
}

// ---------- Apple ----------

type AppleAuth = {
  auth: {
    init(o: { clientId: string; scope: string; redirectURI: string; usePopup: true }): void;
    signIn(): Promise<{ authorization: { id_token: string }; user?: { name?: { firstName?: string; lastName?: string } } }>;
  };
};

declare global {
  interface Window {
    AppleID?: AppleAuth;
  }
}

const APPLE_SRC = "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
let loading: Promise<AppleAuth> | null = null;

/** Sign in with Apple JS, loaded once. Load it before the click, or the browser may block its popup. */
export function loadApple(): Promise<AppleAuth> {
  loading ??= new Promise<AppleAuth>((resolve, reject) => {
    if (window.AppleID) return resolve(window.AppleID);
    const s = document.createElement("script");
    s.src = APPLE_SRC;
    s.async = true;
    s.onload = () => (window.AppleID ? resolve(window.AppleID) : reject(new Error("Apple sign-in did not load")));
    s.onerror = () => reject(new Error("Apple sign-in did not load"));
    document.head.appendChild(s);
  }).catch((err) => {
    loading = null; // try again next time
    throw err;
  });
  return loading;
}

/** Apple's popup. Null when the person closed it; throws when it failed. */
export async function signInWithApple(clientId: string): Promise<{ idToken: string; name?: string } | null> {
  const apple = await loadApple();
  apple.auth.init({ clientId, scope: "name email", redirectURI: callbackUrl(), usePopup: true });
  try {
    const r = await apple.auth.signIn();
    const name = [r.user?.name?.firstName, r.user?.name?.lastName].filter(Boolean).join(" ");
    return { idToken: r.authorization.id_token, ...(name ? { name } : {}) };
  } catch (err) {
    const why = (err as { error?: string } | null)?.error;
    if (why === "popup_closed_by_user" || why === "user_cancelled_authorize") return null;
    throw new Error(why ?? "Apple sign-in failed");
  }
}
