/**
 * Simple sign-in next to email + password: Google, passkeys and a code emailed to the user. Each one
 * signs in to the account with that email (or Google account, or passkey) or makes one; a device guest
 * that signs up this way becomes the account, keeping what it made. Every sign-up and sign-in is
 * counted in auth_events, for GET /api/admin/auth-stats.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import nodemailer from 'nodemailer';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { HttpError } from './errors.ts';
import { EmailTakenError, GUEST_USER_ID } from './repo.ts';
import type { AuthEventKind, AuthMethod, NewAccount, Repo, User } from './repo.ts';

// ---------- config ----------

/** Sends the sign-in code email. */
export interface Mailer {
  send(msg: { to: string; subject: string; text: string; html: string }): Promise<void>;
}

/** What Google says about whoever signed in (a verified ID token). */
export interface GoogleIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}
export type GoogleVerifier = (credential: string) => Promise<GoogleIdentity>;

export interface SignInConfig {
  /** Google sign-in: the OAuth client ids whose ID tokens are accepted; the first is the web one. */
  google?: { clientIds: string[]; verify?: GoogleVerifier };
  /** Unset: no emailed codes. */
  mailer?: Mailer;
  /** Passkeys: the site's domain (rpId) and the page origins allowed to use them. */
  passkey?: { rpId: string; rpName: string; origins: string[] };
  /** Who may open the admin page (lowercase emails). */
  adminEmails: string[];
}

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * From the environment:
 * - GOOGLE_CLIENT_IDS: comma-separated OAuth client ids, the web one first (Android and iOS ones after).
 * - Email codes: RESEND_API_KEY, or SMTP_URL (smtps://user:pass@host:465), with EMAIL_FROM
 *   ("Melody <hello@aashita.ai>"). Without them, a local server prints codes to its log instead.
 * - Passkeys: WEBAUTHN_RP_ID (default: PUBLIC_BASE_URL's host) and WEBAUTHN_ORIGINS (default: that
 *   origin; on localhost also the web dev servers). PASSKEYS=0 turns them off.
 * - ADMIN_EMAILS: comma-separated, who may see the sign-up counts.
 */
export function loadSignInConfig(env: NodeJS.ProcessEnv = process.env, opts: { publicBaseUrl: string; publicServer: boolean }): SignInConfig {
  const clientIds = list(env.GOOGLE_CLIENT_IDS);
  const from = env.EMAIL_FROM || 'Melody <no-reply@aashita.ai>';
  let mailer: Mailer | undefined;
  if (env.RESEND_API_KEY) mailer = resendMailer(env.RESEND_API_KEY, from);
  else if (env.SMTP_URL) mailer = smtpMailer(env.SMTP_URL, from);
  else if (!opts.publicServer) mailer = logMailer();
  const base = new URL(opts.publicBaseUrl);
  const local = base.hostname === 'localhost' || base.hostname === '127.0.0.1';
  const origins = list(env.WEBAUTHN_ORIGINS);
  const passkey =
    env.PASSKEYS === '0'
      ? undefined
      : {
          rpId: env.WEBAUTHN_RP_ID || (local ? 'localhost' : base.hostname),
          rpName: 'Melody',
          origins: origins.length ? origins : local ? ['http://localhost:3001', 'http://localhost:3000', base.origin] : [base.origin],
        };
  return {
    google: clientIds.length ? { clientIds } : undefined,
    mailer,
    passkey,
    adminEmails: list(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
  };
}

function resendMailer(apiKey: string, from: string): Mailer {
  return {
    async send(msg) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, ...msg }),
      });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

function smtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return {
    async send(msg) {
      await transport.sendMail({ from, ...msg });
    },
  };
}

/** Local servers without a mail service: the code goes to the server's log. */
function logMailer(): Mailer {
  return {
    async send(msg) {
      console.log(`[mail] to ${msg.to}: ${msg.subject}`);
    },
  };
}

/** Checks a Google ID token's signature, issuer, audience and expiry against Google's published keys. */
export function googleVerifier(clientIds: string[]): GoogleVerifier {
  const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  return async (credential) => {
    const { payload } = await jwtVerify(credential, keys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientIds });
    if (typeof payload.sub !== 'string') throw new Error('No subject in the Google token.');
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
      emailVerified: payload.email_verified === true || payload.email_verified === 'true',
      name: typeof payload.name === 'string' ? payload.name : null,
    };
  };
}

// ---------- routes ----------

const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;
/** Codes sent to one email per hour. */
const CODES_PER_EMAIL = 5;
const CHALLENGE_MS = 5 * 60_000;

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254));
const name = z.string().trim().min(1).max(60).optional();
const GoogleBody = z.object({ credential: z.string().min(20).max(5000) });
const EmailStartBody = z.object({ email });
const EmailVerifyBody = z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.'), displayName: name });
const PasskeyRegisterOptionsBody = z.object({ displayName: name });
// The browser's answer is checked by @simplewebauthn/server; only its outline is checked here.
const credential = z.object({ id: z.string().max(1500), rawId: z.string().max(1500), type: z.literal('public-key'), response: z.record(z.string(), z.unknown()) }).passthrough();
const PasskeyVerifyBody = z.object({ challengeId: z.string().max(100), response: credential, displayName: name });

export interface SignInContext {
  repo: Repo;
  config: SignInConfig;
  /** The caller's user id (GUEST_USER_ID without a token). */
  uid: (c: Context) => string;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  limitPerAddress: (c: Context, what: string, max: number) => Promise<void>;
  /** A new session for the user, as POST /api/auth/* answer it. */
  startSession: (user: User) => Promise<{ token: string; user: unknown }>;
  now: () => Date;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const codeHash = (address: string, code: string) => sha256(`${address}:${code}`);

/** "Asha" from asha.k@example.com, when no name was given. */
const nameFromEmail = (address: string) => {
  const local = address.split('@')[0].replace(/[._\-+0-9]+/g, ' ').trim();
  return local ? local.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase()).slice(0, 60) : 'Singer';
};

export function signInRoutes(app: Hono<any>, ctx: SignInContext) {
  const { repo, config } = ctx;

  /** The session answer, counted; `created` tells the client a new account was made (from its guest, if it sent one). */
  const finish = async (c: Context, user: User, kind: AuthEventKind, method: AuthMethod) => {
    await repo.recordAuthEvent(user.id, kind, method);
    return c.json({ ...(await ctx.startSession(user)), created: kind === 'signup' }, kind === 'signup' ? 201 : 200);
  };

  /** A new account: the caller's device guest becomes it (keeping what it made), else a fresh one. */
  const newAccount = async (c: Context, input: NewAccount) => {
    const caller = ctx.uid(c);
    const upgraded = caller !== GUEST_USER_ID ? await repo.upgradeGuest(caller, input) : undefined;
    return upgraded ?? (await repo.createUser(input));
  };

  /** Signs in to the account with this proven email, or makes one. */
  const byVerifiedEmail = async (c: Context, address: string, method: AuthMethod, input: { displayName?: string; googleSub?: string }) => {
    const found = await repo.getUserByEmail(address);
    if (found) {
      await repo.markEmailVerified(found.id);
      if (input.googleSub) await repo.linkGoogle(found.id, input.googleSub);
      const { passwordHash: _, ...user } = found;
      return finish(c, user, 'signin', method);
    }
    try {
      const user = await newAccount(c, { email: address, passwordHash: null, displayName: input.displayName || nameFromEmail(address), emailVerified: true, googleSub: input.googleSub });
      return finish(c, user, 'signup', method);
    } catch (err) {
      // Made a moment ago by another request: sign in to it instead.
      if (!(err instanceof EmailTakenError)) throw err;
      const again = await repo.getUserByEmail(address);
      if (!again) throw err;
      const { passwordHash: _, ...user } = again;
      return finish(c, user, 'signin', method);
    }
  };

  /** Which ways in this server offers (the sign-in page shows only these). */
  app.get('/api/auth/methods', (c) =>
    c.json({
      password: true,
      google: config.google ? { clientId: config.google.clientIds[0] } : null,
      emailCode: Boolean(config.mailer),
      passkey: Boolean(config.passkey),
    }),
  );

  // ---------- Google ----------

  const verifyGoogle = config.google ? (config.google.verify ?? googleVerifier(config.google.clientIds)) : undefined;
  app.post('/api/auth/google', async (c) => {
    if (!verifyGoogle) throw new HttpError(404, 'google_off', 'Google sign-in is not set up on this server.');
    const { credential: token } = await ctx.body(c, GoogleBody);
    await ctx.limitPerAddress(c, 'google', 60);
    const who = await verifyGoogle(token).catch(() => {
      throw new HttpError(401, 'google_invalid', 'Google sign-in didn’t go through. Please try again.');
    });
    const linked = await repo.getUserByGoogleSub(who.sub);
    if (linked) return finish(c, linked, 'signin', 'google');
    if (!who.email || !who.emailVerified) throw new HttpError(401, 'google_no_email', 'Your Google account has no verified email. Try another way to sign in.');
    return byVerifiedEmail(c, who.email, 'google', { displayName: who.name?.trim().slice(0, 60) || undefined, googleSub: who.sub });
  });

  // ---------- emailed code ----------

  app.post('/api/auth/email/start', async (c) => {
    if (!config.mailer) throw new HttpError(404, 'email_code_off', 'Sign-in by email code is not set up on this server.');
    const { email: address } = await ctx.body(c, EmailStartBody);
    await ctx.limitPerAddress(c, 'email-code', 20);
    if ((await repo.countUse(`email-code:${sha256(address)}`, 3_600_000)) > CODES_PER_EMAIL) {
      throw new HttpError(429, 'too_many_requests', 'Too many codes for this email. Please try again in an hour.');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await repo.saveEmailCode(address, codeHash(address, code), new Date(ctx.now().getTime() + CODE_MINUTES * 60_000));
    try {
      await config.mailer.send({
        to: address,
        subject: `${code} is your Melody code`,
        text: `Your Melody sign-in code is ${code}\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`,
        html: `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#111"><p>Your Melody sign-in code is</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${code}</p><p style="color:#555">It works for ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p></div>`,
      });
    } catch (err) {
      console.warn('[mail] sign-in code not sent:', err instanceof Error ? err.message : err);
      throw new HttpError(502, 'email_not_sent', 'We couldn’t send the email just now. Please try again, or sign in another way.');
    }
    return c.json({ sentTo: address, expiresInMinutes: CODE_MINUTES });
  });

  app.post('/api/auth/email/verify', async (c) => {
    if (!config.mailer) throw new HttpError(404, 'email_code_off', 'Sign-in by email code is not set up on this server.');
    const b = await ctx.body(c, EmailVerifyBody);
    await ctx.limitPerAddress(c, 'email-verify', 60);
    if (!(await repo.useEmailCode(b.email, codeHash(b.email, b.code), CODE_ATTEMPTS))) {
      throw new HttpError(401, 'code_invalid', 'That code is wrong or has expired. Check the email, or send a new code.');
    }
    return byVerifiedEmail(c, b.email, 'email_code', { displayName: b.displayName });
  });

  // ---------- passkeys ----------

  const passkey = config.passkey;
  const needPasskeys = () => {
    if (!passkey) throw new HttpError(404, 'passkey_off', 'Passkeys are not set up on this server.');
    return passkey;
  };
  /** A signed-in account adding a passkey; null for a guest or no token (a new account). */
  const accountOf = async (c: Context) => {
    const user = await repo.getUser(ctx.uid(c));
    return user && !user.isGuest ? user : null;
  };

  /** Options for making a passkey: for the signed-in account, else for a new account. */
  app.post('/api/auth/passkey/register/options', async (c) => {
    const pk = needPasskeys();
    const b = await ctx.body(c, PasskeyRegisterOptionsBody);
    await ctx.limitPerAddress(c, 'passkey', 60);
    const account = await accountOf(c);
    const existing = account ? await repo.listPasskeys(account.id) : [];
    const label = account ? (account.email ?? account.displayName) : (b.displayName ?? 'Melody singer');
    const options = await generateRegistrationOptions({
      rpName: pk.rpName,
      rpID: pk.rpId,
      userName: label,
      userDisplayName: account?.displayName ?? b.displayName ?? label,
      attestationType: 'none',
      excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    const challengeId = randomBytes(16).toString('base64url');
    await repo.saveChallenge(challengeId, options.challenge, account?.id ?? null, new Date(ctx.now().getTime() + CHALLENGE_MS));
    return c.json({ challengeId, options });
  });

  app.post('/api/auth/passkey/register/verify', async (c) => {
    const pk = needPasskeys();
    const b = await ctx.body(c, PasskeyVerifyBody);
    await ctx.limitPerAddress(c, 'passkey', 60);
    const challenge = await repo.takeChallenge(b.challengeId);
    if (!challenge) throw new HttpError(400, 'challenge_expired', 'That took too long. Please try again.');
    const account = await accountOf(c);
    if ((challenge.userId ?? null) !== (account?.id ?? null)) throw new HttpError(400, 'challenge_mismatch', 'Please try again.');
    const out = await verifyRegistrationResponse({
      response: b.response as unknown as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: pk.origins,
      expectedRPID: pk.rpId,
      requireUserVerification: false,
    }).catch(() => ({ verified: false as const }));
    if (!out.verified) throw new HttpError(400, 'passkey_invalid', 'The passkey couldn’t be saved. Please try again.');
    const cred = out.registrationInfo.credential;
    const save = (userId: string) => repo.addPasskey({ id: cred.id, userId, publicKey: cred.publicKey, counter: cred.counter, transports: cred.transports ?? [] });
    if (account) {
      await save(account.id);
      return c.json({ added: true }, 201);
    }
    const user = await newAccount(c, { email: null, passwordHash: null, displayName: b.displayName ?? 'Singer' });
    await save(user.id);
    return finish(c, user, 'signup', 'passkey');
  });

  /** Options for signing in with any passkey made for this site (the browser lists them). */
  app.post('/api/auth/passkey/login/options', async (c) => {
    const pk = needPasskeys();
    await ctx.limitPerAddress(c, 'passkey', 60);
    const options = await generateAuthenticationOptions({ rpID: pk.rpId, userVerification: 'preferred' });
    const challengeId = randomBytes(16).toString('base64url');
    await repo.saveChallenge(challengeId, options.challenge, null, new Date(ctx.now().getTime() + CHALLENGE_MS));
    return c.json({ challengeId, options });
  });

  app.post('/api/auth/passkey/login/verify', async (c) => {
    const pk = needPasskeys();
    const b = await ctx.body(c, PasskeyVerifyBody);
    await ctx.limitPerAddress(c, 'passkey', 60);
    const challenge = await repo.takeChallenge(b.challengeId);
    if (!challenge || challenge.userId) throw new HttpError(400, 'challenge_expired', 'That took too long. Please try again.');
    const stored = await repo.getPasskey(b.response.id);
    const unknown = new HttpError(401, 'passkey_unknown', 'That passkey isn’t linked to a Melody account. Sign in another way, then add it.');
    if (!stored) throw unknown;
    const out = await verifyAuthenticationResponse({
      response: b.response as unknown as AuthenticationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: pk.origins,
      expectedRPID: pk.rpId,
      credential: { id: stored.id, publicKey: new Uint8Array(stored.publicKey), counter: stored.counter, transports: stored.transports },
      requireUserVerification: false,
    }).catch(() => ({ verified: false, authenticationInfo: undefined }));
    if (!out.verified || !out.authenticationInfo) throw unknown;
    await repo.usePasskey(stored.id, out.authenticationInfo.newCounter);
    const user = await repo.getUser(stored.userId);
    if (!user) throw unknown;
    return finish(c, user, 'signin', 'passkey');
  });

  /** The signed-in account's passkeys (Settings), without their keys. */
  app.get('/api/auth/passkeys', async (c) => {
    const account = await accountOf(c);
    if (!account) throw new HttpError(403, 'sign_in_required', 'Sign in to see your passkeys.');
    const keys = await repo.listPasskeys(account.id);
    return c.json(keys.map((p) => ({ id: p.id, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })));
  });

  app.delete('/api/auth/passkeys/:id', async (c) => {
    const account = await accountOf(c);
    if (!account) throw new HttpError(403, 'sign_in_required', 'Sign in to remove a passkey.');
    // The last way into an account with no email can't be removed.
    const keys = await repo.listPasskeys(account.id);
    if (!account.email && keys.length <= 1 && keys.some((p) => p.id === c.req.param('id'))) {
      throw new HttpError(409, 'last_passkey', 'This passkey is the only way into your account. Add another one first.');
    }
    if (!(await repo.deletePasskey(account.id, c.req.param('id')))) throw new HttpError(404, 'not_found', 'No such passkey.');
    return c.body(null, 204);
  });

  // ---------- admin ----------

  /** Sign-ups and sign-ins: all-time totals and the last `days` days (India time), for ADMIN_EMAILS. */
  app.get('/api/admin/auth-stats', async (c) => {
    if (!(await isAdmin(repo, config, ctx.uid(c)))) throw new HttpError(403, 'not_admin', 'Only admins can see this.');
    const days = Math.min(365, Math.max(1, Number(c.req.query('days')) || 30));
    const timeZone = 'Asia/Kolkata';
    const since = startOfDayIn(timeZone, new Date(ctx.now().getTime() - (days - 1) * 86_400_000));
    return c.json({ timeZone, since: since.toISOString(), ...(await repo.authStats(since, timeZone)) });
  });
}

/** In ADMIN_EMAILS with an email proven by Google or a code (anyone can sign up with a password and any email). */
export async function isAdmin(repo: Repo, config: SignInConfig, userId: string): Promise<boolean> {
  const user = await repo.getUser(userId);
  if (!user?.email || user.isGuest || !config.adminEmails.some((e) => safeEqual(e, user.email!.toLowerCase()))) return false;
  return Boolean((await repo.getUserByEmail(user.email))?.emailVerified);
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Midnight of `at`'s day in the time zone. */
function startOfDayIn(timeZone: string, at: Date): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const utcMidnight = new Date(`${day}T00:00:00Z`);
  const shown = new Date(utcMidnight.toLocaleString('en-US', { timeZone }));
  const utcShown = new Date(utcMidnight.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(utcMidnight.getTime() - (shown.getTime() - utcShown.getTime()));
}
