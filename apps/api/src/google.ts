/**
 * "Sign in with Google": the website gets an ID token from Google's button (Google Identity
 * Services) and sends it here. The token is a JWT signed by Google; id-token.ts checks it.
 */
import { IdTokenVerifier, InvalidTokenError, type Certs } from './id-token.ts';

export { InvalidTokenError as InvalidGoogleTokenError };

export interface GoogleIdentity {
  /** Google's id for the person: stays the same if their email changes. */
  sub: string;
  email: string;
  name?: string;
}

export class GoogleVerifier {
  private tokens: IdTokenVerifier;

  constructor(
    readonly clientId: string,
    opts: { fetchCerts?: () => Promise<Certs>; now?: () => number } = {},
  ) {
    this.tokens = new IdTokenVerifier({
      from: 'Google',
      issuers: ['accounts.google.com', 'https://accounts.google.com'],
      audience: clientId,
      certsUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      ...opts,
    });
  }

  /** The person the token is about. Throws InvalidGoogleTokenError when it isn't a good token for us. */
  async verify(idToken: string): Promise<GoogleIdentity> {
    const claims = await this.tokens.claims(idToken);
    if (typeof claims.email !== 'string' || !claims.email) throw new InvalidTokenError('Your Google account has no email address.');
    if (claims.email_verified !== true && claims.email_verified !== 'true') throw new InvalidTokenError('Your Google email address is not verified yet.');
    const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 60) : undefined;
    return { sub: claims.sub, email: claims.email.trim().toLowerCase(), ...(name ? { name } : {}) };
  }
}
