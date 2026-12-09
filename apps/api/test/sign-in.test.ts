/** Signing in with Google and with passkeys. A software authenticator stands in for the fingerprint reader. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { GoogleVerifier } from '../src/google.ts';
import { mockSongs } from '../src/shared.ts';
import { mockAudioUrls } from '../src/music/mock.ts';
import { BASE, deviceGuest, makeApp } from './helpers.ts';

const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const ORIGIN = 'http://localhost:3001';
const site = { Origin: ORIGIN };

// ---------- Google ----------

const CLIENT_ID = 'test-client.apps.googleusercontent.com';

function googleKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'k1', alg: 'RS256', use: 'sig' };
  const token = (claims: Record<string, unknown>, kid = 'k1') => {
    const now = Math.floor(Date.now() / 1000);
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = part({ alg: 'RS256', kid, typ: 'JWT' });
    const body = part({ iss: 'https://accounts.google.com', aud: CLIENT_ID, iat: now, exp: now + 3600, email_verified: true, ...claims });
    return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
  };
  const google = new GoogleVerifier(CLIENT_ID, { fetchCerts: async () => ({ keys: [jwk] }) });
  return { google, token };
}

test('auth options: Google only when it is set up', async () => {
  assert.deepEqual((await makeApp({ privateGuests }).call('GET', '/api/auth-options')).json, { google: null, passkeys: true });
  const { google } = googleKeys();
  assert.deepEqual((await makeApp({ privateGuests, google }).call('GET', '/api/auth-options')).json, { google: { clientId: CLIENT_ID }, passkeys: true });
  assert.equal((await makeApp({ privateGuests }).call('POST', '/api/auth/google', { credential: 'x'.repeat(40) })).status, 503);
});

test('Google: makes the account once, then signs in to it', async () => {
  const { google, token } = googleKeys();
  const { call } = makeApp({ privateGuests, google });
  const first = await call('POST', '/api/auth/google', { credential: token({ sub: 'g-1', email: 'Asha@Example.com', name: 'Asha' }) });
  assert.equal(first.status, 201);
  assert.equal(first.json.user.email, 'asha@example.com');
  assert.equal(first.json.user.displayName, 'Asha');
  assert.equal(first.json.user.isGuest, false);
  // Same Google id, new email at Google: still the same account.
  const again = await call('POST', '/api/auth/google', { credential: token({ sub: 'g-1', email: 'asha.new@example.com' }) });
  assert.equal(again.status, 200);
  assert.equal(again.json.user.id, first.json.user.id);
  assert.equal((await call('GET', '/api/me', undefined, bearer(again.json.token))).status, 200);
});

test('Google: an email account gets linked, a device guest becomes the account', async () => {
  const { google, token } = googleKeys();
  const { call } = makeApp({ privateGuests, google });
  const made = await call('POST', '/api/auth/signup', { email: 'ravi@example.com', password: 'longenough' });
  const r = await call('POST', '/api/auth/google', { credential: token({ sub: 'g-2', email: 'ravi@example.com' }) });
  assert.equal(r.status, 200);
  assert.equal(r.json.user.id, made.json.user.id);
  assert.equal(r.json.guestKept, false);

  const guest = await deviceGuest({ call });
  const songs = (await guest.call('GET', '/api/songs')).json.length;
  const up = await guest.call('POST', '/api/auth/google', { credential: token({ sub: 'g-3', email: 'meera@example.com' }) });
  assert.equal(up.status, 201);
  assert.equal(up.json.user.id, guest.id);
  assert.equal(up.json.guestKept, true);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(up.json.token))).json.length, songs);
});

test('Google: refuses tokens that are not good for us', async () => {
  const { google, token } = googleKeys();
  const other = googleKeys();
  const { call } = makeApp({ privateGuests, google });
  const now = Math.floor(Date.now() / 1000);
  const bad = [
    token({ sub: 'g', email: 'a@example.com', aud: 'someone-else' }),
    token({ sub: 'g', email: 'a@example.com', iss: 'https://evil.example' }),
    token({ sub: 'g', email: 'a@example.com', exp: now - 600 }),
    token({ sub: 'g', email: 'a@example.com', email_verified: false }),
    token({ sub: 'g', email: 'a@example.com' }, 'unknown-kid'),
    other.token({ sub: 'g', email: 'a@example.com' }), // signed with another key
  ];
  for (const credential of bad) {
    const r = await call('POST', '/api/auth/google', { credential });
    assert.equal(r.status, 401, credential.slice(0, 40));
    assert.equal(r.json.error.code, 'invalid_google_token');
  }
});

// ---------- passkeys ----------

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();
const b64u = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/** A fingerprint reader in software: an EC P-256 key, "none" attestation. */
class Authenticator {
  private key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  readonly credId = randomBytes(16);
  private counter = 0;

  private cose() {
    const jwk = this.key.publicKey.export({ format: 'jwk' }) as JsonWebKey;
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, 'base64url')],
        [-3, Buffer.from(jwk.y!, 'base64url')],
      ]),
    );
  }

  register(options: { rp: { id: string }; challenge: string }, origin = ORIGIN) {
    const clientDataJSON = JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin });
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credId.length);
    const authData = Buffer.concat([sha256(options.rp.id), Buffer.from([0x45]), u32(this.counter), Buffer.alloc(16), len, this.credId, this.cose()]);
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]) as never);
    return {
      id: b64u(this.credId),
      rawId: b64u(this.credId),
      type: 'public-key',
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] },
      clientExtensionResults: {},
    };
  }

  login(options: { rpId: string; challenge: string }, origin = ORIGIN) {
    this.counter++;
    const clientDataJSON = JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin });
    const authData = Buffer.concat([sha256(options.rpId), Buffer.from([0x05]), u32(this.counter)]);
    const signature = sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), this.key.privateKey);
    return {
      id: b64u(this.credId),
      rawId: b64u(this.credId),
      type: 'public-key',
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature) },
      clientExtensionResults: {},
    };
  }
}

type Call = ReturnType<typeof makeApp>['call'];

async function passkeySignIn(call: Call, device: Authenticator) {
  const o = await call('POST', '/api/auth/passkey/login/options', {}, site);
  assert.equal(o.status, 200);
  return call('POST', '/api/auth/passkey/login/verify', { challengeId: o.json.challengeId, response: device.login(o.json.options) }, site);
}

test('passkey: make an account with one, then sign in with it', async () => {
  const { call } = makeApp({ privateGuests });
  const device = new Authenticator();
  const o = await call('POST', '/api/auth/passkey/register/options', { email: 'Tara@Example.com', displayName: 'Tara' }, site);
  assert.equal(o.status, 200);
  assert.equal(o.json.options.rp.id, 'localhost');
  const made = await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options) }, site);
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.user.email, 'tara@example.com');
  assert.equal(made.json.user.displayName, 'Tara');

  const signedIn = await passkeySignIn(call, device);
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.json));
  assert.equal(signedIn.json.user.id, made.json.user.id);
  assert.equal((await call('GET', '/api/me', undefined, bearer(signedIn.json.token))).json.user.email, 'tara@example.com');
  // The account has no password: signing in with one does nothing.
  assert.equal((await call('POST', '/api/auth/login', { email: 'tara@example.com', password: 'anything-at-all' })).status, 401);
});

test('passkey: a taken email, a reused challenge, another site and an unknown passkey are refused', async () => {
  const { call } = makeApp({ privateGuests });
  await call('POST', '/api/auth/signup', { email: 'dev@example.com', password: 'longenough' });
  assert.equal((await call('POST', '/api/auth/passkey/register/options', { email: 'dev@example.com' }, site)).status, 409);
  assert.equal((await call('POST', '/api/auth/passkey/register/options', { email: 'not-an-email' }, site)).status, 400, 'an email, if given, must be one');
  assert.equal((await call('POST', '/api/auth/passkey/login/options', {})).status, 400, 'no Origin: not from the website');
  assert.equal((await call('POST', '/api/auth/passkey/login/options', {}, { Origin: 'https://evil.example' })).status, 403);

  const device = new Authenticator();
  const o = await call('POST', '/api/auth/passkey/register/options', { email: 'new@example.com' }, site);
  const response = device.register(o.json.options);
  assert.equal((await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response }, site)).status, 201);
  assert.equal((await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response }, site)).status, 400, 'used once');

  // Signed for another site: the signature doesn't match what the server expects.
  const lo = await call('POST', '/api/auth/passkey/login/options', {}, site);
  const wrong = await call('POST', '/api/auth/passkey/login/verify', { challengeId: lo.json.challengeId, response: device.login(lo.json.options, 'https://evil.example') }, site);
  assert.equal(wrong.status, 401);

  const stranger = new Authenticator();
  assert.equal((await passkeySignIn(call, stranger)).json.error.code, 'unknown_passkey');
});

test('passkey: the website on its own https address, behind the proxy', async () => {
  const { call } = makeApp({ privateGuests });
  const origin = 'https://melody.example.com';
  const headers = { Origin: origin, Host: 'melody.example.com' };
  const o = await call('POST', '/api/auth/passkey/register/options', { email: 'web@example.com' }, headers);
  assert.equal(o.status, 200);
  assert.equal(o.json.options.rp.id, 'melody.example.com');
  const device = new Authenticator();
  const made = await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options, origin) }, headers);
  assert.equal(made.status, 201);
  // Another Host than the Origin: refused unless PASSKEY_ORIGINS lists it.
  assert.equal((await call('POST', '/api/auth/passkey/login/options', {}, { Origin: origin, Host: 'other.example.com' })).status, 403);
  const listed = makeApp({ privateGuests, passkeyOrigins: [origin] });
  assert.equal((await listed.call('POST', '/api/auth/passkey/login/options', {}, { Origin: origin, Host: '127.0.0.1:8040' })).status, 200);
});

test('passkey: a signed-in account adds one, lists it and removes it', async () => {
  const { call } = makeApp({ privateGuests });
  const acct = await call('POST', '/api/auth/signup', { email: 'sam@example.com', password: 'longenough' });
  const auth = { ...site, ...bearer(acct.json.token) };
  const device = new Authenticator();
  const o = await call('POST', '/api/auth/passkey/register/options', {}, auth);
  assert.equal(o.status, 200);
  const added = await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options) }, auth);
  assert.deepEqual([added.status, added.json], [201, { added: true }]);

  const list = await call('GET', '/api/profile/passkeys', undefined, auth);
  assert.equal(list.json.length, 1);
  assert.equal((await passkeySignIn(call, device)).json.user.id, acct.json.user.id);

  // Someone else can't finish adding a passkey to this account.
  const o2 = await call('POST', '/api/auth/passkey/register/options', {}, auth);
  const other = await call('POST', '/api/auth/signup', { email: 'eve@example.com', password: 'longenough' });
  const stolen = await call('POST', '/api/auth/passkey/register/verify', { challengeId: o2.json.challengeId, response: new Authenticator().register(o2.json.options) }, { ...site, ...bearer(other.json.token) });
  assert.equal(stolen.status, 403);

  assert.equal((await call('DELETE', `/api/profile/passkeys/${list.json[0].id}`, undefined, auth)).status, 204);
  assert.equal((await passkeySignIn(call, device)).status, 401);
});

test('passkey: a device guest becomes the account, keeping its songs', async () => {
  const { call } = makeApp({ privateGuests });
  const guest = await deviceGuest({ call });
  const songs = (await guest.call('GET', '/api/songs')).json.length;
  const device = new Authenticator();
  const o = await guest.call('POST', '/api/auth/passkey/register/options', { email: 'kid@example.com' }, site);
  const made = await guest.call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options) }, site);
  assert.equal(made.status, 201);
  assert.equal(made.json.user.id, guest.id);
  assert.equal(made.json.guestKept, true);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(made.json.token))).json.length, songs);
});

test('passkey: an account with no email, only a fingerprint', async () => {
  const { call, repo } = makeApp({ privateGuests });
  const device = new Authenticator();
  const o = await call('POST', '/api/auth/passkey/register/options', {}, site);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal(o.json.options.user.name, 'Melody singer');
  assert.ok(o.json.options.user.id, 'a random user handle');
  const made = await call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options) }, site);
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.user.email, null);
  assert.equal(made.json.user.displayName, 'Singer');
  assert.equal(made.json.user.isGuest, false);
  assert.equal(made.json.guestKept, false);
  const stored = await repo.getUser(made.json.user.id);
  assert.equal(stored?.email, null);
  assert.equal(stored?.isGuest, false);

  // Later, the passkey signs in to the same account.
  const signedIn = await passkeySignIn(call, device);
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.json));
  assert.equal(signedIn.json.user.id, made.json.user.id);
  const me = await call('GET', '/api/me', undefined, bearer(signedIn.json.token));
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, null);

  // A blank email counts as none, and a name is kept; two such accounts don't clash.
  const named = await call('POST', '/api/auth/passkey/register/options', { email: '  ', displayName: 'Noor' }, site);
  assert.equal(named.status, 200, JSON.stringify(named.json));
  assert.equal(named.json.options.user.name, 'Noor');
  const second = await call('POST', '/api/auth/passkey/register/verify', { challengeId: named.json.challengeId, response: new Authenticator().register(named.json.options) }, site);
  assert.equal(second.status, 201, JSON.stringify(second.json));
  assert.equal(second.json.user.email, null);
  assert.equal(second.json.user.displayName, 'Noor');
  assert.notEqual(second.json.user.id, made.json.user.id);

  // The last passkey of an account with no email is its only way in: it can't be removed.
  const auth = { ...site, ...bearer(signedIn.json.token) };
  const keys = (await call('GET', '/api/profile/passkeys', undefined, auth)).json;
  assert.equal(keys.length, 1);
  const removed = await call('DELETE', `/api/profile/passkeys/${keys[0].id}`, undefined, auth);
  assert.equal(removed.status, 409);
  assert.equal(removed.json.error.code, 'last_passkey');
  // With a second passkey added, one of them can go.
  const o2 = await call('POST', '/api/auth/passkey/register/options', {}, auth);
  assert.equal(o2.json.options.user.name, 'Singer');
  const spare = new Authenticator();
  assert.equal((await call('POST', '/api/auth/passkey/register/verify', { challengeId: o2.json.challengeId, response: spare.register(o2.json.options) }, auth)).status, 201);
  assert.equal((await call('DELETE', `/api/profile/passkeys/${keys[0].id}`, undefined, auth)).status, 204);
  assert.equal((await passkeySignIn(call, device)).status, 401);
  assert.equal((await passkeySignIn(call, spare)).json.user.id, made.json.user.id);
});

test('passkey: a device guest becomes an account with no email, keeping its songs', async () => {
  const { call, repo } = makeApp({ privateGuests });
  const guest = await deviceGuest({ call });
  const songs = (await guest.call('GET', '/api/songs')).json.length;
  assert.ok(songs > 0);
  const device = new Authenticator();
  const o = await guest.call('POST', '/api/auth/passkey/register/options', { displayName: 'Kid' }, site);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  const made = await guest.call('POST', '/api/auth/passkey/register/verify', { challengeId: o.json.challengeId, response: device.register(o.json.options) }, site);
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.user.id, guest.id);
  assert.equal(made.json.guestKept, true);
  assert.equal(made.json.user.email, null);
  assert.equal(made.json.user.displayName, 'Kid');
  assert.equal(made.json.user.isGuest, false);
  assert.equal((await repo.getUser(guest.id))?.isGuest, false);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(made.json.token))).json.length, songs);
  // The guest's own token ended with it; the passkey signs in to the account that kept the songs.
  assert.equal((await guest.call('GET', '/api/me')).status, 401);
  const signedIn = await passkeySignIn(call, device);
  assert.equal(signedIn.json.user.id, guest.id);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(signedIn.json.token))).json.length, songs);
});
