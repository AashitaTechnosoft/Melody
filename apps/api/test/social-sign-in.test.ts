/** Signing in with Apple, Discord, Facebook, Microsoft and a phone number. The providers are stood in for. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto';
import { appleSignIn, discordSignIn, facebookSignIn, loadSocialSignIn, microsoftSignIn } from '../src/social.ts';
import { loadSmsSender, msg91Sms, twilioSms, type SmsSender } from '../src/sms.ts';
import { mockSongs } from '../src/shared.ts';
import { mockAudioUrls } from '../src/music/mock.ts';
import { BASE, deviceGuest, makeApp } from './helpers.ts';

const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const REDIRECT = 'http://localhost:3001/auth/callback';

/** A provider's server: answers by the URL's path, and keeps what it was asked. */
function fakeProvider(answers: Record<string, unknown>, status = 200) {
  const asked: { url: URL; init: RequestInit }[] = [];
  const http = (async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(url);
    asked.push({ url: u, init });
    const body = answers[u.pathname];
    return body === undefined ? new Response('{"error":"nope"}', { status: 404 }) : new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { http, asked };
}

const oauth = (provider: string, more: Record<string, unknown> = {}) => ({ provider, code: 'one-time-code', redirectUri: REDIRECT, ...more });

// ---------- what the sign-in page is told ----------

test('auth options list the providers that are set up', async () => {
  const social = loadSocialSignIn({ APPLE_CLIENT_ID: 'com.example.web', DISCORD_CLIENT_ID: 'd1', DISCORD_CLIENT_SECRET: 's', FACEBOOK_APP_ID: 'f1', MICROSOFT_CLIENT_SECRET: 's' });
  const sms = loadSmsSender({}, { production: false });
  const options = (await makeApp({ privateGuests, social, sms }).call('GET', '/api/auth-options')).json;
  // Facebook has no secret and Microsoft no id: left out.
  assert.deepEqual(options, { google: null, passkeys: true, emailCode: false, apple: { clientId: 'com.example.web' }, discord: { clientId: 'd1' }, phone: true });
});

test('a provider that is not set up says so', async () => {
  const { call } = makeApp({ privateGuests });
  for (const [path, body] of [
    ['/api/auth/apple', { idToken: 'x'.repeat(40) }],
    ['/api/auth/oauth', oauth('discord')],
    ['/api/auth/oauth', oauth('microsoft')],
  ] as const) {
    const r = await call('POST', path, body);
    assert.equal(r.status, 503, path);
    assert.equal(r.json.error.code, 'provider_off');
  }
  assert.equal((await call('POST', '/api/auth/oauth', oauth('github'))).status, 400);
});

// ---------- Apple ----------

const APPLE_ID = 'com.example.web';

function appleKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'a1', alg: 'RS256', use: 'sig' };
  const token = (claims: Record<string, unknown>) => {
    const now = Math.floor(Date.now() / 1000);
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = part({ alg: 'RS256', kid: 'a1' });
    const body = part({ iss: 'https://appleid.apple.com', aud: APPLE_ID, iat: now, exp: now + 600, email_verified: 'true', ...claims });
    return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
  };
  return { apple: appleSignIn(APPLE_ID, { fetchCerts: async () => ({ keys: [jwk] }) }), token };
}

test('Apple: makes the account once, with the name sent the first time', async () => {
  const { apple, token } = appleKeys();
  const { call } = makeApp({ privateGuests, social: { apple } });
  const first = await call('POST', '/api/auth/apple', { idToken: token({ sub: 'ap-1', email: 'Nila@Example.com' }), name: 'Nila Rao' });
  assert.equal(first.status, 201);
  assert.equal(first.json.user.email, 'nila@example.com');
  assert.equal(first.json.user.displayName, 'Nila Rao');
  // Later sign-ins carry no name and may carry no email: the account is found by Apple's id.
  const again = await call('POST', '/api/auth/apple', { idToken: token({ sub: 'ap-1' }) });
  assert.equal(again.status, 200);
  assert.equal(again.json.user.id, first.json.user.id);
});

test('Apple: a checked email joins the account that has it; bad tokens are refused', async () => {
  const { apple, token } = appleKeys();
  const { call } = makeApp({ privateGuests, social: { apple } });
  const made = await call('POST', '/api/auth/signup', { email: 'ravi@example.com', password: 'longenough' });
  const r = await call('POST', '/api/auth/apple', { idToken: token({ sub: 'ap-2', email: 'ravi@example.com' }) });
  assert.equal(r.json.user.id, made.json.user.id);
  // The unchecked password ends, with the session it opened (as with Google).
  assert.equal((await call('GET', '/api/me', undefined, bearer(made.json.token))).status, 401);

  const now = Math.floor(Date.now() / 1000);
  for (const idToken of [token({ sub: 'x', aud: 'another.app' }), token({ sub: 'x', iss: 'https://evil.example' }), token({ sub: 'x', exp: now - 600 }), appleKeys().token({ sub: 'x' })]) {
    const bad = await call('POST', '/api/auth/apple', { idToken });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error.code, 'sign_in_failed');
  }
});

// ---------- Discord, Facebook, Microsoft ----------

test('Discord: trades the code with the secret, and joins an account by a verified email', async () => {
  const server = fakeProvider({ '/api/oauth2/token': { access_token: 'at-1' }, '/api/users/@me': { id: '42', email: 'ravi@example.com', verified: true, global_name: 'Ravi' } });
  const { call } = makeApp({ privateGuests, social: { discord: discordSignIn('d1', 'shh', server.http) } });
  const made = await call('POST', '/api/auth/signup', { email: 'ravi@example.com', password: 'longenough' });
  const r = await call('POST', '/api/auth/oauth', oauth('discord', { codeVerifier: 'v'.repeat(43) }));
  assert.equal(r.status, 200);
  assert.equal(r.json.user.id, made.json.user.id);
  const sent = server.asked[0].init.body as URLSearchParams;
  assert.deepEqual([sent.get('code'), sent.get('client_secret'), sent.get('redirect_uri'), sent.get('code_verifier')], ['one-time-code', 'shh', REDIRECT, 'v'.repeat(43)]);
  assert.equal((server.asked[1].init.headers as Record<string, string>).Authorization, 'Bearer at-1');
});

test('Discord: an unverified email never joins an account, and is not saved on a new one', async () => {
  const me = { id: '7', email: 'ravi@example.com', verified: false, username: 'someone' };
  const server = fakeProvider({ '/api/oauth2/token': { access_token: 'at' }, '/api/users/@me': me });
  const social = { discord: discordSignIn('d1', 'shh', server.http) };
  const taken = makeApp({ privateGuests, social });
  await taken.call('POST', '/api/auth/signup', { email: 'ravi@example.com', password: 'longenough' });
  const refused = await taken.call('POST', '/api/auth/oauth', oauth('discord'));
  assert.equal(refused.status, 409);
  assert.equal(refused.json.error.code, 'email_taken');
  // The password still works: nothing about the account changed.
  assert.equal((await taken.call('POST', '/api/auth/login', { email: 'ravi@example.com', password: 'longenough' })).status, 200);

  const fresh = await makeApp({ privateGuests, social }).call('POST', '/api/auth/oauth', oauth('discord'));
  assert.equal(fresh.status, 201);
  assert.equal(fresh.json.user.email, null);
  assert.equal(fresh.json.user.displayName, 'someone');
});

test('Facebook: signs in by its own id, and its email never joins an account', async () => {
  const server = fakeProvider({ '/oauth/access_token': { access_token: 'fb-at' }, '/me': { id: 'f-9', name: 'Meera', email: 'meera@example.com' } });
  const { call } = makeApp({ privateGuests, social: { facebook: facebookSignIn('app-1', 'shh', server.http) } });
  const first = await call('POST', '/api/auth/oauth', oauth('facebook'));
  assert.equal(first.status, 201);
  assert.equal(first.json.user.email, null);
  assert.equal(first.json.user.displayName, 'Meera');
  const again = await call('POST', '/api/auth/oauth', oauth('facebook'));
  assert.equal(again.status, 200);
  assert.equal(again.json.user.id, first.json.user.id);
  assert.equal(server.asked[1].url.searchParams.get('appsecret_proof'), createHmac('sha256', 'shh').update('fb-at').digest('hex'));
});

test('Microsoft: the email counts only from a personal account or a domain Microsoft checked', async () => {
  const run = async (claims: Record<string, unknown>) => {
    const idToken = `h.${Buffer.from(JSON.stringify({ aud: 'ms-1', sub: 'm-1', ...claims })).toString('base64url')}.s`;
    const server = fakeProvider({ '/common/oauth2/v2.0/token': { id_token: idToken } });
    const { call } = makeApp({ privateGuests, social: { microsoft: microsoftSignIn('ms-1', 'shh', server.http) } });
    return call('POST', '/api/auth/oauth', oauth('microsoft'));
  };
  const personal = await run({ tid: '9188040d-6c67-4c5b-b112-36a304b66dad', email: 'a@outlook.com', name: 'A' });
  assert.equal(personal.json.user.email, 'a@outlook.com');
  assert.equal((await run({ tid: 'some-company', email: 'ceo@bigco.com' })).json.user.email, null);
  assert.equal((await run({ tid: 'some-company', email: 'b@bigco.com', xms_edov: true })).json.user.email, 'b@bigco.com');
  assert.equal((await run({ aud: 'another-app' })).status, 401);
});

test('a code the provider refuses signs nobody in', async () => {
  const server = fakeProvider({ '/api/oauth2/token': { error: 'invalid_grant' } }, 400);
  const { call } = makeApp({ privateGuests, social: { discord: discordSignIn('d1', 'shh', server.http) } });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const r = await call('POST', '/api/auth/oauth', oauth('discord'));
    assert.equal(r.status, 401);
    assert.equal(r.json.error.code, 'sign_in_failed');
    assert.ok(!JSON.stringify(r.json).includes('invalid_grant'), 'the provider’s reason stays in the log');
  } finally {
    console.warn = warn;
  }
});

// ---------- phone ----------

function fakeSms(perHour = 200, fail = false) {
  const sent: { to: string; code: string }[] = [];
  const sms: SmsSender = {
    name: 'fake',
    perHour,
    async send({ to, code }) {
      if (fail) throw new Error('down');
      sent.push({ to, code });
    },
  };
  return { sms, sent };
}

test('phone: the code from the SMS makes the account once, then signs in to it', async () => {
  const { sms, sent } = fakeSms();
  const { call, repo } = makeApp({ privateGuests, sms });
  const start = await call('POST', '/api/auth/phone/start', { phone: '+91 98765-43210' });
  assert.equal(start.status, 200);
  assert.deepEqual(start.json, { sentTo: '+919876543210', expiresInMinutes: 10 });
  assert.equal(sent[0].to, '+919876543210');

  const wrong = await call('POST', '/api/auth/phone/verify', { phone: '+919876543210', code: sent[0].code === '000000' ? '111111' : '000000' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error.code, 'code_invalid');

  const first = await call('POST', '/api/auth/phone/verify', { phone: '+919876543210', code: sent[0].code });
  assert.equal(first.status, 201);
  assert.equal(first.json.user.email, null);
  assert.equal(first.json.user.displayName, 'Singer');
  // A code works once.
  assert.equal((await call('POST', '/api/auth/phone/verify', { phone: '+919876543210', code: sent[0].code })).status, 401);

  await call('POST', '/api/auth/phone/start', { phone: '+919876543210' });
  const again = await call('POST', '/api/auth/phone/verify', { phone: '+919876543210', code: sent[1].code });
  assert.equal(again.status, 200);
  assert.equal(again.json.user.id, first.json.user.id);

  // The phone is a way in of its own, so the last passkey of an account with no email may go.
  await repo.savePasskey({ id: 'pk-1', userId: first.json.user.id, publicKey: new Uint8Array(), counter: 0, transports: [] });
  assert.equal((await call('DELETE', '/api/profile/passkeys/pk-1', undefined, bearer(again.json.token))).status, 204);
});

test('phone: a device guest becomes the account, keeping its songs', async () => {
  const { sms, sent } = fakeSms();
  const { call } = makeApp({ privateGuests, sms });
  const guest = await deviceGuest({ call });
  const songs = (await guest.call('GET', '/api/songs')).json.length;
  await guest.call('POST', '/api/auth/phone/start', { phone: '+14155550100' });
  const r = await guest.call('POST', '/api/auth/phone/verify', { phone: '+14155550100', code: sent[0].code });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.id, guest.id);
  assert.equal(r.json.guestKept, true);
  assert.equal((await call('GET', '/api/songs', undefined, bearer(r.json.token))).json.length, songs);
});

test('phone: limits on SMS, bad numbers, a sender that fails, and off without one', async () => {
  const { sms, sent } = fakeSms();
  const { call } = makeApp({ privateGuests, sms });
  const start = (phone: string) => call('POST', '/api/auth/phone/start', { phone });
  for (let i = 0; i < 3; i++) assert.equal((await start('+919999999999')).status, 200);
  assert.equal((await start('+919999999999')).status, 429);
  assert.equal(sent.length, 3);
  for (const phone of ['9876543210', '+0123456789', 'call me']) assert.equal((await start(phone)).status, 400, phone);

  const warn = console.warn;
  console.warn = () => {};
  try {
    const busy = makeApp({ privateGuests, sms: fakeSms(2).sms });
    const to = (n: number) => busy.call('POST', '/api/auth/phone/start', { phone: `+9190000000${n}0` });
    assert.equal((await to(1)).status, 200);
    assert.equal((await to(2)).status, 200);
    assert.equal((await to(3)).status, 429);

    const down = await makeApp({ privateGuests, sms: fakeSms(200, true).sms }).call('POST', '/api/auth/phone/start', { phone: '+919999999999' });
    assert.equal(down.status, 502);
    assert.equal(down.json.error.code, 'sms_not_sent');
  } finally {
    console.warn = warn;
  }

  const off = makeApp({ privateGuests });
  const r = await off.call('POST', '/api/auth/phone/start', { phone: '+919999999999' });
  assert.equal(r.status, 404);
  assert.equal(r.json.error.code, 'phone_off');
});

test('phone: senders from the environment, and what they send', async () => {
  assert.equal(loadSmsSender({}, { production: true }), undefined);
  assert.match(loadSmsSender({}, { production: false })?.name ?? '', /^log/);
  assert.equal(loadSmsSender({ TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+15550000000' }, { production: true })?.name, 'Twilio');
  assert.equal(loadSmsSender({ MSG91_AUTH_KEY: 'k', MSG91_TEMPLATE_ID: 'tp' }, { production: true })?.name, 'MSG91');
  assert.equal(loadSmsSender({ MSG91_AUTH_KEY: 'k', MSG91_TEMPLATE_ID: 'tp', SMS_HOURLY_LIMIT: '20' }, { production: true })?.perHour, 20);

  const twilio = fakeProvider({ '/2010-04-01/Accounts/AC1/Messages.json': { sid: 'SM1' } });
  await twilioSms('AC1', 't', '+15550000000', twilio.http)({ to: '+919876543210', code: '123456', minutes: 10 });
  const form = twilio.asked[0].init.body as URLSearchParams;
  assert.deepEqual([form.get('To'), form.get('From')], ['+919876543210', '+15550000000']);
  assert.match(form.get('Body')!, /123456/);

  const msg91 = fakeProvider({ '/api/v5/otp': { type: 'success' } });
  await msg91Sms('k', 'tp', msg91.http)({ to: '+919876543210', code: '123456', minutes: 10 });
  const q = msg91.asked[0].url.searchParams;
  assert.deepEqual([q.get('mobile'), q.get('otp'), q.get('template_id'), q.get('authkey')], ['919876543210', '123456', 'tp', null]);
  const refused = fakeProvider({ '/api/v5/otp': { type: 'error', message: 'bad template' } });
  await assert.rejects(msg91Sms('k', 'tp', refused.http)({ to: '+919876543210', code: '123456', minutes: 10 }), /bad template/);
});
