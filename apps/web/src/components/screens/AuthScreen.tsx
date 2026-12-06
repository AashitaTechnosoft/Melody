"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Fingerprint, KeyRound, Loader2, Mail } from "lucide-react";
import { api, type AuthMethods, type AuthResponse } from "@/lib/api";
import { signIn, useMe, useToken } from "@/lib/data";
import { safeNext } from "@/lib/safeNext";
import { InlineError } from "@/components/ApiState";
import { Button } from "@/components/ui";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { MusicScene } from "@/components/site/MusicScene";
import { SITE_NAV } from "@/lib/siteNav";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { createPasskeyAccount, hasPasskeyHere, passkeyCancelled, passkeysSupported, signInWithPasskey } from "@/components/auth/passkey";

type Mode = "login" | "signup";

const inputClass =
  "mt-2 h-13 w-full rounded-[14px] border-[1.5px] border-transparent bg-card px-4 text-base text-fg transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card focus:outline-none";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 30;
const noSubscribe = () => () => {};

/**
 * Sign in or sign up in one go: Google, a passkey, or a code sent to your email. Each makes the account
 * the first time (keeping what this browser's guest made) and signs in after. Email + password stays
 * behind a small link.
 */
export function AuthScreen({ initialMode, next }: { initialMode: Mode; next?: string }) {
  const router = useRouter();
  const token = useToken();
  const me = useMe();
  const [methods, setMethods] = useState<AuthMethods | null>(null);
  const [methodsFailed, setMethodsFailed] = useState(false);
  const [usePassword, setUsePassword] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dest = safeNext(next);
  const signedInUser = token && me.data && !me.data.user.isGuest ? me.data.user : null;

  useEffect(() => {
    api.authMethods().then(setMethods, () => setMethodsFailed(true));
  }, []);

  const done = (auth: AuthResponse) => {
    signIn(auth, auth.created === true);
    router.push(dest);
  };

  // Servers without the simple ways (or that can't say) get the password form.
  const simple = methods && (methods.google || methods.emailCode || methods.passkey);
  // This browser has a Melody passkey: only that, started right away, with the rest one tap away.
  const passkeyHere = useSyncExternalStore(noSubscribe, () => hasPasskeyHere() && passkeysSupported(), () => false);
  const [showAll, setShowAll] = useState(false);
  const quick = Boolean(methods?.passkey && passkeyHere && !showAll);
  const showPassword = usePassword || methodsFailed || (methods && !simple);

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
          <h1 className="text-[2.125rem] leading-[1.12] font-bold tracking-[-0.03em]">{initialMode === "signup" ? "Create your account" : "Sign in to Melody"}</h1>
          <p className="mt-2 text-muted">
            {initialMode === "signup" ? "Free, in a few seconds. Your songs, takes and voice stay with you on any device." : "New here? The same steps make your free account."}
          </p>

          {signedInUser && (
            <p className="mt-5 rounded-[14px] bg-card px-4 py-3 text-sm text-muted">
              You&apos;re already signed in as <span className="font-semibold text-fg">{signedInUser.email ?? signedInUser.displayName}</span>.{" "}
              <Link href={dest} className="text-accent hover:underline">
                Go to the app
              </Link>
            </p>
          )}

          {signedInUser ? (
            <Link href={dest} className="mt-6 inline-flex h-13 w-full items-center justify-center rounded-full bg-accent px-7 text-base font-semibold text-accent-ink hover:bg-accent/90">
              Go to the app
            </Link>
          ) : showPassword ? (
            <>
              <PasswordForm initialMode={initialMode} onDone={done} />
              {simple && (
                <button type="button" onClick={() => setUsePassword(false)} className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent hover:underline">
                  <ArrowLeft className="size-4" aria-hidden /> Other ways to sign in
                </button>
              )}
            </>
          ) : !methods ? (
            <div className="mt-7 space-y-3" aria-busy="true" aria-label="Loading">
              <div className="h-11 animate-pulse rounded-full bg-fg/[0.06]" />
              <div className="h-11 animate-pulse rounded-full bg-fg/[0.06]" />
              <div className="mt-6 h-13 animate-pulse rounded-[14px] bg-fg/[0.06]" />
            </div>
          ) : (
            <div className="mt-7">
              <div className="space-y-3">
                {methods.google && !quick && (
                  <GoogleButton
                    clientId={methods.google.clientId}
                    onCredential={async (credential) => {
                      setError(null);
                      try {
                        done(await api.googleSignIn(credential));
                      } catch (err) {
                        setError(err);
                      }
                    }}
                    onError={setError}
                  />
                )}
                {methods.passkey && <PasskeyButton onDone={done} onError={setError} quick={quick} />}
              </div>

              {error != null && <InlineError error={error} />}

              {methods.emailCode && !quick && (
                <>
                  {(methods.google || methods.passkey) && (
                    <div className="my-6 flex items-center gap-3 text-sm text-muted" aria-hidden>
                      <span className="h-px flex-1 bg-line" /> or use your email <span className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  <EmailCode onDone={done} />
                </>
              )}

              {quick ? (
                <button type="button" onClick={() => setShowAll(true)} className="mt-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-fg hover:underline">
                  Other ways to sign in
                </button>
              ) : (
                <button type="button" onClick={() => setUsePassword(true)} className="mt-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-fg hover:underline">
                  Use email and password
                </button>
              )}
            </div>
          )}

          <p className="mt-3 text-sm text-muted">
            No account needed to try it.{" "}
            <Link href="/app" className="inline-flex min-h-11 items-center font-medium text-accent hover:underline">
              Continue as guest
            </Link>
          </p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}

/** Email → 6-digit code → in. The same for a new account and a returning one. */
function EmailCode({ onDone }: { onDone: (auth: AuthResponse) => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const tried = useRef("");

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const send = async () => {
    setError(null);
    setLocalError(null);
    const em = email.trim().toLowerCase();
    if (!EMAIL_RE.test(em)) return setLocalError("Enter a valid email address.");
    setBusy(true);
    try {
      await api.startEmailCode(em);
      setEmail(em);
      setCode("");
      tried.current = "";
      setStep("code");
      setWait(RESEND_SECONDS);
      requestAnimationFrame(() => codeInput.current?.focus());
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value: string) => {
    if (!/^\d{6}$/.test(value) || tried.current === value) return;
    tried.current = value;
    setError(null);
    setBusy(true);
    try {
      onDone(await api.verifyEmailCode({ email, code: value }));
    } catch (err) {
      setError(err);
      setBusy(false);
      codeInput.current?.select();
    }
  };

  if (step === "email") {
    return (
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void send();
        }}
        noValidate
      >
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" required className={inputClass} />
        {localError && (
          <p className="mt-2 text-sm text-danger" role="alert">
            {localError}
          </p>
        )}
        {error != null && <InlineError error={error} />}
        <Button type="submit" size="lg" className="mt-4 w-full" disabled={busy}>
          {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Mail className="size-5" aria-hidden />}
          Email me a code
        </Button>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        tried.current = "";
        void verify(code);
      }}
      noValidate
    >
      <label htmlFor="code" className="text-sm font-medium">
        Enter the code we sent to <span className="font-semibold">{email}</span>
      </label>
      <input
        id="code"
        ref={codeInput}
        value={code}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 6);
          setCode(v);
          if (v.length === 6) void verify(v);
        }}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        placeholder="123456"
        className={`${inputClass} text-center text-2xl font-semibold tracking-[0.4em] tabular-nums placeholder:tracking-[0.4em]`}
      />
      <p className="mt-1.5 text-sm text-muted">It can take a minute to arrive. Check spam if you don&apos;t see it.</p>
      {error != null && <InlineError error={error} />}
      <Button type="submit" size="lg" className="mt-4 w-full" disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="size-5 animate-spin" aria-hidden />}
        Continue
      </Button>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4">
        <button
          type="button"
          onClick={() => {
            setStep("email");
            setError(null);
          }}
          className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg hover:underline"
        >
          Change email
        </button>
        <button type="button" onClick={() => void send()} disabled={busy || wait > 0} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline disabled:text-muted disabled:no-underline">
          {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
        </button>
      </div>
    </form>
  );
}

/**
 * Signs in with a passkey; with none for this site, offers to make one (a new account). `quick`: this
 * browser has one, so it is the only button, asked for as soon as the page opens, and making another is
 * never offered.
 */
function PasskeyButton({ onDone, onError, quick }: { onDone: (auth: AuthResponse) => void; onError: (err: unknown) => void; quick: boolean }) {
  // False on the server, then whether this browser has passkeys.
  const supported = useSyncExternalStore(noSubscribe, passkeysSupported, () => false);
  const [busy, setBusy] = useState<"in" | "new" | null>(null);
  const [offerNew, setOfferNew] = useState(false);
  const asked = useRef(false);
  const runRef = useRef<(what: "in" | "new") => Promise<void>>(async () => {});

  const run = async (what: "in" | "new") => {
    onError(null);
    setBusy(what);
    try {
      onDone(what === "in" ? await signInWithPasskey() : await createPasskeyAccount());
    } catch (err) {
      setBusy(null);
      if (what === "in" && !quick) setOfferNew(true);
      if (!passkeyCancelled(err)) onError(err);
    }
  };
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(() => {
    if (!quick || !supported || asked.current) return;
    // Straight to the fingerprint / face prompt. Browsers that want a tap first just leave the button.
    const t = setTimeout(() => {
      asked.current = true;
      void runRef.current("in");
    }, 0);
    return () => clearTimeout(t);
  }, [quick, supported]);
  if (!supported) return null;
  if (quick) {
    return (
      <Button size="lg" className="w-full" disabled={busy !== null} onClick={() => run("in")}>
        {busy === "in" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Fingerprint className="size-5" aria-hidden />}
        Sign in with your passkey
      </Button>
    );
  }

  return (
    <div>
      <Button variant="secondary" size="md" className="w-full" disabled={busy !== null} onClick={() => run("in")}>
        {busy === "in" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
        Continue with a passkey
      </Button>
      {offerNew && (
        <div className="mt-2 rounded-[14px] bg-card px-4 py-3 text-sm text-muted">
          No passkey for Melody on this device yet?{" "}
          <button type="button" disabled={busy !== null} onClick={() => run("new")} className="font-medium text-accent hover:underline">
            {busy === "new" ? "Making one…" : "Create one now"}
          </button>
          <span className="mt-1 block text-[13px]">It signs you in with your face, fingerprint or screen lock. No email or password.</span>
        </div>
      )}
    </div>
  );
}

/** The old way: email and a password, to sign in or make an account. */
function PasswordForm({ initialMode, onDone }: { initialMode: Mode; onDone: (auth: AuthResponse) => void }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLocalError(null);
    const em = email.trim();
    if (!EMAIL_RE.test(em)) return setLocalError("Enter a valid email address.");
    if (password.length < 8) return setLocalError("Your password needs at least 8 characters.");
    if (mode === "signup" && displayName.trim().length > 60) return setLocalError("Keep your name under 60 characters.");
    setBusy(true);
    try {
      const auth =
        mode === "signup"
          ? await api.signup({ email: em, password, ...(displayName.trim() ? { displayName: displayName.trim() } : {}) })
          : await api.login({ email: em, password });
      onDone({ ...auth, created: mode === "signup" });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setLocalError(null);
  };

  return (
    <>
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

      <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
        {mode === "signup" && (
          <div>
            <label htmlFor="displayName" className="text-sm font-medium">
              Your name <span className="font-normal text-muted">(optional)</span>
            </label>
            <input id="displayName" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} autoComplete="name" className={inputClass} />
          </div>
        )}
        <div>
          <label htmlFor="pw-email" className="text-sm font-medium">
            Email
          </label>
          <input id="pw-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required className={inputClass} />
        </div>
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

        {localError && (
          <p className="text-sm text-danger" role="alert">
            {localError}
          </p>
        )}
        {error != null && <InlineError error={error} />}

        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy && <Loader2 className="size-5 animate-spin" aria-hidden />}
          {mode === "signup" ? "Create account" : "Sign in"}
        </Button>
      </form>
    </>
  );
}
