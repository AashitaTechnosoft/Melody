/** Passkeys (WebAuthn): sign in with the fingerprint, face or PIN of this device or a phone nearby. */
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api, ApiError, type AuthResponse } from "./api";

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

/** Signs in with a passkey this device (or a phone nearby) has for this site. */
export async function signInWithPasskey(): Promise<AuthResponse> {
  const { challengeId, options } = await api.passkeyLoginOptions<PublicKeyCredentialRequestOptionsJSON>();
  const response = await startAuthentication({ optionsJSON: options });
  try {
    return await api.passkeyLoginVerify(challengeId, response);
  } catch (err) {
    // The account or the passkey is gone from our side: the browser is told, so it stops offering it.
    if (err instanceof ApiError && err.code === "unknown_passkey") forgetPasskey(options.rpId ?? window.location.hostname, response.id);
    throw err;
  }
}

/** Asks the browser's password manager to delete a passkey we no longer know (Chrome 132+, Safari 26+; elsewhere nothing happens). */
function forgetPasskey(rpId: string, credentialId: string) {
  const signal = (window.PublicKeyCredential as unknown as { signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void> } | undefined)
    ?.signalUnknownCredential;
  signal?.call(window.PublicKeyCredential, { rpId, credentialId }).catch(() => {});
}

/** Signed out: makes an account that signs in with a passkey (the email is optional). Signed in: adds a passkey to the account. */
export async function createPasskey(input: { email?: string; displayName?: string } = {}) {
  const { challengeId, options } = await api.passkeyRegisterOptions<PublicKeyCredentialCreationOptionsJSON>(input);
  const response = await startRegistration({ optionsJSON: options });
  return api.passkeyRegisterVerify(challengeId, response);
}

/**
 * What to tell the person, or null when there is nothing to say (the prompt was aborted).
 * Browsers throw NotAllowedError when the person closes the prompt, but also when no passkey
 * matches this site or the prompt times out: `notUsed` is what to say then (default: nothing).
 */
export function passkeyError(err: unknown, notUsed: string | null = null): string | null {
  if (err instanceof ApiError) return err.message;
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError") return notUsed;
  if (name === "AbortError") return null;
  if (name === "InvalidStateError") return "This device already has a passkey for your account.";
  return "Your device couldn't use a passkey here. Try another way to sign in.";
}
