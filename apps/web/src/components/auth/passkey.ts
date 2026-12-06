import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import { api, ApiError, type AuthResponse } from "@/lib/api";

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

/** The person closed the browser's passkey sheet, or had no passkey for this site. Not worth an error message. */
export function passkeyCancelled(err: unknown): boolean {
  if (err instanceof WebAuthnError) return err.code === "ERROR_CEREMONY_ABORTED" || err.cause instanceof DOMException && err.cause.name === "NotAllowedError";
  return err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
}

/** This browser made or used a Melody passkey: the sign-in page then offers only that (kept after sign-out). */
const HAS_PASSKEY = "melody:has-passkey";
export function hasPasskeyHere(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(HAS_PASSKEY) === "1";
  } catch {
    return false;
  }
}
function rememberPasskey(here: boolean) {
  try {
    if (here) window.localStorage.setItem(HAS_PASSKEY, "1");
    else window.localStorage.removeItem(HAS_PASSKEY);
  } catch {
    // Storage blocked: the page just shows every way in.
  }
}

/** Signs in with a passkey the browser offers for this site. */
export async function signInWithPasskey(): Promise<AuthResponse> {
  const { challengeId, options } = await api.passkeyLoginOptions();
  const response = await startAuthentication({ optionsJSON: options });
  try {
    const auth = await api.passkeyLogin({ challengeId, response });
    rememberPasskey(true);
    return auth;
  } catch (err) {
    // The passkey was removed from the account: stop offering it first.
    if (err instanceof ApiError && err.code === "passkey_unknown") rememberPasskey(false);
    throw err;
  }
}

/** A new account with only a passkey (made from this browser's guest). */
export async function createPasskeyAccount(displayName?: string): Promise<AuthResponse> {
  const { challengeId, options } = await api.passkeyRegisterOptions(displayName);
  const response = await startRegistration({ optionsJSON: options });
  const r = await api.passkeyRegister({ challengeId, response, displayName });
  if (!("token" in r)) throw new Error("You're already signed in.");
  rememberPasskey(true);
  return r;
}

/** Adds a passkey to the signed-in account. */
export async function addPasskey(): Promise<void> {
  const { challengeId, options } = await api.passkeyRegisterOptions();
  const response = await startRegistration({ optionsJSON: options });
  await api.passkeyRegister({ challengeId, response });
  rememberPasskey(true);
}
