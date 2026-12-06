// Simple sign-in: emailed codes, Google, passkeys (with a software authenticator), and the counts on
// the admin page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { deviceGuest, draftInput, makeApp } from './helpers.ts';
import type { GoogleIdentity, SignInConfig } from '../src/signin.ts';

const ORIGIN = 'http://localhost:3001';

function setup(extra: Partial<SignInConfig> = {}) {
  const mail: { to: string; subject: string; text: string }[] = [];
  const google = new Map<string, GoogleIdentity>();
  const signIn: SignInConfig = {
    google: { clientIds: ['web-client'], verify: async (t) => google.get(t) ?? Promise.reject(new Error('bad token')) },
    mailer: { send: async (m) => void mail.push(m) },
    passkey: { rpId: 'localhost', rpName: 'Melody', origins: [ORIGIN] },
    adminEmails: ['boss@aashita.ai'],
    ...extra,
  };
  const ctx = makeApp({ signIn });
  /** The last code mailed to `to`. */
  const codeFor = (to: string) => [...mail].reverse().find((m) => m.to === to.toLowerCase())?.subject.match(/^(\d{6})/)?.[1];
  const withCode = async (email: string, headers: Record<string, string> = {}) => {
    const sent = await ctx.call('POST', '/api/auth/email/start', { email }, headers);
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    return ctx.call('POST', '/api/auth/email/verify', { email, code: codeFor(email) }, headers);
  };
  return { ...ctx, mail, google, codeFor, withCode };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

test('the sign-in page learns which ways in the server offers', async () => {
  const { call } = setup();
  assert.deepEqual((await call('GET', '/api/auth/methods')).json, { password: true, google: { clientId: 'web-client' }, emailCode: true, passkey: true });
  const bare = makeApp();
  assert.deepEqual((await bare.call('GET', '/api/auth/methods')).json, { password: true, google: null, emailCode: false, passkey: false });
  assert.equal((await bare.call('POST', '/api/auth/email/start', { email: 'a@b.co' })).status, 404);
});

test('an emailed code makes the account the first time (from the guest, keeping its songs) and signs in after', async () => {
  const ctx = setup();
  const guest = await deviceGuest(ctx);
  const song = await guest.call('POST', '/api/songs/draft', draftInput);
  assert.equal(song.status, 201);

  const first = await ctx.withCode('Asha.K@Example.com', guest.headers);
  assert.equal(first.status, 201);
  assert.equal(first.json.created, true);
  assert.equal(first.json.user.id, guest.id, 'the guest became the account');
  assert.equal(first.json.user.email, 'asha.k@example.com');
  assert.equal(first.json.user.displayName, 'Asha K');
  assert.equal(first.json.user.isGuest, false);
  const songs = await ctx.call('GET', '/api/songs', undefined, bearer(first.json.token));
  assert.ok(songs.json.some((s: { id: string }) => s.id === song.json.id));

  const again = await ctx.withCode('asha.k@example.com');
  assert.equal(again.status, 200);
  assert.equal(again.json.created, false);
  assert.equal(again.json.user.id, guest.id);
});

test('a code works once, for its own email, and wrong guesses use it up', async () => {
  const ctx = setup();
  await ctx.call('POST', '/api/auth/email/start', { email: 'a@example.com' });
  const code = ctx.codeFor('a@example.com')!;
  assert.equal((await ctx.call('POST', '/api/auth/email/verify', { email: 'b@example.com', code })).status, 401);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await ctx.call('POST', '/api/auth/email/verify', { email: 'a@example.com', code: wrong })).status, 401);
  assert.equal((await ctx.call('POST', '/api/auth/email/verify', { email: 'a@example.com', code })).status, 401, 'gone after 5 misses');

  const ok = await ctx.withCode('a@example.com');
  assert.equal(ok.status, 201);
  assert.equal((await ctx.call('POST', '/api/auth/email/verify', { email: 'a@example.com', code: ctx.codeFor('a@example.com') })).status, 401, 'used up');
  assert.equal((await ctx.call('POST', '/api/auth/email/verify', { email: 'a@example.com', code: '12345' })).status, 400);
});

test('codes per email are limited, and a failing mail service says so', async () => {
  const ctx = setup();
  for (let i = 0; i < 5; i++) assert.equal((await ctx.call('POST', '/api/auth/email/start', { email: 'x@example.com' })).status, 200);
  assert.equal((await ctx.call('POST', '/api/auth/email/start', { email: 'x@example.com' })).status, 429);
  const broken = setup({ mailer: { send: async () => Promise.reject(new Error('down')) } });
  assert.equal((await broken.call('POST', '/api/auth/email/start', { email: 'x@example.com' })).json.error.code, 'email_not_sent');
});

test('Google: a new account, then signing in by the Google account; an unproven email is refused', async () => {
  const ctx = setup();
  ctx.google.set('tok-1', { sub: 'g-1', email: 'meera@gmail.com', emailVerified: true, name: 'Meera Rao' });
  assert.equal((await ctx.call('POST', '/api/auth/google', { credential: 'not-a-real-google-token-at-all' })).json.error.code, 'google_invalid');
  ctx.google.set('tok-1'.padEnd(30, '.'), ctx.google.get('tok-1')!);
  const made = await ctx.call('POST', '/api/auth/google', { credential: 'tok-1'.padEnd(30, '.') });
  assert.equal(made.status, 201);
  assert.equal(made.json.user.displayName, 'Meera Rao');
  // The email changed on Google's side: still the same account.
  ctx.google.set('tok-2'.padEnd(30, '.'), { sub: 'g-1', email: 'meera.new@gmail.com', emailVerified: true, name: null });
  const back = await ctx.call('POST', '/api/auth/google', { credential: 'tok-2'.padEnd(30, '.') });
  assert.equal(back.status, 200);
  assert.equal(back.json.user.id, made.json.user.id);

  ctx.google.set('tok-3'.padEnd(30, '.'), { sub: 'g-2', email: 'x@gmail.com', emailVerified: false, name: null });
  assert.equal((await ctx.call('POST', '/api/auth/google', { credential: 'tok-3'.padEnd(30, '.') })).json.error.code, 'google_no_email');
});

test('a proven sign-in to a password account with that email takes it over from whoever set the password', async () => {
  const ctx = setup();
  const squatter = await ctx.call('POST', '/api/auth/signup', { email: 'meera@gmail.com', password: 'not-meeras-password' });
  assert.equal(squatter.status, 201);
  assert.equal(squatter.json.created, true);
  ctx.google.set('tok'.padEnd(30, '.'), { sub: 'g-9', email: 'meera@gmail.com', emailVerified: true, name: 'Meera' });
  const meera = await ctx.call('POST', '/api/auth/google', { credential: 'tok'.padEnd(30, '.') });
  assert.equal(meera.status, 200);
  assert.equal(meera.json.user.id, squatter.json.user.id);
  assert.equal((await ctx.call('GET', '/api/me', undefined, bearer(squatter.json.token))).status, 401, "the password's session ended");
  assert.equal((await ctx.call('POST', '/api/auth/login', { email: 'meera@gmail.com', password: 'not-meeras-password' })).status, 401, 'the password is gone');
  assert.equal((await ctx.call('GET', '/api/me', undefined, bearer(meera.json.token))).status, 200);
});

// ---------- passkeys, with a software authenticator ----------

const b64url = (b: Uint8Array | Buffer) => Buffer.from(b).toString('base64url');
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();

function authenticator() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = randomBytes(16);
  const cose = new Map<number, number | Uint8Array>([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, Buffer.from(jwk.x!, 'base64url')],
    [-3, Buffer.from(jwk.y!, 'base64url')],
  ]);
  let counter = 0;
  const authData = (withCred: boolean) => {
    const head = Buffer.concat([sha256('localhost'), Buffer.from([withCred ? 0x45 : 0x05]), Buffer.from([0, 0, 0, ++counter])]);
    if (!withCred) return head;
    const len = Buffer.from([0, credId.length]);
    return Buffer.concat([head, Buffer.alloc(16), len, credId, Buffer.from(isoCBOR.encode(cose))]);
  };
  const clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
  return {
    id: b64url(credId),
    create(challenge: string) {
      const attestationObject = isoCBOR.encode(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData(true)]]) as never);
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: 'public-key',
        response: { clientDataJSON: b64url(clientData('webauthn.create', challenge)), attestationObject: b64url(attestationObject), transports: ['internal'] },
        clientExtensionResults: {},
      };
    },
    get(challenge: string) {
      const data = authData(false);
      const cd = clientData('webauthn.get', challenge);
      const signature = sign('sha256', Buffer.concat([data, sha256(cd)]), privateKey);
      return {
        id: b64url(credId),
        rawId: b64url(credId),
        type: 'public-key',
        response: { clientDataJSON: b64url(cd), authenticatorData: b64url(data), signature: b64url(signature) },
        clientExtensionResults: {},
      };
    },
  };
}

test('passkeys: a new account from a guest, signing in with it, and adding one to an account', async () => {
  const ctx = setup();
  const guest = await deviceGuest(ctx);
  const key = authenticator();
  const opts = await guest.call('POST', '/api/auth/passkey/register/options', { displayName: 'Ravi' });
  assert.equal(opts.status, 200);
  assert.equal(opts.json.options.rp.id, 'localhost');
  const made = await guest.call('POST', '/api/auth/passkey/register/verify', { challengeId: opts.json.challengeId, response: key.create(opts.json.options.challenge), displayName: 'Ravi' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal(made.json.user.id, guest.id);
  assert.equal(made.json.user.email, null);
  assert.equal(made.json.user.displayName, 'Ravi');

  const login = await ctx.call('POST', '/api/auth/passkey/login/options', {});
  const back = await ctx.call('POST', '/api/auth/passkey/login/verify', { challengeId: login.json.challengeId, response: key.get(login.json.options.challenge) });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  assert.equal(back.json.user.id, guest.id);
  // A challenge works once.
  assert.equal((await ctx.call('POST', '/api/auth/passkey/login/verify', { challengeId: login.json.challengeId, response: key.get(login.json.options.challenge) })).status, 400);

  // The only way into an account with no email can't be removed.
  const mine = await ctx.call('GET', '/api/auth/passkeys', undefined, bearer(back.json.token));
  assert.deepEqual(mine.json.map((p: { id: string }) => p.id), [key.id]);
  assert.equal((await ctx.call('DELETE', `/api/auth/passkeys/${key.id}`, undefined, bearer(back.json.token))).status, 409);

  // An emailed-code account adds a passkey, then signs in with it.
  const asha = await ctx.withCode('asha@example.com');
  const second = authenticator();
  const add = await ctx.call('POST', '/api/auth/passkey/register/options', {}, bearer(asha.json.token));
  const added = await ctx.call('POST', '/api/auth/passkey/register/verify', { challengeId: add.json.challengeId, response: second.create(add.json.options.challenge) }, bearer(asha.json.token));
  assert.equal(added.status, 201);
  assert.deepEqual(added.json, { added: true });
  const l2 = await ctx.call('POST', '/api/auth/passkey/login/options', {});
  const in2 = await ctx.call('POST', '/api/auth/passkey/login/verify', { challengeId: l2.json.challengeId, response: second.get(l2.json.options.challenge) });
  assert.equal(in2.json.user.id, asha.json.user.id);
  assert.equal((await ctx.call('DELETE', `/api/auth/passkeys/${second.id}`, undefined, bearer(asha.json.token))).status, 204, 'it has an email to get in with');

  // Removed: it signs in to nothing.
  const l3 = await ctx.call('POST', '/api/auth/passkey/login/options', {});
  assert.equal((await ctx.call('POST', '/api/auth/passkey/login/verify', { challengeId: l3.json.challengeId, response: second.get(l3.json.options.challenge) })).json.error.code, 'passkey_unknown');
});

test('a passkey answer for the wrong challenge or site is refused', async () => {
  const ctx = setup();
  const key = authenticator();
  const opts = await ctx.call('POST', '/api/auth/passkey/register/options', {});
  const bad = await ctx.call('POST', '/api/auth/passkey/register/verify', { challengeId: opts.json.challengeId, response: key.create('not-the-challenge') });
  assert.equal(bad.json.error.code, 'passkey_invalid');
  const other = setup({ passkey: { rpId: 'localhost', rpName: 'Melody', origins: ['https://melody.aashita.ai'] } });
  const o2 = await other.call('POST', '/api/auth/passkey/register/options', {});
  assert.equal((await other.call('POST', '/api/auth/passkey/register/verify', { challengeId: o2.json.challengeId, response: key.create(o2.json.options.challenge) })).json.error.code, 'passkey_invalid');
});

// ---------- counts ----------

test('every sign-up and sign-in is counted, and only admins with a proven email see the counts', async () => {
  const ctx = setup();
  await deviceGuest(ctx);
  await ctx.call('POST', '/api/auth/signup', { email: 'pw@example.com', password: 'password-1' });
  await ctx.call('POST', '/api/auth/login', { email: 'pw@example.com', password: 'password-1' });
  await ctx.call('POST', '/api/auth/login', { email: 'pw@example.com', password: 'wrong-password' });
  await ctx.withCode('fan@example.com');
  await ctx.withCode('fan@example.com');

  // A password account with the admin's email is not the admin.
  const fake = await ctx.call('POST', '/api/auth/signup', { email: 'boss@aashita.ai', password: 'password-1' });
  assert.equal((await ctx.call('GET', '/api/admin/auth-stats', undefined, bearer(fake.json.token))).status, 403);
  assert.equal((await ctx.call('GET', '/api/me', undefined, bearer(fake.json.token))).json.admin, undefined);
  const fan = await ctx.withCode('fan@example.com');
  assert.equal((await ctx.call('GET', '/api/admin/auth-stats', undefined, bearer(fan.json.token))).status, 403);

  const boss = await ctx.withCode('boss@aashita.ai');
  assert.equal((await ctx.call('GET', '/api/me', undefined, bearer(boss.json.token))).json.admin, true);
  const stats = await ctx.call('GET', '/api/admin/auth-stats?days=7', undefined, bearer(boss.json.token));
  assert.equal(stats.status, 200);
  const total = (kind: string, method: string) => stats.json.totals.find((t: { kind: string; method: string }) => t.kind === kind && t.method === method)?.count ?? 0;
  assert.equal(total('guest', 'guest'), 1);
  assert.equal(total('signup', 'password'), 2);
  assert.equal(total('signin', 'password'), 1, 'a wrong password is not a sign-in');
  assert.equal(total('signup', 'email_code'), 1);
  assert.equal(total('signin', 'email_code'), 3, 'fan twice, and boss taking over the password account');
  assert.equal(stats.json.timeZone, 'Asia/Kolkata');
  assert.ok(stats.json.days.length > 0);
  assert.match(stats.json.days[0].day, /^\d{4}-\d{2}-\d{2}$/);
});
