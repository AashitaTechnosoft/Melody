/**
 * "Continue with Apple, Discord, Facebook or Microsoft". Each is on when its ids and secrets are set.
 *
 * Apple: the website gets an ID token from Apple's own popup and sends it here, as with Google.
 * The others: the person agrees on the provider's page, which sends them back to the website
 * (/auth/callback) with a one-time code; here the code is traded, with the app's secret, for who they are.
 */
import { createHmac } from 'node:crypto';
import { IdTokenVerifier, type Certs } from './id-token.ts';

export const CODE_PROVIDERS = ['discord', 'facebook', 'microsoft'] as const;
export type CodeProviderName = (typeof CODE_PROVIDERS)[number];

export interface SocialIdentity {
  /** The provider's id for the person: stays the same when their email or name changes. */
  sub: string;
  email?: string;
  /** The provider has checked the email is theirs, so it may join them to the account with that email. */
  emailVerified: boolean;
  name?: string;
}

/** The provider refused the code, or what it sent back can't be used. */
export class SignInFailedError extends Error {}

export interface AppleSignIn {
  clientId: string;
  /** Throws InvalidTokenError when it isn't a good token for us. */
  verify(idToken: string): Promise<SocialIdentity>;
}

export interface CodeProvider {
  clientId: string;
  /** Throws SignInFailedError when the provider refuses. */
  identify(input: { code: string; redirectUri: string; codeVerifier?: string }): Promise<SocialIdentity>;
}

export interface SocialSignIn {
  apple?: AppleSignIn;
  discord?: CodeProvider;
  facebook?: CodeProvider;
  microsoft?: CodeProvider;
}

type Fetch = typeof fetch;

const TIMEOUT_MS = 10_000;
/** The tenant of personal Microsoft accounts (outlook.com, hotmail.com ...). */
const MS_PERSONAL_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

const cleanEmail = (v: unknown) => (typeof v === 'string' && /^[^\s@]+@[^\s@]+$/.test(v.trim()) ? v.trim().toLowerCase() : undefined);
const cleanName = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : undefined);

function identity(sub: unknown, email: unknown, verified: boolean, name: unknown, from: string): SocialIdentity {
  if (typeof sub !== 'string' || !sub) throw new SignInFailedError(`${from} didn’t say who you are.`);
  const e = cleanEmail(email);
  const n = cleanName(name);
  return { sub, emailVerified: !!e && verified, ...(e ? { email: e } : {}), ...(n ? { name: n } : {}) };
}

async function ask(http: Fetch, from: string, url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const res = await http(url, { ...init, headers: { Accept: 'application/json', ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    // The provider's reason (a wrong secret, a used code) is for the log, not for the visitor.
    console.warn(`[sign-in] ${from} answered ${res.status}: ${JSON.stringify(body?.error ?? body ?? '').slice(0, 300)}`);
    throw new SignInFailedError(`${from} sign-in didn’t finish.`);
  }
  return body;
}

export function appleSignIn(clientId: string, opts: { fetchCerts?: () => Promise<Certs>; now?: () => number } = {}): AppleSignIn {
  const tokens = new IdTokenVerifier({ from: 'Apple', issuers: ['https://appleid.apple.com'], audience: clientId, certsUrl: 'https://appleid.apple.com/auth/keys', ...opts });
  return {
    clientId,
    async verify(idToken) {
      const c = await tokens.claims(idToken);
      // Apple sends the flag as true or "true". The name is not in the token: the website sends it along.
      return identity(c.sub, c.email, c.email_verified === true || c.email_verified === 'true', undefined, 'Apple');
    },
  };
}

export function discordSignIn(clientId: string, secret: string, http: Fetch = fetch): CodeProvider {
  return {
    clientId,
    async identify({ code, redirectUri, codeVerifier }) {
      const token = await ask(http, 'Discord', 'https://discord.com/api/oauth2/token', {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: secret, ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
      });
      const me = await ask(http, 'Discord', 'https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${String(token.access_token)}` } });
      return identity(me.id, me.email, me.verified === true, me.global_name ?? me.username, 'Discord');
    },
  };
}

export function facebookSignIn(appId: string, secret: string, http: Fetch = fetch): CodeProvider {
  return {
    clientId: appId,
    async identify({ code, redirectUri }) {
      const token = await ask(http, 'Facebook', `https://graph.facebook.com/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: secret, redirect_uri: redirectUri, code })}`);
      const access = String(token.access_token);
      const proof = createHmac('sha256', secret).update(access).digest('hex');
      const me = await ask(http, 'Facebook', `https://graph.facebook.com/me?${new URLSearchParams({ fields: 'id,name,email', access_token: access, appsecret_proof: proof })}`);
      // Facebook doesn't say whether the email was checked, so it never joins an existing account.
      return identity(me.id, me.email, false, me.name, 'Facebook');
    },
  };
}

export function microsoftSignIn(clientId: string, secret: string, http: Fetch = fetch): CodeProvider {
  return {
    clientId,
    async identify({ code, redirectUri, codeVerifier }) {
      const token = await ask(http, 'Microsoft', 'https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        body: new URLSearchParams({ client_id: clientId, client_secret: secret, grant_type: 'authorization_code', code, redirect_uri: redirectUri, scope: 'openid profile email', ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
      });
      // The ID token came straight from Microsoft over TLS, in answer to our secret, so its signature
      // needs no second check (OpenID Connect Core 3.1.3.7).
      let claims: Record<string, unknown>;
      try {
        claims = JSON.parse(Buffer.from(String(token.id_token).split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
      } catch {
        throw new SignInFailedError('Microsoft sign-in didn’t finish.');
      }
      if (claims.aud !== clientId) throw new SignInFailedError('Microsoft sign-in was made for another app.');
      // A work or school tenant can put any address in "email": it counts only from a personal account,
      // or when Microsoft says the domain's owner checked it (the xms_edov claim).
      return identity(claims.sub, claims.email, claims.tid === MS_PERSONAL_TENANT || claims.xms_edov === true, claims.name, 'Microsoft');
    },
  };
}

/** The providers whose keys are in the environment (see deploy/README.md). */
export function loadSocialSignIn(env: NodeJS.ProcessEnv): SocialSignIn {
  const v = (key: string) => env[key]?.trim() || undefined;
  const pair = (id: string, secret: string, make: (id: string, secret: string) => CodeProvider) => {
    const a = v(id);
    const b = v(secret);
    return a && b ? make(a, b) : undefined;
  };
  const apple = v('APPLE_CLIENT_ID');
  const all: SocialSignIn = {
    apple: apple ? appleSignIn(apple) : undefined,
    discord: pair('DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', discordSignIn),
    facebook: pair('FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET', facebookSignIn),
    microsoft: pair('MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', microsoftSignIn),
  };
  return Object.fromEntries(Object.entries(all).filter(([, provider]) => provider));
}
