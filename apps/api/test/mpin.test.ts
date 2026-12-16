/** Signing in with an MPIN: an email code once, then 6 digits the person sets. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CodeEmail, Mailer } from '../src/email-code.ts';
import { mockSongs } from '../src/shared.ts';
import { mockAudioUrls } from '../src/music/mock.ts';
import { BASE, deviceGuest, makeApp } from './helpers.ts';

const privateGuests = { demoSongs: mockSongs, audioFor: (s: (typeof mockSongs)[number]) => mockAudioUrls(BASE, s) };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

function fakeMailer() {
  const sent: CodeEmail[] = [];
  const mailer: Mailer = {
    name: 'test',
    async send(msg) {
      sent.push(msg);
    },
  };
  return { mailer, sent, code: () => sent.at(-1)!.code };
}

function setup(now?: () => Date) {
  const mail = fakeMailer();
  const { call } = makeApp({ privateGuests, mailer: mail.mailer, now });
  const emailSignIn = async (email: string) => {
    assert.equal((await call('POST', '/api/auth/email/start', { email })).status, 200);
    const r = await call('POST', '/api/auth/email/verify', { email, code: mail.code() });
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.json));
    return r;
  };
  const method = async (email: string) => (await call('POST', '/api/auth/email/method', { email })).json.method;
  const setPin = (token: string, pin: string) => call('POST', '/api/auth/pin', { pin }, bearer(token));
  const pinLogin = (email: string, pin: string) => call('POST', '/api/auth/pin/login', { email, pin });
  return { call, mail, emailSignIn, method, setPin, pinLogin };
}

test('MPIN: set after the email code, then sign in with it', async () => {
  const { emailSignIn, method, setPin, pinLogin } = setup();
  const r = await emailSignIn('asha@example.com');
  assert.equal(r.json.setPin, true);
  assert.equal((await setPin(r.json.token, '482913')).status, 204);
  assert.equal(await method('Asha@Example.com'), 'pin');
  const login = await pinLogin('asha@example.com', '482913');
  assert.equal(login.status, 200, JSON.stringify(login.json));
  assert.equal(login.json.user.id, r.json.user.id);
  assert.ok(login.json.token);
});

test('MPIN: new email and no MPIN get a code', async () => {
  const { emailSignIn, method } = setup();
  assert.equal(await method('nobody@example.com'), 'code');
  await emailSignIn('ravi@example.com');
  assert.equal(await method('ravi@example.com'), 'code');
});

test('MPIN: method works when the mailer is off', async () => {
  const { call } = makeApp({ privateGuests });
  const r = await call('POST', '/api/auth/email/method', { email: 'x@example.com' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { method: 'code' });
});

test('MPIN: five wrong tries lock it until an email code', async () => {
  const { emailSignIn, method, setPin, pinLogin } = setup();
  const r = await emailSignIn('lock@example.com');
  await setPin(r.json.token, '482913');
  const messages: string[] = [];
  for (let i = 0; i < 4; i++) {
    const w = await pinLogin('lock@example.com', '000001');
    assert.equal(w.status, 401);
    assert.equal(w.json.error.code, 'pin_invalid');
    messages.push(w.json.error.message);
  }
  assert.match(messages[0]!, /4 tries left\.$/);
  assert.match(messages[3]!, /1 try left\.$/);
  const fifth = await pinLogin('lock@example.com', '000001');
  assert.equal(fifth.status, 423);
  assert.equal(fifth.json.error.code, 'pin_locked');
  assert.equal((await pinLogin('lock@example.com', '482913')).status, 423, 'the right MPIN does not open a lock');
  assert.equal(await method('lock@example.com'), 'code');
  // An email code alone does not unlock it.
  const again = await emailSignIn('lock@example.com');
  assert.equal(await method('lock@example.com'), 'code');
  assert.equal((await pinLogin('lock@example.com', '482913')).status, 423);
  assert.equal((await setPin(again.json.token, '739104')).status, 204);
  assert.equal(await method('lock@example.com'), 'pin');
  assert.equal((await pinLogin('lock@example.com', '739104')).status, 200);
});

test('MPIN: a right MPIN resets the wrong tries', async () => {
  const { emailSignIn, setPin, pinLogin } = setup();
  const r = await emailSignIn('reset@example.com');
  await setPin(r.json.token, '482913');
  for (let i = 0; i < 3; i++) assert.equal((await pinLogin('reset@example.com', '000001')).status, 401);
  assert.equal((await pinLogin('reset@example.com', '482913')).status, 200);
  for (let i = 0; i < 4; i++) assert.equal((await pinLogin('reset@example.com', '000001')).status, 401);
});

test('MPIN: unknown email or a guest is pin_invalid and counts nothing', async () => {
  const { call, emailSignIn, setPin, pinLogin } = setup();
  for (let i = 0; i < 7; i++) {
    const w = await pinLogin('ghost@example.com', '482913');
    assert.equal(w.status, 401);
    assert.equal(w.json.error.code, 'pin_invalid');
    assert.equal(w.json.error.message, 'That email and MPIN don’t match.');
  }
  // An account with no MPIN yet: the same, and nothing counts up for later.
  const r = await emailSignIn('nopin@example.com');
  for (let i = 0; i < 6; i++) assert.equal((await pinLogin('nopin@example.com', '482913')).status, 401);
  await setPin(r.json.token, '482913');
  assert.equal((await pinLogin('nopin@example.com', '482913')).status, 200);
  // A device guest has no email to sign in with.
  const guest = await deviceGuest({ call });
  assert.equal((await guest.call('POST', '/api/auth/pin', { pin: '482913' })).status, 401);
});

test('MPIN: only a fresh email-code session can set one', async () => {
  let t = Date.parse('2026-12-16T10:00:00Z');
  const { call, emailSignIn, setPin, pinLogin } = setup(() => new Date(t));
  const signup = await call('POST', '/api/auth/signup', { email: 'pw@example.com', password: 'longenough' });
  assert.equal(signup.status, 201);
  const s = await setPin(signup.json.token, '482913');
  assert.equal(s.status, 403);
  assert.equal(s.json.error.code, 'pin_setup_expired');

  const r = await emailSignIn('fresh@example.com');
  assert.equal((await setPin(r.json.token, '482913')).status, 204);
  const login = await pinLogin('fresh@example.com', '482913');
  assert.equal((await setPin(login.json.token, '739104')).status, 403, 'an MPIN session cannot set a new MPIN');

  const late = await emailSignIn('late@example.com');
  t += 31 * 60_000;
  assert.equal((await setPin(late.json.token, '482913')).status, 403, 'past 30 minutes');

  assert.equal((await call('POST', '/api/auth/pin', { pin: '482913' })).status, 401, 'no session');
});

test('MPIN: weak ones are refused', async () => {
  const { emailSignIn, setPin } = setup();
  const r = await emailSignIn('weak@example.com');
  for (const pin of ['111111', '123456', '654321', '12345', '12a456', '1234567']) {
    const w = await setPin(r.json.token, pin);
    assert.equal(w.status, 400, pin);
    assert.equal(w.json.error.code, 'pin_weak', pin);
  }
  assert.equal((await setPin(r.json.token, '482913')).status, 204);
});

test('MPIN: the old password route never takes the MPIN', async () => {
  const { call, emailSignIn, setPin } = setup();
  const r = await emailSignIn('pwd@example.com');
  assert.equal((await setPin(r.json.token, '482913')).status, 204);
  assert.equal((await call('POST', '/api/auth/login', { email: 'pwd@example.com', password: '482913' })).status, 401);
});

test('MPIN: guesses sent all at once still get five tries in all', async () => {
  const { emailSignIn, setPin, pinLogin } = setup();
  const r = await emailSignIn('burst@example.com');
  await setPin(r.json.token, '482913');
  const guesses = Array.from({ length: 20 }, (_, i) => String(100000 + i));
  const all = await Promise.all([...guesses, '482913'].map((pin) => pinLogin('burst@example.com', pin)));
  const tried = all.filter((x) => x.status !== 423).length;
  assert.ok(tried <= 5, `${tried} guesses were checked`);
  assert.equal(all.at(-1)!.status, 423, 'the right MPIN after the fifth wrong one is refused');
});

test('MPIN: a session that ended does not get in the way of an MPIN sign-in', async () => {
  const { call, emailSignIn, setPin } = setup();
  const r = await emailSignIn('ended@example.com');
  await setPin(r.json.token, '482913');
  const login = await call('POST', '/api/auth/pin/login', { email: 'ended@example.com', pin: '482913' }, bearer('no-such-token'));
  assert.equal(login.status, 200, JSON.stringify(login.json));
});

test('MPIN: common patterns are refused', async () => {
  const { emailSignIn, setPin } = setup();
  const r = await emailSignIn('pattern@example.com');
  for (const pin of ['234567', '987654', '890123', '123123', '121212', '112233', '123321', '147258', '159753', '789456', '696969']) {
    const w = await setPin(r.json.token, pin);
    assert.equal(w.status, 400, pin);
  }
  for (const pin of ['482913', '739104', '205871']) assert.equal((await setPin(r.json.token, pin)).status, 204, pin);
});
