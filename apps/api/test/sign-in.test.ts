/** Signing in with Google and with passkeys. A software authenticator stands in for the fingerprint reader. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { GoogleVerifier } from '../src/google.ts';
import { codeEmail, loadMailer, logMailer, type CodeEmail, type Mailer } from '../src/email-code.ts';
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
  assert.deepEqual((await makeApp({ privateGuests }).call('GET', '/api/auth-options')).json, { google: null, passkeys: true, emailCode: false });
  const { google } = googleKeys();
  assert.deepEqual((await makeApp({ privateGuests, google }).call('GET', '/api/auth-options')).json, { google: { clientId: CLIENT_ID }, passkeys: true, emailCode: false });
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
  // Google checked the email, so the unchecked password ends, with the sessions it opened.
  assert.equal((await call('POST', '/api/auth/login', { email: 'ravi@example.com', password: 'longenough' })).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, bearer(made.json.token))).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, bearer(r.json.token))).json.user.id, made.json.user.id);
  // Later Google sign-ins (found by Google id) leave other sessions alone.
  const again = await call('POST', '/api/auth/google', { credential: token({ sub: 'g-2', email: 'ravi@example.com' }) });
  assert.equal(again.json.user.id, made.json.user.id);
  assert.equal((await call('GET', '/api/me', undefined, bearer(r.json.token))).status, 200);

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

// ---------- a code sent by email ----------

/** Catches the emails instead of sending them. */
function fakeMailer(fail = false) {
  const sent: CodeEmail[] = [];
  const mailer: Mailer = {
    name: 'test',
    async send(msg) {
      if (fail) throw new Error('mail server down');
      sent.push(msg);
    },
  };
  return { mailer, sent, code: () => sent.at(-1)!.code };
}

/** A code sent to `email`, then signed in (or up) with it. */
async function emailSignIn(call: ReturnType<typeof makeApp>['call'], mail: ReturnType<typeof fakeMailer>, email: string, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const start = await call('POST', '/api/auth/email/start', { email }, headers);
  assert.equal(start.status, 200, JSON.stringify(start.json));
  return call('POST', '/api/auth/email/verify', { email, code: mail.code(), ...extra }, headers);
}

test('email code: auth options say whether it is on', async () => {
  const { mailer } = fakeMailer();
  assert.deepEqual((await makeApp({ privateGuests, mailer }).call('GET', '/api/auth-options')).json, { google: null, passkeys: true, emailCode: true });
  assert.equal((await makeApp({ privateGuests }).call('GET', '/api/auth-options')).json.emailCode, false);
});

test('email code: makes the account once, then signs in to it', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer });
  const start = await call('POST', '/api/auth/email/start', { email: ' Asha.K@Example.com ' });
  assert.equal(start.status, 200);
  assert.deepEqual(start.json, { sentTo: 'asha.k@example.com', expiresInMinutes: 10 });
  const msg = mail.sent[0]!;
  assert.equal(msg.to, 'asha.k@example.com');
  assert.match(msg.code, /^\d{6}$/);
  assert.equal(msg.subject, `${msg.code} is your Melody code`);
  assert.ok(msg.text.includes(msg.code) && msg.html.includes(msg.code));

  const made = await call('POST', '/api/auth/email/verify', { email: 'asha.k@example.com', code: msg.code });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.deepEqual(Object.keys(made.json).sort(), ['created', 'guestKept', 'setPin', 'token', 'user']);
  assert.equal(made.json.created, true);
  assert.equal(made.json.guestKept, false);
  assert.equal(made.json.user.email, 'asha.k@example.com');
  assert.equal(made.json.user.displayName, 'asha.k');
  assert.equal(made.json.user.isGuest, false);
  assert.equal((await call('GET', '/api/me', undefined, bearer(made.json.token))).status, 200);

  // A code works once.
  const again = await call('POST', '/api/auth/email/verify', { email: 'asha.k@example.com', code: msg.code });
  assert.equal(again.status, 401);
  assert.equal(again.json.error.code, 'code_invalid');
  assert.equal(again.json.error.message, 'That code is wrong or has expired. Check the email, or send a new code.');

  // The same email later: the same account, and a given name doesn't rename it.
  const back = await emailSignIn(call, mail, 'ASHA.K@example.com', {}, { displayName: 'Someone else' });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.created, false);
  assert.equal(back.json.user.id, made.json.user.id);
  assert.equal(back.json.user.displayName, 'asha.k');

  // A name given when making the account is used; a blank one counts as none.
  assert.equal((await emailSignIn(call, mail, 'noor@example.com', {}, { displayName: 'Noor' })).json.user.displayName, 'Noor');
  assert.equal((await emailSignIn(call, mail, 'zed@example.com', {}, { displayName: '  ' })).json.user.displayName, 'zed');
});

test('email code: an account made with a password (or Google) signs in to the same account', async () => {
  const mail = fakeMailer();
  const { google, token } = googleKeys();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer, google });
  const pw = await call('POST', '/api/auth/signup', { email: 'ravi@example.com', password: 'longenough', displayName: 'Ravi' });
  assert.equal(pw.status, 201);
  const r = await emailSignIn(call, mail, 'ravi@example.com');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.user.id, pw.json.user.id);
  assert.equal(r.json.user.displayName, 'Ravi');
  assert.equal(r.json.created, false);
  assert.equal(r.json.guestKept, false);
  // Nobody checked the email when the password was set, so the code (which does) ends it: the
  // password and the sessions it opened are gone; the code's own session works.
  assert.equal((await call('POST', '/api/auth/login', { email: 'ravi@example.com', password: 'longenough' })).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, bearer(pw.json.token))).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, bearer(r.json.token))).json.user.id, pw.json.user.id);
  // Later code sign-ins (no password left) leave other sessions alone.
  const later = await emailSignIn(call, mail, 'ravi@example.com');
  assert.equal(later.json.user.id, pw.json.user.id);
  assert.equal((await call('GET', '/api/me', undefined, bearer(r.json.token))).status, 200);

  const g = await call('POST', '/api/auth/google', { credential: token({ sub: 'g-9', email: 'gita@example.com', name: 'Gita' }) });
  const byCode = await emailSignIn(call, mail, 'gita@example.com');
  assert.equal(byCode.status, 200);
  assert.equal(byCode.json.user.id, g.json.user.id);

  // Signing in from a device guest leaves the guest as it is.
  const guest = await deviceGuest({ call });
  const fromGuest = await emailSignIn(call, mail, 'ravi@example.com', guest.headers);
  assert.equal(fromGuest.status, 200);
  assert.equal(fromGuest.json.user.id, pw.json.user.id);
  assert.equal(fromGuest.json.guestKept, false);
  assert.equal((await guest.call('GET', '/api/me')).status, 200);
});

test('email code: a device guest becomes the account, keeping its songs', async () => {
  const mail = fakeMailer();
  const { call, repo } = makeApp({ privateGuests, mailer: mail.mailer });
  const guest = await deviceGuest({ call });
  const songs = (await guest.call('GET', '/api/songs')).json.length;
  assert.ok(songs > 0);
  const up = await emailSignIn(call, mail, 'kid@example.com', guest.headers);
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.user.id, guest.id);
  assert.equal(up.json.guestKept, true);
  assert.equal(up.json.created, true);
  assert.equal(up.json.user.isGuest, false);
  assert.equal(up.json.user.email, 'kid@example.com');
  assert.equal((await repo.getUser(guest.id))?.isGuest, false);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(up.json.token))).json.length, songs);
});

test('email code: open without a token, and a dead token does not get in the way', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer });
  // Private-guest server, no token at all.
  const made = await emailSignIn(call, mail, 'open@example.com');
  assert.equal(made.status, 201, JSON.stringify(made.json));
  // A session that ended (signed out) is ignored on both steps.
  const dead = bearer(made.json.token);
  assert.equal((await call('POST', '/api/auth/logout', undefined, dead)).status, 204);
  assert.equal((await call('GET', '/api/me', undefined, dead)).status, 401);
  const back = await emailSignIn(call, mail, 'open@example.com', dead);
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.user.id, made.json.user.id);
  const fresh = await emailSignIn(call, mail, 'other@example.com', { Authorization: 'Bearer not-a-real-token' });
  assert.equal(fresh.status, 201, JSON.stringify(fresh.json));
});

test('email code: 5 wrong codes and the code is gone; a new code replaces the old one', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer });
  const email = 'tries@example.com';
  await call('POST', '/api/auth/email/start', { email });
  const right = mail.code();
  const wrong = String((Number(right) + 1) % 1_000_000).padStart(6, '0');
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/api/auth/email/verify', { email, code: wrong })).status, 401);
  // Not 6 digits: refused, but no try used up.
  assert.equal((await call('POST', '/api/auth/email/verify', { email, code: '12345' })).status, 401);
  assert.equal((await call('POST', '/api/auth/email/verify', { email, code: `${right.slice(0, 3)} ${right.slice(3)}` })).status, 201, 'spaces are ignored; 4 wrong tries still leave the code');

  await call('POST', '/api/auth/email/start', { email });
  const second = mail.code();
  const wrong2 = String((Number(second) + 1) % 1_000_000).padStart(6, '0');
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/api/auth/email/verify', { email, code: wrong2 });
    assert.equal(r.status, 401);
    assert.equal(r.json.error.code, 'code_invalid');
  }
  assert.equal((await call('POST', '/api/auth/email/verify', { email, code: second })).status, 401, 'gone after 5 wrong tries');

  await call('POST', '/api/auth/email/start', { email });
  const old = mail.code();
  await call('POST', '/api/auth/email/start', { email });
  const newer = mail.code();
  if (old !== newer) assert.equal((await call('POST', '/api/auth/email/verify', { email, code: old })).status, 401, 'the old code no longer works');
  assert.equal((await call('POST', '/api/auth/email/verify', { email, code: newer })).status, 200);
});

test('email code: works for 10 minutes', async () => {
  const mail = fakeMailer();
  let t = Date.parse('2026-12-09T10:00:00Z');
  const { call } = makeApp({ privateGuests, mailer: mail.mailer, now: () => new Date(t) });
  await call('POST', '/api/auth/email/start', { email: 'late@example.com' });
  t += 9 * 60_000;
  const inTime = mail.code();
  await call('POST', '/api/auth/email/start', { email: 'late2@example.com' });
  t += 10 * 60_000 + 1000;
  assert.equal((await call('POST', '/api/auth/email/verify', { email: 'late2@example.com', code: mail.code() })).status, 401, 'expired');
  // late@ was sent 19 minutes ago: expired too; a fresh one works.
  assert.equal((await call('POST', '/api/auth/email/verify', { email: 'late@example.com', code: inTime })).status, 401);
  const r = await emailSignIn(call, mail, 'late@example.com');
  assert.equal(r.status, 201);

  await call('POST', '/api/auth/email/start', { email: 'quick@example.com' });
  t += 9 * 60_000 + 59_000;
  assert.equal((await call('POST', '/api/auth/email/verify', { email: 'quick@example.com', code: mail.code() })).status, 201, 'still good just before 10 minutes');
});

test('email code: at most 5 codes per email an hour', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer });
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/email/start', { email: 'spam@example.com' })).status, 200);
  const r = await call('POST', '/api/auth/email/start', { email: 'SPAM@example.com' });
  assert.equal(r.status, 429);
  assert.equal(r.json.error.code, 'too_many_requests');
  assert.equal(mail.sent.length, 5);
  assert.equal((await call('POST', '/api/auth/email/start', { email: 'someone@example.com' })).status, 200, 'other emails are not held up');
});

test('email code: limited per network address on public servers', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer, clientIp: (h) => h.get('x-real-ip') ?? undefined });
  const start = (n: number) => call('POST', '/api/auth/email/start', { email: `p${n}@example.com` }, { 'X-Real-IP': '203.0.113.7' });
  for (let i = 0; i < 20; i++) assert.equal((await start(i)).status, 200);
  assert.equal((await start(99)).status, 429);
});

test('email code: bad email, mail that fails, and off without a mailer', async () => {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer });
  const bad = await call('POST', '/api/auth/email/start', { email: 'not-an-email' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.details[0].message, 'Enter a valid email address.');

  const down = makeApp({ privateGuests, mailer: fakeMailer(true).mailer });
  const failed = await down.call('POST', '/api/auth/email/start', { email: 'a@example.com' });
  assert.equal(failed.status, 502);
  assert.equal(failed.json.error.code, 'email_not_sent');

  // Production with no mail service: no mailer, so email codes are off.
  assert.equal(loadMailer({}, { production: true }), undefined);
  const off = makeApp({ privateGuests, mailer: loadMailer({}, { production: true }) });
  assert.equal((await off.call('GET', '/api/auth-options')).json.emailCode, false);
  for (const path of ['/api/auth/email/start', '/api/auth/email/verify']) {
    const r = await off.call('POST', path, { email: 'a@example.com', code: '123456' });
    assert.equal(r.status, 404, path);
    assert.equal(r.json.error.code, 'email_code_off');
  }
});

test('email code: mailers from the environment', async () => {
  const gmail = 'smtps://name%40gmail.com:abcdabcdabcdabcd@smtp.gmail.com:465';
  assert.equal(loadMailer({ SMTP_URL: gmail }, { production: true })?.name, 'SMTP (smtp.gmail.com:465)');
  assert.ok(!loadMailer({ SMTP_URL: gmail }, { production: true })?.name.includes('abcd'), 'no password in the name');
  assert.equal(loadMailer({ RESEND_API_KEY: 're_x' }, { production: true })?.name, 'Resend');
  assert.equal(loadMailer({ SMTP_URL: gmail, RESEND_API_KEY: 're_x' }, { production: false })?.name, 'SMTP (smtp.gmail.com:465)');
  assert.match(loadMailer({}, { production: false })?.name ?? '', /^log/);

  // The log mailer prints the code, for local testing.
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    await logMailer().send(codeEmail('x@y.com', '123456'));
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines, ['[mail] code for x@y.com: 123456']);
});
