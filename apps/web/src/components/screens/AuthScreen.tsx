"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fingerprint, Loader2 } from "lucide-react";
import { api, setGuestToken, type AuthOptions, type AuthResponse } from "@/lib/api";
import { signIn, useMe, useToken } from "@/lib/data";
import { createPasskey, passkeyError, passkeysSupported, signInWithPasskey } from "@/lib/passkeys";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { safeNext } from "@/lib/safeNext";
import { InlineError } from "@/components/ApiState";
import { Button } from "@/components/ui";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { MusicScene } from "@/components/site/MusicScene";
import { SITE_NAV } from "@/lib/siteNav";

type Mode = "login" | "signup";

const inputClass =
  "mt-2 h-13 w-full rounded-[14px] border-[1.5px] border-transparent bg-card px-4 text-base text-fg transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card focus:outline-none";

export function AuthScreen({ initialMode, next }: { initialMode: Mode; next?: string }) {
  const router = useRouter();
  const token = useToken();
  const me = useMe();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState<"form" | "passkey" | "google" | null>(null);
  const [error, setError] = useState<unknown>(null);
  // A message we write ourselves, shown next to what it came from: the passkey button, or the email form.
  const [localError, setLocalErrorState] = useState<{ text: string; from: "passkey" | "form" } | null>(null);
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [usePassword, setUsePassword] = useState(false);
  const dest = safeNext(next);
  const signedInUser = token && me.data && !me.data.user.isGuest ? me.data.user : null;

  useEffect(() => {
    // Only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanPasskey(passkeysSupported());
    let live = true;
    api.authOptions().then(
      (o) => live && setOptions(o),
      () => live && setOptions({ google: null, passkeys: true }),
    );
    return () => {
      live = false;
    };
  }, []);

  const passkeysOn = canPasskey && options?.passkeys !== false;
  const google = options?.google ?? null;
  // Signing up with a password: when the browser has no passkeys, or the person asked for it.
  const showPassword = mode === "login" || usePassword || !passkeysOn;
  // Signing up with a passkey: the email is optional.
  const passkeyMode = mode === "signup" && !showPassword;

  const setLocalError = (text: string | null, from: "passkey" | "form" = "form") =>
    setLocalErrorState(text ? { text, from } : null);

  const clearErrors = () => {
    setError(null);
    setLocalErrorState(null);
  };

  /** Signed in: this browser's guest became the account (if `guestKept`), then on to the app. */
  const finish = (auth: AuthResponse, sameVisitor: boolean) => {
    if (auth.guestKept) setGuestToken(null);
    signIn(auth, sameVisitor || !!auth.guestKept);
    router.push(dest);
  };

  const fail = (err: unknown) => {
    setError(err);
    setBusy(null);
  };

  const withGoogle = async (credential: string) => {
    clearErrors();
    setBusy("google");
    try {
      finish(await api.google(credential), false);
    } catch (err) {
      fail(err);
    }
  };

  const passkeySignIn = async () => {
    clearErrors();
    setBusy("passkey");
    try {
      finish(await signInWithPasskey(), false);
    } catch (err) {
      setLocalError(passkeyError(err, "No passkey was used. Try again, or sign in with your email."), "passkey");
      setBusy(null);
    }
  };

  /** The trimmed email ("" when optional and left empty), or null after showing what's wrong. */
  const validEmail = (optional = false) => {
    const em = email.trim();
    if (!(optional && !em) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setLocalError("Enter a valid email address.");
      return null;
    }
    if (mode === "signup" && displayName.trim().length > 60) {
      setLocalError("Keep your name under 60 characters.");
      return null;
    }
    return em;
  };

  const passkeySignUp = async () => {
    clearErrors();
    const em = validEmail(true);
    if (em === null) return;
    setBusy("passkey");
    try {
      const r = await createPasskey({
        ...(em ? { email: em } : {}),
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      });
      if (!("token" in r)) throw new Error("no session");
      finish(r, false);
    } catch (err) {
      setLocalError(passkeyError(err, "No passkey was made. Try again, or use a password instead."));
      setBusy(null);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!showPassword) return passkeySignUp();
    clearErrors();
    const em = validEmail();
    if (!em) return;
    if (password.length < 8) return setLocalError("Your password needs at least 8 characters.");
    setBusy("form");
    try {
      const auth =
        mode === "signup"
          ? await api.signup({
              email: em,
              password,
              ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
            })
          : await api.login({ email: em, password });
      finish(auth, mode === "signup");
    } catch (err) {
      fail(err);
    }
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    clearErrors();
  };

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

        {/* The form */}
        <div className="mx-auto w-full max-w-sm lg:mx-0">
          <h1 className="text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em]">{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
          <p className="mt-2 text-muted">
            {mode === "signup" ? "Keep your songs, takes and voice profile on any device." : "Sign in to pick up where you left off."}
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

          <div className="mt-7 grid grid-cols-2 gap-1 rounded-[14px] bg-card p-1" role="tablist" aria-label="Sign in or create account">
            {(["login", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={`h-11 rounded-[11px] text-sm transition-colors ${mode === m ? "bg-bg font-semibold text-fg shadow-card dark:bg-card-hover" : "text-muted hover:text-fg"}`}
              >
                {m === "login" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          <div className="mt-6 space-y-3">
            {google && (
              <div className={busy ? "pointer-events-none opacity-60" : undefined}>
                <GoogleButton clientId={google.clientId} mode={mode} onCredential={withGoogle} onError={setLocalError} />
              </div>
            )}
            {passkeysOn && mode === "login" && (
              <Button variant="secondary" className="w-full" onClick={passkeySignIn} disabled={!!busy}>
                {busy === "passkey" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Fingerprint className="size-5" aria-hidden />}
                Fingerprint or passkey
              </Button>
            )}
            {localError?.from === "passkey" && (
              <p className="text-sm text-danger" role="alert">
                {localError.text}
              </p>
            )}
          </div>

          {(google || (passkeysOn && mode === "login")) && (
            <div className="my-6 flex items-center gap-3 text-sm text-muted" role="separator">
              <span className="h-px flex-1 bg-line" />
              or with your email
              <span className="h-px flex-1 bg-line" />
            </div>
          )}

          <form onSubmit={submit} className="space-y-5" noValidate>
            {mode === "signup" && (
              <div>
                <label htmlFor="displayName" className="text-sm font-medium">
                  Your name <span className="font-normal text-muted">(optional)</span>
                </label>
                <input
                  id="displayName"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={60}
                  autoComplete="name"
                  className={inputClass}
                />
              </div>
            )}
            <div>
              <label htmlFor="email" className="text-sm font-medium">
                Email {passkeyMode && <span className="font-normal text-muted">(optional)</span>}
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete={mode === "login" ? "username webauthn" : "email"}
                required={!passkeyMode}
                aria-describedby={passkeyMode ? "email-hint" : undefined}
                className={inputClass}
              />
              {passkeyMode && (
                <p id="email-hint" className="mt-1.5 text-sm text-muted">
                  Add one to get back in if you lose this device.
                </p>
              )}
            </div>
            {showPassword && (
              <div>
                <label htmlFor="password" className="text-sm font-medium">
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  minLength={8}
                  required
                  className={inputClass}
                />
                {mode === "signup" && <p className="mt-1.5 text-sm text-muted">At least 8 characters.</p>}
              </div>
            )}

            {localError?.from === "form" && (
              <p className="text-sm text-danger" role="alert">
                {localError.text}
              </p>
            )}
            {error != null && <InlineError error={error} />}

            {showPassword ? (
              <Button type="submit" size="lg" className="w-full" disabled={!!busy}>
                {busy === "form" && <Loader2 className="size-5 animate-spin" aria-hidden />}
                {mode === "signup" ? "Create account" : "Sign in"}
              </Button>
            ) : (
              <div>
                <Button type="submit" size="lg" className="w-full" disabled={!!busy}>
                  {busy === "passkey" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Fingerprint className="size-5" aria-hidden />}
                  Create with fingerprint
                </Button>
                <p className="mt-2 text-center text-sm text-muted">Your phone or computer keeps a passkey. No password to remember.</p>
              </div>
            )}
          </form>

          {mode === "signup" && passkeysOn && (
            <button
              type="button"
              onClick={() => {
                setUsePassword((v) => !v);
                clearErrors();
              }}
              className="mt-3 inline-flex min-h-11 w-full items-center justify-center text-sm font-medium text-accent hover:underline"
            >
              {usePassword ? "Use fingerprint or passkey instead" : "Use a password instead"}
            </button>
          )}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
