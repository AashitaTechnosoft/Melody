"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { WebAuthnAbortService } from "@simplewebauthn/browser";
import { ArrowLeft, Fingerprint, Loader2, Smartphone } from "lucide-react";
import { API_URL, ApiError, api, errorMessage, isApiError, type AuthOptions, type AuthResponse } from "@/lib/api";
import { acceptSignIn } from "@/lib/data";
import { createPasskey, passkeyError, passkeysSupported, signInWithPasskey } from "@/lib/passkeys";
import { leaveForProvider, loadApple, signInWithApple, type RedirectProvider } from "@/lib/socialSignIn";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { AppleIcon, DiscordIcon, FacebookIcon, GoogleIcon, MicrosoftIcon } from "@/components/auth/ProviderIcons";
import { safeNext } from "@/lib/safeNext";
import { LogoMark } from "@/components/brand";
import { Button, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** The button (or field) an attempt started from: its spinner and its error show right there, and nowhere else. */
type Spot = "google" | "apple" | "phone" | RedirectProvider | "passkey" | "newPasskey" | "email" | "code" | "pin" | "setPin" | "test";

const ROW: { key: RedirectProvider; name: string; Icon: typeof DiscordIcon }[] = [
  { key: "discord", name: "Discord", Icon: DiscordIcon },
  { key: "facebook", name: "Facebook", Icon: FacebookIcon },
  { key: "microsoft", name: "Microsoft", Icon: MicrosoftIcon },
];

const inputClass =
  "mt-2 h-13 w-full rounded-[14px] border-[1.5px] bg-card px-4 text-base text-fg transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card focus:outline-none";

// Big, spaced digits. The extra left padding makes up for the letter-spacing after the last digit, so the code sits centred.
const codeInputClass =
  "mt-2 h-16 w-full rounded-[14px] border-[1.5px] bg-card pr-4 pl-[calc(1rem+0.5em)] text-center font-mono text-[1.75rem] font-semibold tracking-[0.5em] text-fg tabular-nums transition-colors placeholder:text-faint hover:bg-card-hover focus:border-accent focus:bg-card outline-none! read-only:opacity-60";

const providerClass =
  "rounded-full border border-line-strong bg-card font-semibold text-fg transition-colors hover:bg-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

const linkClass = "font-medium text-accent hover:underline disabled:pointer-events-none disabled:text-muted disabled:no-underline";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;
const CODE_LENGTH = 6;
const PIN_LENGTH = 6;
const RESEND_AFTER_MS = 30_000;

function Or({ label }: { label: string }) {
  return (
    <div className="my-5 flex items-center gap-3 text-sm text-muted" role="separator">
      <span className="h-px flex-1 bg-line" />
      {label}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/**
 * Every way to sign in, and the steps after picking one. The /signin page shows it whole; the popup
 * that opens over a public page ("dialog") starts with the providers only and keeps email and passkey
 * one tap away. The front page's "create" popup is shorter still: Google, then email or passkey.
 */
export function SignInPanel({
  next,
  variant,
  notice: above,
  onLeave,
}: {
  next?: string;
  variant: "page" | "dialog" | "create";
  /** Shown under the heading (who is already signed in). */
  notice?: ReactNode;
  /** Signed in and on the way to `next`: the popup closes itself here. */
  onLeave?: () => void;
}) {
  const router = useRouter();
  const t = useT("signin");
  const dialog = variant !== "page";
  const create = variant === "create";
  // The popup is the same colour as the fields, so there they need an edge to be seen.
  const edge = dialog ? "border-line-strong" : "border-transparent";
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [busy, setBusy] = useState<Spot | null>(null);
  const [error, setError] = useState<{ at: Spot; text: string } | null>(null);
  /** The popup's email-and-passkey step, or the phone number step. */
  const [view, setView] = useState<"providers" | "email" | "phone">("providers");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("+91");
  const [number, setNumber] = useState("");
  // The code step: set once a code is on its way, by email or SMS.
  const [sent, setSent] = useState<{ by: "email" | "phone"; target: string; to: string; minutes: number; at: number; again: boolean } | null>(null);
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
  const numberRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const dest = safeNext(next);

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
    // Back from a provider's page with the page as it was left: nothing is under way any more.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      live = false;
      window.removeEventListener("pageshow", onShow);
      WebAuthnAbortService.cancelCeremony();
    };
  }, []);

  // Apple's script has to be there before the click, or the browser may block its popup.
  useEffect(() => {
    if (!create && options?.apple) loadApple().catch(() => {});
  }, [create, options]);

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

  const goOn = () => {
    onLeave?.();
    router.push(dest);
  };

  /** Signed in: on to the app; after an email code, first the set-MPIN step. */
  const finish = (auth: AuthResponse) => {
    acceptSignIn(auth);
    if (auth.setPin) {
      setBusy(null);
      setNewPinFor(auth.user.email ?? sent?.target ?? "");
      setNewPin("");
      setNewPin2("");
      setSent(null);
      setPinFor(null);
      setNotice(null);
      return;
    }
    goOn();
  };

  const notSetUp = (at: Spot, name: string) => fail(at, t("notSetUp", { provider: name }));
  /** The server's own words when it refused; else only that it didn't finish. */
  const unfinished = (err: unknown) => (err instanceof ApiError ? errorMessage(err) : t("unfinished"));

  const withGoogle = (credential: string) => run("google", () => api.google(credential), finish);

  const withApple = () => {
    const apple = options?.apple;
    if (!apple) return notSetUp("apple", "Apple");
    void run(
      "apple",
      async () => {
        const who = await signInWithApple(apple.clientId);
        return who ? api.apple(who) : null;
      },
      (auth) => (auth ? finish(auth) : setBusy(null)),
      unfinished,
    );
  };

  const withProvider = (provider: RedirectProvider, name: string) => {
    const set = options?.[provider];
    if (!set) return notSetUp(provider, name);
    // The page goes away: the spinner stays until it has.
    void run(provider, () => leaveForProvider(provider, set.clientId, dest), () => {}, unfinished);
  };

  const withPhone = () => {
    if (!options?.phone) return fail("phone", t("phoneNotSetUp"));
    stop();
    setError(null);
    setView("phone");
  };

  /** For work on this computer only (`next dev`): into one fixed test account, with no provider set up. */
  const testSignIn = () =>
    run(
      "test",
      async () => {
        const account = { email: "test@melody.local", password: "melody-local-test" };
        const post = (path: string, body: object) => fetch(`${API_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        let res = await post("/api/auth/login", account);
        if (res.status === 401) res = await post("/api/auth/signup", { ...account, displayName: "Test" });
        if (!res.ok) throw new Error(`Test sign-in failed (${res.status})`);
        return (await res.json()) as AuthResponse;
      },
      finish,
    );

  const passkeySignIn = () => run("passkey", signInWithPasskey, finish, (err) => passkeyError(err, t("noPasskeyUsed")));

  const passkeySignUp = () =>
    run(
      "newPasskey",
      async () => {
        const r = await createPasskey();
        if (!("token" in r)) throw new Error("no session");
        return r;
      },
      finish,
      (err) => passkeyError(err, t("noPasskeyMade")),
    );

  /** Sends a code by email or SMS: the first one from the form, or a new one from the code step. */
  const sendCode = (by: "email" | "phone", target: string, again: boolean) =>
    run(
      by,
      () => (by === "phone" ? api.phoneStart(target) : api.emailStart(target)),
      (r) => {
        setBusy(null);
        const at = Date.now();
        setNow(at);
        setSent({ by, target, to: r.sentTo || target, minutes: r.expiresInMinutes, at, again });
        setPinFor(null);
        setCode("");
        if (again) codeRef.current?.focus();
      },
      // Codes off, or a server too old to have them: say so plainly, and point to the other ways.
      (err) => (by === "email" && (isApiError(err, "email_code_off") || isApiError(err, "not_found")) ? t("codesOff") : errorMessage(err)),
    );

  const startEmail = (e: FormEvent) => {
    e.preventDefault();
    const em = email.trim();
    if (!EMAIL_RE.test(em)) return fail("email", t("badEmail"));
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
        if (r.method === "code") return void sendCode("email", em, false);
        setBusy(null);
        setPinCode("");
        setPinFor(em);
      },
    );
  };

  const startPhone = (e: FormEvent) => {
    e.preventDefault();
    const typed = number.replace(/[\s().-]/g, "");
    // A number typed with its +code is taken as it is; else the code box goes in front, without a leading 0.
    const phone = typed.startsWith("+") ? typed : `+${country.replace(/\D/g, "")}${typed.replace(/^0+/, "")}`;
    if (!PHONE_RE.test(phone)) return fail("phone", t("badPhone"));
    setNotice(null);
    void sendCode("phone", phone, false);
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
        if (r.auth) return finish(r.auth);
        setNotice(r.locked);
        void sendCode("email", em, false);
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
    if (newPin.length !== PIN_LENGTH) return fail("setPin", t("sixDigits"));
    if (newPin !== newPin2) return fail("setPin", t("pinsDiffer"));
    void run("setPin", () => api.setPin(newPin), goOn);
  };

  const digitsOnly = (raw: string) => raw.replace(/\D/g, "").slice(0, PIN_LENGTH);

  const verify = (digits: string) => {
    if (!sent) return;
    const { by, target } = sent;
    void run(
      "code",
      () => (by === "phone" ? api.phoneVerify({ phone: target, code: digits }) : api.emailVerify({ email: target, code: digits })),
      finish,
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
    if (error && (error.at === "code" || error.at === sent?.by)) setError(null);
    if (digits.length === CODE_LENGTH && digits !== code) verify(digits);
  };

  /** Back to the email or phone field. */
  const changeTarget = () => {
    const by = sent?.by;
    stop();
    setError(null);
    setSent(null);
    setCode("");
    setPinFor(null);
    setPinCode("");
    setNotice(null);
    requestAnimationFrame(() => (by === "phone" ? numberRef : emailRef).current?.focus());
  };

  const backToProviders = () => {
    stop();
    setError(null);
    setView("providers");
  };

  const errorAt = (...spots: Spot[]) =>
    error && spots.includes(error.at) ? (
      <p className="mt-2 text-sm text-danger" role="alert">
        {error.text}
      </p>
    ) : null;

  const spinner = (spot: Spot, icon: ReactNode) => (busy === spot ? <Loader2 className="size-5 shrink-0 animate-spin" aria-hidden /> : icon);
  const wide = cx(providerClass, "flex w-full items-center justify-center gap-2.5 px-4", create ? "h-10 !rounded-lg !border-transparent !bg-card-hover text-[13px] hover:brightness-125" : "h-11 text-[15px]");

  const providers = (
    <div className={create ? "space-y-2" : "space-y-2.5"}>
      {process.env.NODE_ENV === "development" && (
        <div>
          <button type="button" className={cx(wide, "!border !border-dashed !border-accent")} onClick={testSignIn}>
            {spinner("test", <Fingerprint className="size-5 shrink-0" aria-hidden />)}
            Test sign in (local only)
          </button>
          {errorAt("test")}
        </div>
      )}
      <div>
        {google ? (
          <div className={busy === "google" ? "pointer-events-none opacity-60" : undefined}>
            <GoogleButton clientId={google.clientId} mode="login" shape={create ? "rectangular" : "pill"} onCredential={withGoogle} onError={(text) => setError({ at: "google", text })} />
          </div>
        ) : (
          <button type="button" className={wide} disabled={!options} onClick={() => notSetUp("google", "Google")}>
            <GoogleIcon className="size-5 shrink-0" />
            {t("continueWith", { provider: "Google" })}
          </button>
        )}
        {errorAt("google")}
      </div>
      {!create && (
        <>
          <div>
            <button type="button" className={wide} disabled={!options} onClick={withApple}>
              {spinner("apple", <AppleIcon className="size-5 shrink-0" />)}
              {t("continueWith", { provider: "Apple" })}
            </button>
            {errorAt("apple")}
          </div>
          <div>
            <button type="button" className={wide} disabled={!options} onClick={withPhone}>
              <Smartphone className="size-5 shrink-0" aria-hidden />
              {t("continueWithPhone")}
            </button>
            {view === "providers" && errorAt("phone")}
          </div>
          <Or label={t("or")} />
          <div>
            <div className="grid grid-cols-3 gap-2.5">
              {ROW.map(({ key, name, Icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-label={t("continueWith", { provider: name })}
                  className={cx(providerClass, "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 !rounded-[18px] px-1 py-2 text-xs")}
                  disabled={!options || busy === key}
                  onClick={() => withProvider(key, name)}
                >
                  {spinner(key, <Icon className="size-5 shrink-0" />)}
                  {name}
                </button>
              ))}
            </div>
            {errorAt("discord", "facebook", "microsoft")}
          </div>
        </>
      )}
    </div>
  );

  const passkeys = passkeysOn && (
    <div>
      <Button variant="secondary" className="w-full" onClick={passkeySignIn} disabled={busy === "passkey"}>
        {spinner("passkey", <Fingerprint className="size-5" aria-hidden />)}
        {t("usePasskey")}
      </Button>
      {errorAt("passkey")}
      <p className="mt-3 text-center text-sm text-muted">
        {t("newHere")}{" "}
        <button type="button" onClick={passkeySignUp} disabled={busy === "newPasskey"} className={cx(linkClass, "-my-2 inline-flex items-center gap-1.5 py-2")}>
          {busy === "newPasskey" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          {t("createWithFinger")}
        </button>
      </p>
      {errorAt("newPasskey")}
      {(busy === "passkey" || busy === "newPasskey") && (
        <p className="mt-2 text-center text-sm text-muted">
          {t("waitingDevice")}{" "}
          <button type="button" onClick={stop} className={cx(linkClass, "-my-2 py-2")}>
            {t("cancel")}
          </button>
        </p>
      )}
    </div>
  );

  const emailForm = (
    <form onSubmit={startEmail} className="space-y-4" noValidate>
      <div>
        <label htmlFor="email" className="text-sm font-medium">
          {t("emailLabel")}
        </label>
        <input
          id="email"
          ref={emailRef}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          inputMode="email"
          autoFocus={dialog}
          required
          aria-invalid={error?.at === "email" || undefined}
          className={cx(inputClass, edge)}
        />
        {errorAt("email")}
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={busy === "email"}>
        {busy === "email" && <Loader2 className="size-5 animate-spin" aria-hidden />}
        {t("continueBtn")}
      </Button>
    </form>
  );

  const back = (
    <button type="button" onClick={backToProviders} className={cx(linkClass, "mx-auto mt-5 flex min-h-11 items-center gap-1.5 text-sm")}>
      <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
      {t("otherWays")}
    </button>
  );

  const step = newPinFor != null ? "setPin" : sent ? "code" : pinFor ? "pin" : view;
  const welcome = dialog && step === "providers";
  const Heading = dialog ? "h2" : "h1";

  return (
    <div>
      {welcome && !create && (
        <div className="mb-4 flex justify-center">
          <LogoMark className="size-10" />
        </div>
      )}
      <Heading
        id="signin-title"
        className={cx("font-bold tracking-[-0.03em]", create && welcome ? "text-[1.1875rem] leading-[1.3]" : dialog ? "text-[1.625rem] leading-[1.2]" : "text-[2.125rem] leading-[1.12]", welcome && "text-center", dialog && !welcome && "pe-10")}
      >
        {step === "setPin"
          ? t("setPinTitle")
          : step === "code"
            ? t(sent?.by === "phone" ? "phoneCodeTitle" : "codeTitle")
            : step === "pin"
              ? t("pinTitle")
              : step === "phone"
                ? t("phoneTitle")
                : welcome
                  ? t(create ? "createTitle" : "welcome")
                  : t("title")}
      </Heading>
      <p className={cx("mt-2 text-muted", welcome && (create ? "text-center text-xs" : "text-center text-sm"))}>
        {t(step === "setPin" ? "setPinSub" : step === "code" ? "codeSub" : step === "pin" ? "pinSub" : step === "phone" ? "phoneSub" : create && welcome ? "createSub" : "sub")}
      </p>

      {newPinFor == null && above}

      {step === "setPin" ? (
        /* The set-MPIN step, right after an email code */
        <form className="mt-7 space-y-4" noValidate onSubmit={saveNewPin}>
          {/* For password managers: whose MPIN this is. */}
          <input type="email" name="username" autoComplete="username" value={newPinFor ?? ""} readOnly hidden />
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
              className={cx(codeInputClass, edge)}
            />
          </div>
          <div>
            <label htmlFor="new-pin-2" className="text-sm font-medium">
              {t("pinAgain")}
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
              className={cx(codeInputClass, edge)}
            />
          </div>
          <div>
            <Button type="submit" size="lg" className="w-full" disabled={busy === "setPin"}>
              {busy === "setPin" && <Loader2 className="size-5 animate-spin" aria-hidden />}
              {t("savePin")}
            </Button>
            {errorAt("setPin")}
          </div>
        </form>
      ) : step === "code" && sent ? (
        /* The code step */
        <div className="mt-7">
          {notice && (
            <p className="mb-4 rounded-[14px] bg-card px-4 py-3 text-sm text-fg" role="status">
              {notice}
            </p>
          )}
          <p className="text-muted">{t("sentTo")}</p>
          <p className="mt-0.5">
            <span className="font-semibold [overflow-wrap:anywhere] text-fg">{sent.to}</span>{" "}
            <button type="button" onClick={changeTarget} className={cx(linkClass, "-my-2 ml-1 py-2 text-sm")}>
              {t("change")}
            </button>
          </p>

          <form
            className="mt-6"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === CODE_LENGTH) verify(code);
              else fail("code", t(sent.by === "phone" ? "allDigitsSms" : "allDigits"));
            }}
          >
            <label htmlFor="code" className="text-sm font-medium">
              {t("codeLabel")}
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
              className={cx(codeInputClass, edge)}
            />
            <div id="code-status" aria-live="polite">
              {busy === "code" ? (
                <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  {t("checking")}
                </p>
              ) : error && (error.at === "code" || error.at === sent.by) ? (
                errorAt("code", sent.by)
              ) : (
                <p className="mt-2 text-sm text-muted">
                  {sent.again ? `${t("newCodeSent")} ` : ""}
                  {t("worksFor", { minutes: sent.minutes })}
                </p>
              )}
            </div>
          </form>

          <div className="mt-8 text-sm">
            <p className="text-muted">{t(sent.by === "phone" ? "noSms" : "noCode")}</p>
            <button type="button" onClick={() => void sendCode(sent.by, sent.target, true)} disabled={cooling || busy === sent.by} className={cx(linkClass, "inline-flex min-h-11 items-center gap-1.5")}>
              {busy === sent.by && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {cooling ? t("sendNewIn", { seconds: waitSec }) : t("sendNew")}
            </button>
          </div>
        </div>
      ) : step === "pin" && pinFor ? (
        /* The MPIN step */
        <div className="mt-7">
          <p className="text-muted">{t("pinFor")}</p>
          <p className="mt-0.5">
            <span className="font-semibold [overflow-wrap:anywhere] text-fg">{pinFor}</span>{" "}
            <button type="button" onClick={changeTarget} className={cx(linkClass, "-my-2 ml-1 py-2 text-sm")}>
              {t("change")}
            </button>
          </p>

          <form
            className="mt-6"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (pinCode.length === PIN_LENGTH) verifyPin(pinCode);
              else fail("pin", t("pinAllDigits"));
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
              className={cx(codeInputClass, edge)}
            />
            <div id="pin-status" aria-live="polite">
              {busy === "pin" ? (
                <p className="mt-2 flex items-center gap-2 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  {t("pinChecking")}
                </p>
              ) : (
                errorAt("pin", "email")
              )}
            </div>
          </form>

          <div className="mt-8 text-sm">
            <p className="text-muted">{t("forgotPin")}</p>
            <button type="button" onClick={() => void sendCode("email", pinFor, false)} disabled={busy === "email"} className={cx(linkClass, "inline-flex min-h-11 items-center gap-1.5")}>
              {busy === "email" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {t("emailMe")}
            </button>
          </div>
        </div>
      ) : step === "phone" ? (
        /* The phone number step */
        <div className="mt-7">
          <form onSubmit={startPhone} className="space-y-4" noValidate>
            <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2.5">
              <div>
                <label htmlFor="country" className="text-sm font-medium">
                  {t("countryLabel")}
                </label>
                <input id="country" type="tel" value={country} onChange={(e) => setCountry(e.target.value)} autoComplete="tel-country-code" maxLength={5} className={cx(inputClass, edge, "text-center")} />
              </div>
              <div>
                <label htmlFor="phone" className="text-sm font-medium">
                  {t("phoneLabel")}
                </label>
                <input
                  id="phone"
                  ref={numberRef}
                  type="tel"
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  autoComplete="tel-national"
                  autoFocus
                  aria-invalid={error?.at === "phone" || undefined}
                  className={cx(inputClass, edge)}
                />
              </div>
            </div>
            {errorAt("phone")}
            <Button type="submit" size="lg" className="w-full" disabled={busy === "phone"}>
              {busy === "phone" && <Loader2 className="size-5 animate-spin" aria-hidden />}
              {t("sendSms")}
            </Button>
          </form>
          {back}
        </div>
      ) : step === "email" ? (
        /* The popup's email and passkey step */
        <div className="mt-6">
          {passkeys}
          {passkeys && <Or label={t("orEmail")} />}
          {emailForm}
          {back}
        </div>
      ) : dialog ? (
        <div className={create ? "mt-5" : "mt-6"}>
          {providers}
          <button
            type="button"
            onClick={() => {
              stop();
              setError(null);
              setView("email");
            }}
            className={cx(linkClass, "mx-auto flex items-center", create ? "mt-1 min-h-9 text-xs !text-muted" : "mt-3 min-h-11 text-sm")}
          >
            {t("emailOrPasskey")}
          </button>
        </div>
      ) : (
        <div className="mt-7">
          {providers}
          <Or label={t("orEmail")} />
          {emailForm}
          {passkeys && <div className="mt-6">{passkeys}</div>}
        </div>
      )}
    </div>
  );
}
