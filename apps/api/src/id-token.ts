/**
 * An ID token: a JWT a provider (Google, Apple) signs with RS256 about the person who just signed in.
 * This checks the signature against the provider's published keys, who issued it, that it was made for
 * our app and that it is in date.
 */
import { createPublicKey, verify, type JsonWebKey, type KeyObject } from 'node:crypto';

export class InvalidTokenError extends Error {}

export type Certs = { keys: (JsonWebKey & { kid?: string })[]; maxAgeMs?: number };

export interface IdTokenOptions {
  /** Who signs the tokens, as the error messages name them ("Google"). */
  from: string;
  issuers: string[];
  /** Our app's id with them: a token made for another app is refused. */
  audience: string;
  certsUrl: string;
  fetchCerts?: () => Promise<Certs>;
  now?: () => number;
}

/** Clocks differ a little. */
const SKEW_MS = 60_000;
/** An unknown key id refetches the keys, but not more often than this. */
const REFETCH_MS = 60_000;

async function fetchCertsFrom(url: string, from: string): Promise<Certs> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${from} keys: HTTP ${res.status}`);
  const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1];
  return { keys: ((await res.json()) as Certs).keys, maxAgeMs: maxAge ? Number(maxAge) * 1000 : undefined };
}

const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;

export class IdTokenVerifier {
  private keys = new Map<string, KeyObject>();
  private until = 0;
  private fetchedAt = 0;

  constructor(private opts: IdTokenOptions) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  private async key(kid: string): Promise<KeyObject | undefined> {
    const t = this.now();
    const stale = t >= this.until;
    if (stale || (!this.keys.has(kid) && t - this.fetchedAt >= REFETCH_MS)) {
      const certs = await (this.opts.fetchCerts ?? (() => fetchCertsFrom(this.opts.certsUrl, this.opts.from)))();
      this.keys = new Map(certs.keys.filter((k) => k.kid).map((k) => [k.kid!, createPublicKey({ key: k, format: 'jwk' })]));
      this.fetchedAt = t;
      this.until = t + (certs.maxAgeMs ?? 3_600_000);
    }
    return this.keys.get(kid);
  }

  /** The token's claims (`sub` is a non-empty string). Throws InvalidTokenError when it isn't a good token for us. */
  async claims(idToken: string): Promise<Record<string, unknown> & { sub: string }> {
    const { from, issuers, audience } = this.opts;
    const bad = (message: string) => new InvalidTokenError(message);
    const parts = idToken.split('.');
    if (parts.length !== 3) throw bad(`Not a ${from} sign-in token.`);
    let header: Record<string, unknown>;
    let claims: Record<string, unknown>;
    try {
      header = json(parts[0]);
      claims = json(parts[1]);
    } catch {
      throw bad(`Not a ${from} sign-in token.`);
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw bad(`Not a ${from} sign-in token.`);
    const key = await this.key(header.kid);
    if (!key) throw bad(`${from} sign-in token signed with an unknown key.`);
    const signed = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!signed) throw bad(`${from} sign-in token has a bad signature.`);

    const t = this.now();
    if (!issuers.includes(String(claims.iss))) throw bad(`${from} sign-in token from someone else.`);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(audience)) throw bad(`${from} sign-in token made for another app.`);
    if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS < t) throw bad(`${from} sign-in token has expired.`);
    if (typeof claims.iat === 'number' && claims.iat * 1000 - SKEW_MS > t) throw bad(`${from} sign-in token from the future.`);
    if (typeof claims.sub !== 'string' || !claims.sub) throw bad(`${from} sign-in token without a person.`);
    return claims as Record<string, unknown> & { sub: string };
  }
}
