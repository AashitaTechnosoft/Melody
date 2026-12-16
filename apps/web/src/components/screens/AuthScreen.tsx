"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WebAuthnAbortService } from "@simplewebauthn/browser";
import { Fingerprint, Loader2 } from "lucide-react";
import { api, errorMessage, isApiError, setGuestToken, type AuthOptions, type AuthResponse } from "@/lib/api";
import { signIn, useMe, useToken } from "@/lib/data";
import { createPasskey, passkeyError, passkeysSupported, signInWithPasskey } from "@/lib/passkeys";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { safeNext } from "@/lib/safeNext";
import { Button, cx } from "@/components/ui";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { MusicScene } from "@/components/site/MusicScene";
import { SITE_NAV } from "@/lib/siteNav";

/** The button (or field) an attempt started from: its spinner and its error show right there, and nowhere else. */
type Spot = "google" | "passkey" | "newPasskey" | "email" | "code" | "pin" | "setPin";

const inputClass =
  "mt-2 h-13 w-full rounded-[14px] border-[1.5px] border-transparent bg-card px-4 text-base text-fg transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card focus:outline-none";

// Big, spaced digits. The extra left padding makes up for the letter-spacing after the last digit, so the code sits centred.
const codeInputClass =
  "mt-2 h-16 w-full rounded-[14px] border-[1.5px] border-transparent bg-card pr-4 pl-[calc(1rem+0.5em)] text-center font-mono text-[1.75rem] font-semibold tracking-[0.5em] text-fg tabular-nums transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card outline-none! read-only:opacity-60";

const linkClass = "font-medium text-accent hover:underline disabled:pointer-events-none disabled:text-muted disabled:no-underline";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_LENGTH = 6;
const PIN_LENGTH = 6;
const RESEND_AFTER_MS = 30_000;

export function AuthScreen({ next }: { next?: string }) {
  const router = useRouter();
  const token = useToken();
  const me = useMe();
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [busy, setBusy] = useState<Spot | null>(null);
  const [error, setError] = useState<{ at: Spot; text: string } | null>(null);
  const [email, setEmail] = useState("");
  // The code step: set once a code is on its way.
  const [sent, setSent] = useState<{ email: string; to: string; minutes: number; at: number; again: boolean } | null>(null);
  const [code, setCode] = useState("");
  // The MPIN step: the email whose MPIN is asked for.
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pinCode, setPinCode] = useState("");
  // Said above the code step, e.g. why a code was sent instead of asking for the MPIN.
  const [notice, setNotice] = useState<string | null>(null);
  // The set-MPIN step, after an email code: the account's email.
  const [newPinFor, setNewPinFor] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [newPin2, setNewPin2] = useState("");
  const [now, setNow] = useState(0);
  /** Counts attempts: a result or error from anything but the latest one is dropped. */
  const attempt = useRef(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const dest = safeNext(next);
  const signedInUser = token && me.data && !me.data.user.isGuest && !newPinFor ? me.data.user : null;

  useEffect(() => {
    // Only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanPasskey(passkeysSupported());
    let live = true;
    api.authOptions().then(
      (o) => live && setOptions(o),
      // Can't tell what's on: passkeys and the email code are offered anyway; a failure shows under its button.
      () => live && setOptions({ google: null, passkeys: true }),
    );
    return () => {
      live = false;
      WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  const waitMs = sent ? Math.max(0, sent.at + RESEND_AFTER_MS - now) : 0;
  const waitSec = Math.ceil(waitMs / 1000);
  const cooling = waitMs > 0;
  useEffect(() => {
    if (!cooling) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [cooling]);

  const passkeysOn = canPasskey && options?.passkeys !== false;
  const google = options?.google ?? null;

  /** Stops whatever is under way (an open passkey prompt too), so nothing stays busy. */
  const stop = () => {
    WebAuthnAbortService.cancelCeremony();
    attempt.current += 1;
    setBusy(null);
  };

  const fail = (at: Spot, text: string) => {
    stop();
    setError({ at, text });
  };

  /**
   * One attempt from `spot`: stops any other, shows the spinner on this button only, then hands the
   * result to `done`, or shows the error under this button. A newer attempt makes this one's answer drop.
   */
  const run = async <T,>(spot: Spot, work: () => Promise<T>, done: (value: T) => void, message: (err: unknown) => string | null = errorMessage) => {
    stop();
    setError(null);
    setBusy(spot);
    const id = attempt.current;
    try {
      const value = await work();
      if (id === attempt.current) done(value);
    } catch (err) {
      if (id !== attempt.current) return;
      const text = message(err);
      setError(text ? { at: spot, text } : null);
      setBusy(null);
    }
  };

  /**
   * Signed in: this browser's guest became the account (if `guestKept`), then on to the app; after an
   * email code, first the set-MPIN step.
   */
  const finish = (auth: AuthResponse, sameVisitor: boolean) => {
    if (auth.guestKept) setGuestToken(null);
    signIn(auth, sameVisitor || !!auth.guestKept);
    if (auth.setPin) {
      setBusy(null);
      setNewPinFor(auth.user.email ?? sent?.email ?? "");
      setNewPin("");
      setNewPin2("");
      setSent(null);
      setPinFor(null);
      setNotice(null);
      return;
    }
    router.push(dest);
  };

  const withGoogle = (credential: string) => run("google", () => api.google(credential), (auth) => finish(auth, false));

  const passkeySignIn = () =>
    run("passkey", signInWithPasskey, (auth) => finish(auth, false), (err) => passkeyError(err, "No passkey was used. Try again, or use your email."));

  const passkeySignUp = () =>
    run(
      "newPasskey",
      async () => {
        const r = await createPasskey();
        if (!("token" in r)) throw new Error("no session");
        return r;
      },
      (auth) => finish(auth, false),
      (err) => passkeyError(err, "No passkey was made. Try again, or use your email."),
    );

  /** Sends a code to `em`: the first one from the email form, or a new one from the code step. */
  const sendCode = (em: string, again: boolean) =>
    run(
      "email",
      () => api.emailStart(em),
      (r) => {
        setBusy(null);
        const at = Date.now();
        setNow(at);
        setSent({ email: em, to: r.sentTo || em, minutes: r.expiresInMinutes, at, again });
        setPinFor(null);
        setCode("");
        if (again) codeRef.current?.focus();
      },
      // Codes off, or a server too old to have them: say so plainly, and point to the other two ways.
      (err) =>
        isApiError(err, "email_code_off") || isApiError(err, "not_found")
          ? "Email codes aren’t working on this server yet. Use Google or your passkey for now."
          : errorMessage(err),
    );

  const startEmail = (e: FormEvent) => {
    e.preventDefault();
    const em = email.trim();
    if (!EMAIL_RE.test(em)) return fail("email", "Enter a valid email address, like name@example.com.");
    setNotice(null);
    void run(
      "email",
      async () => {
        try {
          return await api.emailMethod(em);
        } catch (err) {
          // A server too old to know about MPINs: send a code as before. A private-guest server
          // answers an unknown route without a token with sign_in_required, not not_found.
          if (isApiError(err, "not_found") || isApiError(err, "sign_in_required")) return { method: "code" as const };
          throw err;
        }
      },
      (r) => {
        if (r.method === "code") return void sendCode(em, false);
        setBusy(null);
        setPinCode("");
        setPinFor(em);
      },
    );
  };

  const verifyPin = (digits: string) => {
    if (!pinFor) return;
    const em = pinFor;
    void run(
      "pin",
      async () => {
        try {
          return { auth: await api.pinLogin({ email: em, pin: digits }) };
        } catch (err) {
          // Locked: a code is the way in now, and it goes out right away.
          if (isApiError(err, "pin_locked")) return { locked: errorMessage(err) };
          throw err;
        }
      },
      (r) => {
        if (r.auth) return finish(r.auth, false);
        setNotice(r.locked);
        void sendCode(em, false);
      },
      (err) => {
        requestAnimationFrame(() => pinRef.current?.select());
        return errorMessage(err);
      },
    );
  };

  const enterPin = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, PIN_LENGTH);
    setPinCode(digits);
    if (error?.at === "pin" || error?.at === "email") setError(null);
    if (digits.length === PIN_LENGTH && digits !== pinCode) verifyPin(digits);
  };

  const saveNewPin = (e: FormEvent) => {
    e.preventDefault();
    if (newPin.length !== PIN_LENGTH) return fail("setPin", "Enter 6 digits.");
    if (newPin !== newPin2) return fail("setPin", "The two MPINs don’t match.");
    void run("setPin", () => api.setPin(newPin), () => router.push(dest));
  };

  const digitsOnly = (raw: string) => raw.replace(/\D/g, "").slice(0, PIN_LENGTH);

  const verify = (digits: string) => {
    if (!sent) return;
    void run(
      "code",
      () => api.emailVerify({ email: sent.email, code: digits }),
      (auth) => finish(auth, false),
      (err) => {
        // Ready to type it again: the wrong code is selected.
        requestAnimationFrame(() => codeRef.current?.select());
        return errorMessage(err);
      },
    );
  };

  /** Typed, pasted or filled in by the phone: digits only, and it checks itself once all six are in. */
  const enterCode = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (error?.at === "code" || error?.at === "email") setError(null);
    if (digits.length === CODE_LENGTH && digits !== code) verify(digits);
  };

  const changeEmail = () => {
    stop();
    setError(null);
    setSent(null);
    setCode("");
    setPinFor(null);
    setPinCode("");
    setNotice(null);
    requestAnimationFrame(() => emailRef.current?.focus());
  };

  const errorAt = (...spots: Spot[]) =>
    error && spots.includes(error.at) ? (
      <p className="mt-2 text-sm text-danger" role="alert">
        {error.text}
      </p>
    ) : null;

  const passkeyWaiting = busy === "passkey" || busy === "newPasskey";

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <SiteHeader nav={SITE_NAV} />

      <main className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-4 px-4 pb-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:content-center lg:items-center lg:gap-16 lg:py-10">
        {/* Music, almost no words: a wave band on a phone, a tall card on wide screens */}
        <div className="-mx-4 sm:-mx-6 lg:hidden">
          <MusicScene height={176} disc="sm" />
        </div>
        <div className="hidden overflow-hidden rounded-[28px] bg-card lg:block">
          <MusicScene height={540} notes />
        </div>

        <div className="mx-auto w-full max-w-sm lg:mx-0">
          <h1 className="text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em]">
            {newPinFor != null ? "Set your MPIN" : sent ? "Check your email" : pinFor ? "Welcome back" : "Sign in to Melody"}
          </h1>
          <p className="mt-2 text-muted">
            {newPinFor != null
              ? "Next time, sign in with your email and this MPIN."
              : sent
                ? "One step left: the code we just sent you."
                : pinFor
                  ? "One step left: your MPIN."
                  : "New here? Any of these makes your account."}
          </p>

          {signedInUser && (
            <p className="mt-5 rounded-[14px] bg-card px-4 py-3 text-sm text-muted">
              {signedInUser.email || signedInUser.displayName.trim() ? (
                <>
                  You&apos;re already signed in as{" "}
                  <span className="font-semibold text-fg">{signedInUser.email || signedInUser.displayName.trim()}</span>.{" "}
                </>
              ) : (
                <>You&apos;re already signed in with a passkey. </>
              )}
              <Link href={dest} className="text-accent hover:underline">
                Go to the app
              </Link>
            </p>
          )}

          {newPinFor != null ? (
            /* The set-MPIN step, right after an email code */
            <form className="mt-7 space-y-4" noValidate onSubmit={saveNewPin}>
              {/* For password managers: whose MPIN this is. */}
              <input type="email" name="username" autoComplete="username" value={newPinFor} readOnly hidden />
              <div>
                <label htmlFor="new-pin" className="text-sm font-medium">
                  MPIN
                </label>
                <input
                  id="new-pin"
                  type="password"
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(digitsOnly(e.target.value));
                    if (error?.at === "setPin") setError(null);
                  }}
                  autoComplete="new-password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={PIN_LENGTH}
                  placeholder="••••••"
                  autoFocus
                  className={codeInputClass}
                />
              </div>
              <div>
                <label htmlFor="new-pin-2" className="text-sm font-medium">
                  Enter it again
                </label>
                <input
                  id="new-pin-2"
                  type="password"
                  value={newPin2}
                  onChange={(e) => {
                    setNewPin2(digitsOnly(e.target.value));
                    if (error?.at === "setPin") setError(null);
                  }}
                  autoComplete="new-password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={PIN_LENGTH}
                  placeholder="••••••"
                  className={codeInputClass}
                />
              </div>
              <div>
                <Button type="submit" size="lg" className="w-full" disabled={busy === "setPin"}>
                  {busy === "setPin" && <Loader2 className="size-5 animate-spin" aria-hidden />}
                  Save MPIN
                </Button>
                {errorAt("setPin")}
              </div>
            </form>
          ) : sent ? (
            /* The code step */
            <div className="mt-7">
              {notice && (
                <p className="mb-4 rounded-[14px] bg-card px-4 py-3 text-sm text-fg" role="status">
                  {notice}
                </p>
              )}
              <p className="text-muted">We sent a 6-digit code to</p>
              <p className="mt-0.5">
                <span className="font-semibold [overflow-wrap:anywhere] text-fg">{sent.to}</span>{" "}
                <button type="button" onClick={changeEmail} className={cx(linkClass, "-my-2 ml-1 py-2 text-sm")}>
                  Change
                </button>
              </p>

              <form
                className="mt-6"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  if (code.length === CODE_LENGTH) verify(code);
                  else fail("code", "Enter all 6 digits from the email.");
                }}
              >
                <label htmlFor="code" className="text-sm font-medium">
                  Code
                </label>
                <input
                  id="code"
                  ref={codeRef}
                  value={code}
                  onChange={(e) => enterCode(e.target.value)}
                  onPaste={(e) => {
                    // maxLength would cut "123 456" short: take the digits from whatever was pasted.
                    const text = e.clipboardData.getData("text");
                    if (/\d/.test(text)) {
                      e.preventDefault();
                      enterCode(text);
                    }
                  }}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={CODE_LENGTH}
                  placeholder="••••••"
                  autoFocus
                  readOnly={busy === "code"}
                  aria-invalid={error?.at === "code" || undefined}
                  aria-describedby="code-status"
                  className={codeInputClass}
                />
                <div id="code-status" aria-live="polite">
                  {busy === "code" ? (
                    <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Checking your code…
                    </p>
                  ) : error && (error.at === "code" || error.at === "email") ? (
                    errorAt("code", "email")
                  ) : (
                    <p className="mt-2 text-sm text-muted">
                      {sent.again ? "A new code is on its way. " : ""}It works for {sent.minutes} minutes.
                    </p>
                  )}
                </div>
              </form>

              <div className="mt-8 text-sm">
                <p className="text-muted">Didn&apos;t get it? Check your spam folder.</p>
                <button type="button" onClick={() => void sendCode(sent.email, true)} disabled={cooling || busy === "email"} className={cx(linkClass, "inline-flex min-h-11 items-center gap-1.5")}>
                  {busy === "email" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  {cooling ? `Send a new code in ${waitSec} s` : "Send a new code"}
                </button>
              </div>
            </div>
          ) : pinFor ? (
            /* The MPIN step */
            <div className="mt-7">
              <p className="text-muted">Enter your 6-digit MPIN for</p>
              <p className="mt-0.5">
                <span className="font-semibold [overflow-wrap:anywhere] text-fg">{pinFor}</span>{" "}
                <button type="button" onClick={changeEmail} className={cx(linkClass, "-my-2 ml-1 py-2 text-sm")}>
                  Change
                </button>
              </p>

              <form
                className="mt-6"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  if (pinCode.length === PIN_LENGTH) verifyPin(pinCode);
                  else fail("pin", "Enter all 6 digits of your MPIN.");
                }}
              >
                {/* For password managers: whose MPIN this is. */}
                <input type="email" name="username" autoComplete="username" value={pinFor} readOnly hidden />
                <label htmlFor="pin" className="text-sm font-medium">
                  MPIN
                </label>
                <input
                  id="pin"
                  ref={pinRef}
                  type="password"
                  value={pinCode}
                  onChange={(e) => enterPin(e.target.value)}
                  autoComplete="current-password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={PIN_LENGTH}
                  placeholder="••••••"
                  autoFocus
                  readOnly={busy === "pin"}
                  aria-invalid={error?.at === "pin" || undefined}
                  aria-describedby="pin-status"
                  className={codeInputClass}
                />
                <div id="pin-status" aria-live="polite">
                  {busy === "pin" ? (
                    <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Checking your MPIN…
                    </p>
                  ) : (
                    errorAt("pin", "email")
                  )}
                </div>
              </form>

              <div className="mt-8 text-sm">
                <p className="text-muted">Forgot your MPIN?</p>
                <button type="button" onClick={() => void sendCode(pinFor, false)} disabled={busy === "email"} className={cx(linkClass, "inline-flex min-h-11 items-center gap-1.5")}>
                  {busy === "email" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  Email me a code
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-7 space-y-3">
                {google && (
                  <div>
                    <div className={busy === "google" ? "pointer-events-none opacity-60" : undefined}>
                      <GoogleButton clientId={google.clientId} mode="login" onCredential={withGoogle} onError={(text) => setError({ at: "google", text })} />
                    </div>
                    {errorAt("google")}
                  </div>
                )}
                {passkeysOn && (
                  <div>
                    <Button variant="secondary" className="w-full" onClick={passkeySignIn} disabled={busy === "passkey"}>
                      {busy === "passkey" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Fingerprint className="size-5" aria-hidden />}
                      Use your passkey
                    </Button>
                    {errorAt("passkey")}
                    <p className="mt-3 text-center text-sm text-muted">
                      New here?{" "}
                      <button type="button" onClick={passkeySignUp} disabled={busy === "newPasskey"} className={cx(linkClass, "-my-2 inline-flex items-center gap-1.5 py-2")}>
                        {busy === "newPasskey" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                        Create an account with your fingerprint
                      </button>
                    </p>
                    {errorAt("newPasskey")}
                    {passkeyWaiting && (
                      <p className="mt-2 text-center text-sm text-muted">
                        Waiting for your device…{" "}
                        <button type="button" onClick={stop} className={cx(linkClass, "-my-2 py-2")}>
                          Cancel
                        </button>
                      </p>
                    )}
                  </div>
                )}
              </div>

              {(google || passkeysOn) && (
                <div className="my-6 flex items-center gap-3 text-sm text-muted" role="separator">
                  <span className="h-px flex-1 bg-line" />
                  or with your email
                  <span className="h-px flex-1 bg-line" />
                </div>
              )}

              <form onSubmit={startEmail} className="space-y-4" noValidate>
                <div>
                  <label htmlFor="email" className="text-sm font-medium">
                    Email
                  </label>
                  <input
                    id="email"
                    ref={emailRef}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    inputMode="email"
                    required
                    aria-invalid={error?.at === "email" || undefined}
                    className={inputClass}
                  />
                  {errorAt("email")}
                </div>
                <Button type="submit" size="lg" className="w-full" disabled={busy === "email"}>
                  {busy === "email" && <Loader2 className="size-5 animate-spin" aria-hidden />}
                  Continue
                </Button>
              </form>
            </>
          )}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
