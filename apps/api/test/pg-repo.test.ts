/**
 * PgRepo against a real Postgres. Skipped unless TEST_DATABASE_URL is set; the database is
 * wiped (public schema dropped) first, so never point it at data you want to keep.
 *   createdb songmate_test && TEST_DATABASE_URL=postgres://localhost:5432/songmate_test npm test -w api
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { migrate } from '../src/db/migrate.ts';
import { PgRepo } from '../src/db/pg-repo.ts';
import { EmailTakenError, GUEST_USER_ID, MAX_PUSH_SUBSCRIPTIONS, practiceDay } from '../src/repo.ts';
import { OutOfCreditsError, setBillingEnabled } from '../src/billing.ts';

setBillingEnabled(true);
import { mockSongs } from '../src/shared.ts';
import type { Exercise, Song } from '../src/shared.ts';
import { profile } from './helpers.ts';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'TEST_DATABASE_URL not set' };
let pool: pg.Pool;
let repo: PgRepo;

before(async () => {
  if (!url) return;
  pool = new pg.Pool({ connectionString: url });
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(pool, () => {});
  repo = new PgRepo(pool);
});
after(async () => {
  await pool?.end();
});

test('migrations are idempotent', opts, async () => {
  assert.deepEqual(await migrate(pool, () => {}), []);
});

test('users and sessions', opts, async () => {
  const u = await repo.createUser({ email: 'A@Example.test', passwordHash: 'h', displayName: 'A' });
  await assert.rejects(repo.createUser({ email: 'a@example.test', passwordHash: 'h', displayName: 'B' }), EmailTakenError);
  assert.equal((await repo.getUserByEmail('a@EXAMPLE.test'))?.id, u.id);
  assert.equal((await repo.getUser(GUEST_USER_ID))?.isGuest, true);
  await repo.createSession('t1', u.id, new Date(Date.now() + 60_000));
  await repo.createSession('t2', u.id, new Date(Date.now() - 1000));
  assert.equal(await repo.userIdForSession('t1'), u.id);
  assert.equal(await repo.userIdForSession('t2'), undefined);
  await repo.deleteSession('t1');
  assert.equal(await repo.userIdForSession('t1'), undefined);
});

test('Google ids, passkeys and passkey challenges', opts, async () => {
  const g = await repo.createUser({ email: 'goog@example.test', passwordHash: null, displayName: 'G', googleSub: 'sub-1' });
  assert.equal((await repo.getUserByGoogleSub('sub-1'))?.id, g.id);
  assert.equal((await repo.getUserByEmail('goog@example.test'))?.passwordHash, null);
  const e = await repo.createUser({ email: 'mail@example.test', passwordHash: 'h', displayName: 'M' });
  await repo.linkGoogle(e.id, 'sub-2');
  assert.equal((await repo.getUserByGoogleSub('sub-2'))?.id, e.id);
  await repo.createSession('t-e', e.id, new Date(Date.now() + 60_000));
  await repo.dropPassword(e.id);
  assert.equal((await repo.getUserByEmail('mail@example.test'))?.passwordHash, null);
  assert.equal(await repo.userIdForSession('t-e'), undefined);
  assert.equal(await repo.getUserByGoogleSub('nobody'), undefined);
  const guest = await repo.createGuest();
  assert.equal((await repo.upgradeGuest(guest.id, { email: 'gg@example.test', passwordHash: null, displayName: 'GG', googleSub: 'sub-3' }))?.isGuest, false);
  assert.equal((await repo.getUserByGoogleSub('sub-3'))?.id, guest.id);

  await repo.savePasskey({ id: 'cred-1', userId: g.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal', 'hybrid'] });
  const pk = await repo.getPasskey('cred-1');
  assert.deepEqual([pk?.userId, [...pk!.publicKey], pk?.counter, pk?.transports, pk?.lastUsedAt], [g.id, [1, 2, 3], 0, ['internal', 'hybrid'], null]);
  await repo.usedPasskey('cred-1', 7);
  assert.equal((await repo.getPasskey('cred-1'))?.counter, 7);
  assert.ok((await repo.getPasskey('cred-1'))?.lastUsedAt);
  assert.equal((await repo.listPasskeys(g.id)).length, 1);
  assert.equal(await repo.deletePasskey(e.id, 'cred-1'), false, 'only the owner');
  assert.equal(await repo.deletePasskey(g.id, 'cred-1'), true);
  assert.equal(await repo.getPasskey('cred-1'), undefined);

  await repo.saveChallenge({ id: 'c1', challenge: 'abc', purpose: 'register', email: 'new@example.test', displayName: 'N', expiresAt: new Date(Date.now() + 60_000) });
  await repo.saveChallenge({ id: 'c2', challenge: 'def', purpose: 'login', expiresAt: new Date(Date.now() - 1000) });
  const c1 = await repo.takeChallenge('c1');
  assert.deepEqual([c1?.challenge, c1?.purpose, c1?.email, c1?.displayName, c1?.userId], ['abc', 'register', 'new@example.test', 'N', undefined]);
  assert.equal(await repo.takeChallenge('c1'), undefined, 'used once');
  assert.equal(await repo.takeChallenge('c2'), undefined, 'expired');

  // A register challenge for a new account with no email.
  await repo.saveChallenge({ id: 'c3', challenge: 'ghi', purpose: 'register', expiresAt: new Date(Date.now() + 60_000) });
  const c3 = await repo.takeChallenge('c3');
  assert.deepEqual([c3?.challenge, c3?.email, c3?.displayName, c3?.userId], ['ghi', undefined, undefined, undefined]);
});

test('passkey-only accounts: no email and no password, new or from a device guest', opts, async () => {
  const a = await repo.createUser({ email: null, passwordHash: null, displayName: 'Singer' });
  const b = await repo.createUser({ passwordHash: null, displayName: 'Noor' });
  assert.deepEqual([a.email, a.isGuest, b.email, b.isGuest], [null, false, null, false]);
  assert.notEqual(a.id, b.id, 'many accounts may have no email');
  const guest = await repo.createGuest();
  await repo.saveSong(guest.id, { ...mockSongs[0]!, id: 'song-passkey-guest', lines: [] });
  await repo.createSession('t-pk-guest', guest.id, new Date(Date.now() + 60_000));
  const up = await repo.upgradeGuest(guest.id, { email: null, passwordHash: null, displayName: 'Kid' });
  assert.deepEqual([up?.id, up?.email, up?.isGuest, up?.displayName], [guest.id, null, false, 'Kid']);
  assert.equal((await repo.getSong(guest.id, 'song-passkey-guest'))?.id, 'song-passkey-guest', 'the guest keeps its songs');
  assert.equal(await repo.userIdForSession('t-pk-guest'), undefined, 'guest sessions end');
});

test('email codes: used once, replaced by a new one, gone after too many wrong tries or once expired', opts, async () => {
  const soon = () => new Date(Date.now() + 60_000);
  await repo.saveEmailCode('code@example.test', 'aa11', soon());
  assert.equal(await repo.useEmailCode('code@example.test', 'bb22', 3), false, 'wrong code');
  assert.equal(await repo.useEmailCode('other@example.test', 'aa11', 3), false, 'another email');
  assert.equal(await repo.useEmailCode('CODE@example.test', 'aa11', 3), true, 'any case of the email');
  assert.equal(await repo.useEmailCode('code@example.test', 'aa11', 3), false, 'used once');

  // A new code replaces the old one, and its tries start over.
  await repo.saveEmailCode('code@example.test', 'cc33', soon());
  assert.equal(await repo.useEmailCode('code@example.test', 'ffff', 3), false);
  assert.equal(await repo.useEmailCode('code@example.test', 'ffff', 3), false);
  await repo.saveEmailCode('code@example.test', 'dd44', soon());
  assert.equal(await repo.useEmailCode('code@example.test', 'cc33', 3), false, 'the old code no longer works');
  assert.equal(await repo.useEmailCode('code@example.test', 'ffff', 3), false);
  assert.equal(await repo.useEmailCode('code@example.test', 'dd44', 3), true, 'two wrong tries of three leave it');

  await repo.saveEmailCode('code@example.test', 'ee55', soon());
  for (let i = 0; i < 3; i++) assert.equal(await repo.useEmailCode('code@example.test', 'ffff', 3), false);
  assert.equal(await repo.useEmailCode('code@example.test', 'ee55', 3), false, 'gone after 3 wrong tries');
  assert.equal((await pool.query("select 1 from email_codes where email = 'code@example.test'")).rowCount, 0);

  await repo.saveEmailCode('late@example.test', 'aa11', new Date(Date.now() - 1000));
  assert.equal(await repo.useEmailCode('late@example.test', 'aa11', 3), false, 'expired');
  assert.equal((await pool.query("select 1 from email_codes where email = 'late@example.test'")).rowCount, 0, 'and removed');
  // Expired codes are cleared when a new one is saved.
  await repo.saveEmailCode('late@example.test', 'aa11', new Date(Date.now() - 1000));
  await repo.saveEmailCode('fresh@example.test', 'aa11', soon());
  assert.equal((await pool.query("select 1 from email_codes where email = 'late@example.test'")).rowCount, 0);
});

test('device guests: created, upgraded once (email taken is refused), seen, swept and deleted with their rows', opts, async () => {
  const g = await repo.createGuest();
  assert.equal(g.isGuest, true);
  assert.equal(g.email, null);
  await repo.saveSong(g.id, { ...mockSongs[0]!, id: 'song-guest', lines: [] });
  await repo.createUser({ email: 'taken@example.test', passwordHash: 'h', displayName: 'T' });
  await assert.rejects(repo.upgradeGuest(g.id, { email: 'TAKEN@example.test', passwordHash: 'h', displayName: 'G' }), EmailTakenError);
  assert.equal(await repo.upgradeGuest(GUEST_USER_ID, { email: 'shared@example.test', passwordHash: 'h', displayName: 'S' }), undefined);

  const old = await repo.createGuest();
  await pool.query("update users set last_seen_at = now() - interval '200 days' where id = $1", [old.id]);
  await pool.query("update users set last_seen_at = now() - interval '300 days' where id = $1", [GUEST_USER_ID]);
  const cutoff = new Date(Date.now() - 100 * 86_400_000);
  assert.deepEqual(await repo.staleGuests(cutoff, 10), [old.id]);
  await pool.query("update users set last_seen_at = now() - interval '200 days' where id = $1", [g.id]);
  await repo.touchUser(g.id);
  assert.deepEqual(await repo.staleGuests(cutoff, 10), [old.id], 'touched again: not stale');

  const up = await repo.upgradeGuest(g.id, { email: 'g@example.test', passwordHash: 'h2', displayName: 'G' });
  assert.equal(up?.id, g.id);
  assert.equal(up?.isGuest, false);
  assert.equal(await repo.upgradeGuest(g.id, { email: 'g2@example.test', passwordHash: 'h', displayName: 'G' }), undefined, 'only once');
  assert.equal((await repo.getSong(g.id, 'song-guest'))?.id, 'song-guest');

  await repo.saveSong(old.id, { ...mockSongs[0]!, id: 'song-old', lines: [] });
  await repo.deleteUser(old.id);
  assert.equal(await repo.getUser(old.id), undefined);
  assert.equal(await repo.getSongById('song-old'), undefined);
  await repo.deleteSong(g.id, 'song-guest');
});

test('songs round-trip exactly, are scoped by user, and cascade on delete', opts, async () => {
  const u = await repo.createUser({ email: 's@example.test', passwordHash: 'h', displayName: 'S' });
  const song: Song = { ...structuredClone(mockSongs[0]), audio: { full: 'http://x/full.wav', maleVocal: 'http://x/m.wav' } };
  // Word times on one line, none on the others.
  const first = song.lines[0];
  first.words = first.text.split(/\s+/).map((_, i) => ({ startMs: first.startMs + i * 300, endMs: first.startMs + i * 300 + 250 }));
  const saved = await repo.saveSong(u.id, song);
  assert.deepEqual(saved, { ...song, createdAt: new Date(song.createdAt).toISOString() });
  assert.equal(await repo.getSong(GUEST_USER_ID, song.id), undefined);
  assert.equal((await repo.getSongById(song.id))?.id, song.id);
  await assert.rejects(repo.saveSong(GUEST_USER_ID, song)); // can't take over another user's song

  const fewer = { ...saved, lines: saved.lines.slice(0, 2), status: 'draft' as const };
  delete fewer.audio;
  const edited = await repo.saveSong(u.id, fewer);
  assert.equal(edited.lines.length, 2);
  assert.equal(edited.audio, undefined);

  await repo.saveTake(u.id, { id: 'take-1', songId: song.id, choice: 'male', createdAt: new Date().toISOString(), durationMs: 1000, transpose: -2 });
  assert.equal((await repo.getTake(u.id, 'take-1'))?.transpose, -2);
  assert.equal(await repo.deleteSong(GUEST_USER_ID, song.id), false);
  assert.equal(await repo.deleteSong(u.id, song.id), true);
  assert.equal(await repo.getTake(u.id, 'take-1'), undefined);
});

test('ideas: kept exactly as sent, guarded by version, scoped by user', opts, async () => {
  const u = await repo.createUser({ email: 'i@example.test', passwordHash: 'h', displayName: 'I' });
  const id = '6f1c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e';
  const at = (ms: number) => new Date(Date.UTC(2026, 11, 3) + ms).toISOString();
  // Half an emoji and a NUL: jsonb would refuse both.
  const idea = { id, form: { z: 'बारिश \ud83d \u0000', a: [1, { b: null }] }, songId: null, createdAt: at(0), updatedAt: at(1) };
  assert.deepEqual(await repo.saveIdea(u.id, idea, null), { status: 'saved', idea });
  assert.deepEqual(await repo.listIdeas(u.id), [idea]);
  assert.deepEqual(await repo.listIdeas(GUEST_USER_ID), []);

  // A repeat changes nothing; an unseen version is refused; the first createdAt stays.
  assert.deepEqual(await repo.saveIdea(u.id, idea, null), { status: 'saved', idea });
  assert.deepEqual(await repo.saveIdea(u.id, { ...idea, form: {}, updatedAt: at(2) }, null), { status: 'conflict', current: idea });
  const next = { ...idea, form: { a: 2 }, songId: 'song-x', updatedAt: at(2) };
  assert.deepEqual(await repo.saveIdea(u.id, { ...next, createdAt: at(9) }, at(1)), { status: 'saved', idea: next });

  // Two devices save from the same version at once: one wins. The same for a first save.
  const race = async (ideaId: string, base: string | null) =>
    (await Promise.all([3, 4, 5, 6].map((n) => repo.saveIdea(u.id, { ...next, id: ideaId, form: { n }, updatedAt: at(n) }, base)))).filter((r) => r.status === 'saved').length;
  assert.equal(await race(id, at(2)), 1);
  assert.equal(await race(id.replace('6f', '7f'), null), 1);

  await repo.deleteIdea(GUEST_USER_ID, id);
  assert.equal((await repo.listIdeas(u.id)).length, 2);
  await repo.deleteIdea(u.id, id);
  assert.deepEqual(await repo.saveIdea(u.id, { ...next, updatedAt: at(9) }, at(2)), { status: 'conflict', current: null });
  assert.equal((await repo.listIdeas(u.id)).length, 1);
});

test('voice profile upsert and exercises', opts, async () => {
  const u = await repo.createUser({ email: 'v@example.test', passwordHash: 'h', displayName: 'V' });
  await repo.saveVoiceProfile(u.id, { ...profile, userId: 'ignored' });
  const p = await repo.saveVoiceProfile(u.id, { ...profile, accuracy: 81.6 });
  assert.equal(p.userId, u.id);
  assert.equal(p.accuracy, 82);
  assert.equal(p.consentAudioUrl, undefined);
  const withConsent = await repo.saveVoiceProfile(u.id, { ...profile, consentAudioUrl: 'http://x.test/api/media/consent/a.wav' });
  assert.equal(withConsent.consentAudioUrl, 'http://x.test/api/media/consent/a.wav');
  assert.equal((await repo.getVoiceProfile(u.id))?.consentAudioUrl, 'http://x.test/api/media/consent/a.wav');
  assert.equal((await repo.saveVoiceProfile(u.id, profile)).consentAudioUrl, undefined);

  const ex: Exercise[] = [
    { id: 'ex-a', kind: 'warmup', title: 'W', description: 'd', minutes: 2, notes: [{ midi: 60, startMs: 0, durMs: 500 }] },
    { id: 'ex-b', kind: 'breath', title: 'B', description: 'd', minutes: 3 },
  ];
  const stored = await repo.replaceExercises(u.id, '2026-12-01', ex);
  assert.deepEqual(stored.map((e) => [e.id, e.done]), [['ex-a', false], ['ex-b', false]]);
  assert.deepEqual(stored[0].notes, ex[0].notes);
  assert.equal((await repo.setExerciseDone(u.id, 'ex-b', true))?.done, true);
  assert.equal(await repo.setExerciseDone(GUEST_USER_ID, 'ex-b', true), undefined);
  assert.equal((await repo.listExercises(u.id, '2026-11-30')).length, 0);
});

test('day streak counts the days in a row with a take or a finished exercise', opts, async () => {
  const guest = await repo.createGuest();
  const song = { ...structuredClone(mockSongs[1]), id: 'song-streak', lines: [] };
  await repo.saveSong(guest.id, song);
  const at = (daysAgo: number) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return d;
  };
  const sing = (id: string, daysAgo: number) => repo.saveTake(guest.id, { id, songId: song.id, choice: 'solo', createdAt: at(daysAgo).toISOString(), durationMs: 1000 });
  const streak = async () => (await repo.getUser(guest.id))!.streakDays;
  assert.equal(await streak(), 0);
  await sing('take-s1', 0);
  await sing('take-s2', 0);
  assert.equal(await streak(), 1);
  await sing('take-s3', 1);
  await sing('take-s4', 4);
  assert.equal(await streak(), 2);
  // Day 2: only an exercise, and only once it is done. Day 3 is missing.
  const day = practiceDay(at(2));
  await repo.replaceExercises(guest.id, day, [{ id: 'ex-streak', kind: 'warmup', title: 'T', description: 'D', minutes: 2 }]);
  assert.equal(await streak(), 2);
  await repo.setExerciseDone(guest.id, 'ex-streak', true);
  assert.equal(await streak(), 3);
  // The same in every place a user comes from.
  assert.equal((await repo.upgradeGuest(guest.id, { email: 'streak@example.test', passwordHash: 'h', displayName: 'S' }))?.streakDays, 3);
  assert.equal((await repo.getUserByEmail('streak@example.test'))?.streakDays, 3);
  assert.equal((await repo.setPlan(guest.id, 'pro'))?.streakDays, 3);
});

test('one active job per song', opts, async () => {
  const u = await repo.createUser({ email: 'j@example.test', passwordHash: 'h', displayName: 'J' });
  await repo.saveSong(u.id, { ...structuredClone(mockSongs[1]), id: 'song-job' });
  const now = new Date().toISOString();
  const job = { id: 'job-1', kind: 'generate_song' as const, userId: u.id, songId: 'song-job', status: 'running' as const, progress: 10, step: 'composing' as const, createdAt: now, updatedAt: now };
  await repo.saveJob(job);
  assert.equal((await repo.activeJobForSong('song-job'))?.id, 'job-1');
  await assert.rejects(repo.saveJob({ ...job, id: 'job-2' }));
  await repo.saveJob({ ...job, status: 'done', progress: 100, step: 'done' });
  assert.equal(await repo.activeJobForSong('song-job'), undefined);
});

test('createDraftSong: spends atomically, tops up daily, replays idempotency keys, Pro spends nothing', opts, async () => {
  const u = await repo.createUser({ email: 'b@example.test', passwordHash: 'h', displayName: 'B' });
  const day = (await repo.getUser(u.id))!.creditsDay;
  const song = (id: string): Song => ({ ...structuredClone(mockSongs[1]), id, lines: mockSongs[1].lines.map((l, i) => ({ ...l, id: `${id}-l${i}` })) });

  // Five concurrent drafts against 3 credits: exactly 3 succeed.
  const results = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => repo.createDraftSong(u.id, song(`song-c${i}`), { day })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  for (const r of results) if (r.status === 'rejected') assert.ok(r.reason instanceof OutOfCreditsError);
  assert.equal((await repo.getUser(u.id))?.songCredits, 0);
  assert.equal((await repo.listSongs(u.id)).length, 3);

  // Next day: topped up to 3; the same key twice (concurrently) creates and charges once.
  const next = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
  const [a, b] = await Promise.all([
    repo.createDraftSong(u.id, song('song-k1'), { day: next, idempotencyKey: 'k' }),
    repo.createDraftSong(u.id, song('song-k2'), { day: next, idempotencyKey: 'k' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), ['created', 'replayed']);
  const user = (await repo.getUser(u.id))!;
  assert.equal(user.songCredits, 2);
  assert.equal(user.creditsDay, next);
  const created = a.status === 'created' ? a.song.id : (b as { song: Song }).song.id;
  assert.deepEqual(await repo.songForIdempotencyKey(u.id, 'k'), { songId: created });
  assert.equal(await repo.songForIdempotencyKey(GUEST_USER_ID, 'k'), undefined);
  // The charge outlives the song (no refund) and the key stays used.
  assert.equal(await repo.deleteSong(u.id, created), true);
  assert.deepEqual(await repo.songForIdempotencyKey(u.id, 'k'), { songId: null });
  assert.equal((await repo.getUser(u.id))?.songCredits, 2);

  // Pro spends nothing, but the song is still logged.
  assert.equal((await repo.setPlan(u.id, 'pro'))?.plan, 'pro');
  await repo.createDraftSong(u.id, song('song-pro'), { day: next });
  assert.equal((await repo.getUser(u.id))?.songCredits, 2);
  const { rows } = await pool.query('select delta from credit_events where user_id = $1 order by id', [u.id]);
  assert.deepEqual(rows.map((r) => r.delta), [-1, -1, -1, -1, 0]);
});

test('tool runs round-trip, are scoped by user, and survive their song', opts, async () => {
  const u = await repo.createUser({ email: 'tools@example.test', passwordHash: 'h', displayName: 'T' });
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'song-tools' };
  await repo.saveSong(u.id, song);
  const at = '2026-12-03T10:00:00.000Z';
  const run = { id: 'run-1', userId: u.id, tool: 'master' as const, source: { kind: 'song' as const, songId: song.id, name: 'half \ud83d emoji' }, params: { preset: 'warm' }, status: 'running' as const, progress: 10, step: 'Measuring', outputs: [], createdAt: at, updatedAt: at };
  await repo.createToolRun(run);
  assert.deepEqual(await repo.getToolRun(u.id, 'run-1'), run);
  assert.equal(await repo.getToolRun(GUEST_USER_ID, 'run-1'), undefined);
  const done = { ...run, status: 'done' as const, progress: 100, outputs: [{ id: 'master', label: 'Mastered', kind: 'audio' as const, url: 'http://x/a.flac' }], info: { after: { lufs: -14 } }, songId: song.id, updatedAt: '2026-12-03T10:01:00.000Z' };
  assert.equal(await repo.updateToolRun(done), true);
  assert.deepEqual(await repo.listToolRuns(u.id), [done]);
  await repo.deleteSong(u.id, song.id);
  assert.equal((await repo.getToolRun(u.id, 'run-1'))!.songId, undefined);
  await repo.deleteToolRun(GUEST_USER_ID, 'run-1');
  assert.equal((await repo.listToolRuns(u.id)).length, 1);
  await repo.deleteToolRun(u.id, 'run-1');
  assert.equal(await repo.updateToolRun(done), false);
  assert.deepEqual(await repo.listToolRuns(u.id), []);
});

test('shayari: round-trip, upsert keeps createdAt, scoped by user, cascade on delete', opts, async () => {
  const a = await repo.createUser({ email: 'shayar@example.test', passwordHash: 'h', displayName: 'S' });
  const b = await repo.createUser({ email: 'other-shayar@example.test', passwordHash: 'h', displayName: 'O' });
  const id = '9c2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e';
  const s = {
    id,
    title: 'इंतज़ार',
    lines: ['शाम ढली तो तेरी याद का दिया जला', 'چائے ٹھنڈی ہوئی 🙂'],
    glossary: [{ word: 'इंतज़ार', meaning: 'राह देखना' }],
    thoughts: 'Rain',
    theme: 'missing' as const,
    style: 'classic' as const,
    language: 'hindi' as const,
    ghazal: false,
    penName: '',
    design: { background: 'night' },
    songId: null,
    highlights: ['दिया'],
    status: 'final' as const,
    archived: false,
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
  };
  assert.deepEqual(await repo.saveShayari(a.id, s), s);
  const changed = await repo.saveShayari(a.id, { ...s, title: 'Baarish', songId: 'song-1', createdAt: '2026-12-04T11:00:00.000Z', updatedAt: '2026-12-04T11:00:00.000Z' });
  assert.equal(changed.title, 'Baarish');
  assert.equal(changed.createdAt, s.createdAt);
  assert.equal(changed.updatedAt, '2026-12-04T11:00:00.000Z');
  assert.deepEqual(await repo.getShayari(a.id, id), changed);
  assert.equal(await repo.getShayari(b.id, id), undefined);
  assert.deepEqual(await repo.listShayari(b.id), []);
  await repo.deleteShayari(a.id, id);
  assert.deepEqual(await repo.listShayari(a.id), []);
  await repo.saveShayari(a.id, s);

  // Archiving changes only the flag; lists leave archived ones out when asked to.
  const archived = await repo.setShayariArchived(a.id, id, true);
  assert.deepEqual(archived, { ...s, archived: true });
  assert.equal(await repo.setShayariArchived(b.id, id, true), undefined);
  assert.deepEqual(await repo.listShayari(a.id, 'exclude'), []);
  assert.deepEqual((await repo.listShayari(a.id, 'only')).map((x) => x.id), [id]);
  assert.deepEqual((await repo.listShayari(a.id)).map((x) => x.id), [id]);
  // Stored before status/archived/highlights existed: filled in.
  await pool.query(`update shayari set data = $2 where id = $1`, [id, JSON.stringify({ title: 'Old', lines: ['a', 'b'], glossary: [] })]);
  const old = await repo.getShayari(a.id, id);
  assert.equal(old?.status, 'final');
  assert.equal(old?.archived, false);
  assert.deepEqual(old?.highlights, []);
  assert.deepEqual((await repo.listShayari(a.id, 'exclude')).map((x) => x.id), [id]);

  await repo.deleteUser(a.id);
  assert.equal((await pool.query('select count(*)::int as n from shayari')).rows[0].n, 0);
});

test('songs: archived and picture are kept by saveSong and set on their own', opts, async () => {
  const u = await repo.createUser({ email: 'archiver@example.test', passwordHash: 'h', displayName: 'A' });
  const song: Song = { ...mockSongs[1]!, id: 'song-archive', lines: [] };
  const saved = await repo.saveSong(u.id, song);
  assert.equal(saved.archived, false);
  assert.equal(saved.picture, null);
  const picture = { layout: 'poster', text: 'चाँद 🙂', colors: ['#000', '#fff'] };
  assert.deepEqual((await repo.setSongPicture(u.id, song.id, picture))?.picture, picture);
  assert.equal((await repo.setSongArchived(u.id, song.id, true))?.archived, true);
  // A later save of an older copy (e.g. by the job runner) changes neither.
  const resaved = await repo.saveSong(u.id, { ...song, title: 'Renamed' });
  assert.equal(resaved.title, 'Renamed');
  assert.equal(resaved.archived, true);
  assert.deepEqual(resaved.picture, picture);
  assert.deepEqual((await repo.listSongs(u.id, 'exclude')).map((x) => x.id), []);
  assert.deepEqual((await repo.listSongs(u.id, 'only')).map((x) => x.id), [song.id]);
  assert.deepEqual((await repo.listSongs(u.id)).map((x) => x.id), [song.id]);
  assert.equal(await repo.setSongArchived(GUEST_USER_ID, song.id, false), undefined);
  assert.equal((await repo.setSongPicture(u.id, song.id, null))?.picture, null);
  await repo.deleteUser(u.id);
});

test('generations: recorded, listed newest first by kind and archive state, paged, archived, private', opts, async () => {
  const a = await repo.createUser({ email: 'history@example.test', passwordHash: 'h', displayName: 'H' });
  const b = await repo.createUser({ email: 'history-b@example.test', passwordHash: 'h', displayName: 'B' });
  const ids = ['1a2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e', '2a2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e', '3a2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e'];
  const at = (m: number) => `2026-12-04T10:0${m}:00.000Z`;
  await repo.addGeneration(a.id, { id: ids[0]!, kind: 'lyrics', prompt: { thoughts: 'rain' }, output: { suggestions: [{ title: 'T', lines: [] }] }, songId: 'song-1', archived: false, createdAt: at(1) });
  await repo.addGeneration(a.id, { id: ids[1]!, kind: 'shayari', prompt: { thoughts: 'चाँद 🙂' }, output: { suggestions: [] }, songId: null, archived: false, createdAt: at(2) });
  await repo.addGeneration(a.id, { id: ids[2]!, kind: 'shayari', prompt: { thoughts: 'x' }, output: { suggestions: [] }, songId: null, archived: false, createdAt: at(3) });
  const all = await repo.listGenerations(a.id, { archived: 'exclude', limit: 100 });
  assert.deepEqual(all.map((g) => g.id), [ids[2], ids[1], ids[0]]);
  assert.deepEqual(all[2], { id: ids[0], kind: 'lyrics', prompt: { thoughts: 'rain' }, output: { suggestions: [{ title: 'T', lines: [] }] }, songId: 'song-1', archived: false, createdAt: at(1) });
  assert.deepEqual((await repo.listGenerations(a.id, { kind: 'shayari', archived: 'exclude', limit: 1 })).map((g) => g.id), [ids[2]]);
  assert.deepEqual((await repo.listGenerations(a.id, { archived: 'exclude', before: at(3), limit: 100 })).map((g) => g.id), [ids[1], ids[0]]);
  assert.equal((await repo.setGenerationArchived(a.id, ids[1]!, true))?.archived, true);
  assert.equal(await repo.setGenerationArchived(b.id, ids[1]!, true), undefined);
  assert.deepEqual((await repo.listGenerations(a.id, { archived: 'only', limit: 100 })).map((g) => g.id), [ids[1]]);
  assert.deepEqual((await repo.listGenerations(a.id, { archived: 'exclude', limit: 100 })).map((g) => g.id), [ids[2], ids[0]]);
  assert.equal((await repo.listGenerations(a.id, { archived: 'include', limit: 100 })).length, 3);
  assert.deepEqual(await repo.listGenerations(b.id, { archived: 'include', limit: 100 }), []);
  await repo.deleteUser(a.id);
  assert.equal((await pool.query('select count(*)::int as n from generations')).rows[0].n, 0);
});

test('push subscriptions move between users, stay capped, and go with their user', opts, async () => {
  const a = await repo.createUser({ email: 'push-a@example.test', passwordHash: 'h', displayName: 'A' });
  const guest = await repo.createGuest();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/one', p256dh: 'BKey', auth: 'Auth' };
  await repo.savePushSubscription(guest.id, sub);
  await repo.savePushSubscription(a.id, { ...sub, auth: 'Auth2' });
  assert.deepEqual(await repo.listPushSubscriptions(guest.id), []);
  assert.deepEqual(await repo.listPushSubscriptions(a.id), [{ ...sub, auth: 'Auth2' }]);

  for (let i = 0; i < MAX_PUSH_SUBSCRIPTIONS + 2; i++) await repo.savePushSubscription(a.id, { ...sub, endpoint: `${sub.endpoint}-${i}` });
  assert.equal((await repo.listPushSubscriptions(a.id)).length, MAX_PUSH_SUBSCRIPTIONS);

  await repo.deletePushSubscription(`${sub.endpoint}-${MAX_PUSH_SUBSCRIPTIONS + 1}`, guest.id);
  assert.equal((await repo.listPushSubscriptions(a.id)).length, MAX_PUSH_SUBSCRIPTIONS, 'only its owner can remove it');
  await repo.deletePushSubscription(`${sub.endpoint}-${MAX_PUSH_SUBSCRIPTIONS + 1}`);
  assert.equal((await repo.listPushSubscriptions(a.id)).length, MAX_PUSH_SUBSCRIPTIONS - 1);

  const g2 = await repo.createGuest();
  await repo.savePushSubscription(g2.id, { ...sub, endpoint: 'https://fcm.googleapis.com/fcm/send/guest' });
  await pool.query('delete from users where id = $1', [g2.id]);
  assert.deepEqual(await repo.listPushSubscriptions(g2.id), []);
});

test('settings are made once', opts, async () => {
  assert.equal(await repo.getSetting('vapid_keys_test'), undefined);
  assert.deepEqual(await repo.initSetting('vapid_keys_test', { publicKey: 'a', privateKey: 'b' }), { publicKey: 'a', privateKey: 'b' });
  assert.deepEqual(await repo.initSetting('vapid_keys_test', { publicKey: 'c', privateKey: 'd' }), { publicKey: 'a', privateKey: 'b' });
  assert.deepEqual(await repo.getSetting('vapid_keys_test'), { publicKey: 'a', privateKey: 'b' });
});

test('line times: only the given lines change, together, and only on the owner\'s song', opts, async () => {
  const owner = await repo.createGuest();
  const other = await repo.createGuest();
  const song = await repo.saveSong(owner.id, { ...mockSongs[0]!, id: 'song-line-times', lines: mockSongs[0]!.lines.map((l, i) => ({ ...l, id: `song-line-times-l${i}` })) });
  const [a, b] = song.lines;
  const note = { midi: 60, startMs: 1100, durMs: 400 };
  const moved = { id: a!.id, startMs: 1000, endMs: 2000, notes: [note], words: [{ text: 'hi', startMs: 1000, endMs: 1500 }] };
  assert.equal(await repo.setLineTimes(other.id, song.id, [moved]), undefined, "not that user's song");
  assert.equal((await repo.getSong(owner.id, song.id))!.lines[0]!.startMs, a!.startMs, 'unchanged for another user');

  const saved = await repo.setLineTimes(owner.id, song.id, [moved, { id: b!.id, startMs: 2500.4, endMs: 3000.6, notes: [] }]);
  assert.deepEqual(
    saved!.lines.slice(0, 2).map((l) => [l.startMs, l.endMs, l.notes.length, l.words?.length]),
    [
      [1000, 2000, 1, 1],
      [2500, 3001, 0, undefined],
    ],
  );
  assert.deepEqual(saved!.lines[0]!.notes[0], note);
  assert.deepEqual(saved!.lines.slice(2), song.lines.slice(2), 'the other lines stay');
});

test('MPIN and the setup window', opts, async () => {
  const u = await repo.createUser({ email: 'pin@example.test', passwordHash: 'h', displayName: 'P' });
  assert.equal(await repo.getPin(u.id), undefined);
  await repo.setPin(u.id, 'h1');
  assert.deepEqual(await repo.getPin(u.id), { hash: 'h1', failures: 0 });
  assert.deepEqual(await repo.takePinTry(u.id, 5), { hash: 'h1', failures: 1 });
  assert.deepEqual(await repo.takePinTry(u.id, 5), { hash: 'h1', failures: 2 });
  await repo.resetPinFailures(u.id);
  assert.deepEqual(await repo.getPin(u.id), { hash: 'h1', failures: 0 });
  // Tries taken all at once: five in all, then none until a new MPIN.
  const taken = await Promise.all(Array.from({ length: 12 }, () => repo.takePinTry(u.id, 5)));
  assert.equal(taken.filter(Boolean).length, 5);
  assert.equal(await repo.takePinTry(u.id, 5), undefined);
  await repo.setPin(u.id, 'h2');
  assert.deepEqual(await repo.getPin(u.id), { hash: 'h2', failures: 0 });

  await repo.createSession('t1', u.id, new Date(Date.now() + 86_400_000));
  assert.equal(await repo.pinSetupUntil('t1'), undefined);
  const d = new Date(Date.now() + 30 * 60_000);
  await repo.allowPinSetup('t1', d);
  assert.equal((await repo.pinSetupUntil('t1'))?.getTime(), d.getTime());
  assert.equal(await repo.pinSetupUntil('nope'), undefined);
});

test('dedications: round-trip, upsert, newest first, scoped by user, cascade on delete', opts, async () => {
  const a = await repo.createUser({ email: 'dedic@example.test', passwordHash: 'h', displayName: 'D' });
  const b = await repo.createUser({ email: 'other-dedic@example.test', passwordHash: 'h', displayName: 'O' });
  const d = {
    id: '1b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e',
    person: { name: 'अर्चना', relation: 'our senior', occasion: 'birthday' as const, details: 'PEC 1987 🙂', from: 'Pankaj', language: 'hindi' as const },
    photoIds: ['p1'],
    tribute: { headline: 'Happy Birthday', opening: ['a', 'b', 'c', 'd'], closing: ['e', 'f'] },
    songId: null,
    recitation: null,
    videoId: null,
    credit: { show: true, creator: 'Pankaj' },
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
  };
  await repo.saveDedication(a.id, d);
  assert.deepEqual(await repo.getDedication(a.id, d.id), d);
  const later = { ...d, id: '2b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e', updatedAt: '2026-12-19T11:00:00.000Z', createdAt: '2026-12-19T11:00:00.000Z' };
  await repo.saveDedication(a.id, later);
  const changed = { ...d, songId: 'song-1', videoId: 'v1', updatedAt: '2026-12-19T12:00:00.000Z' };
  await repo.saveDedication(a.id, changed);
  assert.deepEqual(await repo.listDedications(a.id), [changed, later]);
  assert.equal(await repo.getDedication(b.id, d.id), undefined);
  assert.equal(await repo.deleteDedication(b.id, d.id), false);
  assert.equal(await repo.deleteDedication(a.id, later.id), true);
  // Read-modify-write under a row lock: two at once both land; undefined saves nothing; a throw rolls back.
  await Promise.all([1, 2, 3].map((n) => repo.updateDedication(a.id, d.id, (s) => ({ ...s!, photoIds: [...s!.photoIds, `n${n}`] }))));
  assert.equal((await repo.getDedication(a.id, d.id))!.photoIds.length, 4);
  assert.equal(await repo.updateDedication(a.id, '3b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e', () => undefined), undefined);
  assert.equal(await repo.getDedication(a.id, '3b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e'), undefined);
  assert.equal((await repo.updateDedication(a.id, '4b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e', (s) => (s ? undefined : { ...d, id: '4b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e' })))!.id, '4b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e');
  await assert.rejects(repo.updateDedication(a.id, d.id, () => { throw new Error('refused'); }), /refused/);
  await repo.deleteUser(a.id);
  assert.equal((await pool.query('select count(*)::int as n from dedications')).rows[0].n, 0);
});

test('tunes: one being made per song, newest first, gone with the song', opts, async () => {
  const u = await repo.createUser({ email: 'tunes@example.test', passwordHash: 'h', displayName: 'T' });
  const { audio, ...own } = mockSongs[0]!;
  const song: Song = { ...own, id: 'tunes-song' };
  await repo.saveSong(u.id, song);
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
  const tune = (s: number, status: 'making' | 'ready') => ({ id: crypto.randomUUID(), songId: song.id, status, data: null, createdAt: at(s), updatedAt: at(s) });
  const a = tune(1, 'making');
  assert.ok(await repo.addTune(u.id, a));
  assert.ok(!(await repo.addTune(u.id, tune(2, 'making'))), 'a second one at the same time');
  const data = { audio: audio ?? {}, lines: song.lines, bpm: 90, key: song.key, durationMs: 1000, isDuet: false } as never;
  assert.ok(await repo.updateTune(u.id, { ...a, status: 'ready', data, updatedAt: at(3) }));
  const b = tune(4, 'ready');
  assert.ok(await repo.addTune(u.id, b));
  const list = await repo.listTunes(u.id, song.id);
  assert.deepEqual(list.map((t) => t.id), [b.id, a.id]);
  assert.deepEqual(list[1], { ...a, status: 'ready', data: JSON.parse(JSON.stringify(data)), updatedAt: at(3) });
  assert.deepEqual(await repo.listTunes(GUEST_USER_ID, song.id), []);
  await repo.deleteTune(u.id, b.id);
  assert.equal((await repo.listTunes(u.id, song.id)).length, 1);
  await repo.deleteSong(u.id, song.id);
  assert.deepEqual(await repo.listTunes(u.id, song.id), []);
  assert.ok(!(await repo.updateTune(u.id, a)), 'gone');
});
