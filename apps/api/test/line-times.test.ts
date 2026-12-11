// Fixing when lines are sung by hand: the shared move/undo helpers, the server's checks
// (line-times.ts), PUT /api/songs/:id/line-times and PgRepo.setLineTimes.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { migrate } from '../src/db/migrate.ts';
import { PgRepo } from '../src/db/pg-repo.ts';
import { fixLineTimes, LineTimesError } from '../src/line-times.ts';
import { applyLineTimes, fitWords, lineTimesOf, mockSongs, moveLineStart } from '../src/shared.ts';
import type { LyricLine, Song } from '../src/shared.ts';
import { deviceGuest, makeApp } from './helpers.ts';

const note = (startMs: number, durMs: number, midi = 60) => ({ midi, startMs, durMs });
/** Four lines of two words: 1–3 s, 4–6 s, 7–9 s, 10–12 s; each word half its line; a note under each word. */
function lines(id = 'song-fix'): LyricLine[] {
  return [0, 1, 2, 3].map((i) => {
    const s = 1000 + i * 3000;
    return {
      id: `${id}-l${i}`,
      section: 'verse',
      text: `word${i}a word${i}b`,
      part: i % 2 ? 'female' : 'male',
      startMs: s,
      endMs: s + 2000,
      notes: [note(s, 1000, 60 + i), note(s + 1000, 1000, 70 + i)],
      words: [
        { startMs: s, endMs: s + 1000 },
        { startMs: s + 1000, endMs: s + 2000 },
      ],
    };
  });
}
function song(id = 'song-fix'): Song {
  return { ...mockSongs[0], id, durationMs: 14_000, lines: lines(id), status: 'ready', source: 'catalog' };
}

// ---------- shared helpers ----------

test('moveLineStart moves the line whole, words too', () => {
  const ls = lines();
  assert.deepEqual(moveLineStart(ls, 'song-fix-l1', 4500, 14_000), [
    {
      id: 'song-fix-l1',
      startMs: 4500,
      endMs: 6500,
      words: [
        { startMs: 4500, endMs: 5500 },
        { startMs: 5500, endMs: 6500 },
      ],
    },
  ]);
  assert.deepEqual(moveLineStart(ls, 'song-fix-l1', 4000, 14_000), [], 'nothing moves');
  assert.deepEqual(moveLineStart(ls, 'song-nope', 4000, 14_000), []);
});

test('moveLineStart: earlier trims the previous line, later is squeezed by the next', () => {
  const ls = lines();
  const [prev, line] = moveLineStart(ls, 'song-fix-l1', 2500, 14_000);
  assert.deepEqual([prev.id, prev.startMs, prev.endMs], ['song-fix-l0', 1000, 2500]);
  // Its words squeezed into what is left, in proportion.
  assert.deepEqual(prev.words, [
    { startMs: 1000, endMs: 1750 },
    { startMs: 1750, endMs: 2500 },
  ]);
  assert.deepEqual([line.startMs, line.endMs], [2500, 4500]);

  // Not before the previous line has had 300 ms, and not past 300 ms before the next one.
  const early = moveLineStart(ls, 'song-fix-l1', 0, 14_000);
  assert.deepEqual([early[0].endMs, early[1].startMs], [1300, 1300]);
  const late = moveLineStart(ls, 'song-fix-l1', 9000, 14_000);
  assert.equal(late.length, 1);
  assert.deepEqual([late[0].startMs, late[0].endMs], [6700, 7000]);
  assert.ok(late[0].words!.every((w) => w.startMs >= 6700 && w.endMs <= 7000));
  // The last line keeps inside the song.
  const last = moveLineStart(ls, 'song-fix-l3', 20_000, 14_000);
  assert.deepEqual([last[0].startMs, last[0].endMs], [13_700, 14_000]);
});

test('fitWords and undo (lineTimesOf + applyLineTimes)', () => {
  assert.equal(fitWords(undefined, 100, 0, 1000), undefined);
  assert.deepEqual(fitWords([{ startMs: 0, endMs: 500 }], 100, 0, 1000), [{ startMs: 100, endMs: 600 }]);
  const ls = lines();
  const fixes = moveLineStart(ls, 'song-fix-l1', 2500, 14_000);
  const before = lineTimesOf(ls, fixes);
  assert.deepEqual(
    before.map((f) => [f.id, f.startMs, f.endMs]),
    [
      ['song-fix-l0', 1000, 3000],
      ['song-fix-l1', 4000, 6000],
    ],
  );
  const moved = applyLineTimes(ls, fixes).lines;
  assert.equal(moved[1].startMs, 2500);
  assert.deepEqual(applyLineTimes(moved, before).lines, ls, 'undo puts it back');
  // Times from before that overlapped are cut back to the next line's start.
  const overlapping = ls.map((l, i) => (i === 0 ? { ...l, endMs: 4200 } : l));
  const undo = applyLineTimes(moved, lineTimesOf(overlapping, fixes));
  assert.equal(undo.fixes[0].endMs, 4000);
  assert.equal(undo.lines[0].endMs, 4000);
});

// ---------- server checks ----------

test('fixLineTimes: words move with the line, notes stay where they are sung', () => {
  const s = song();
  const { changed, lines: out } = fixLineTimes(s, [{ id: 'song-fix-l1', startMs: 5000, endMs: 6900 }]);
  const l1 = out[1];
  assert.deepEqual([l1.startMs, l1.endMs], [5000, 6900]);
  // Moved by a second, then squeezed from 5–7 s into 5–6.9 s.
  assert.deepEqual(l1.words, [
    { startMs: 5000, endMs: 5950 },
    { startMs: 5950, endMs: 6900 },
  ]);
  // The 4–5 s note is no longer under line 1 but is nobody else's either: it stays. Notes never move.
  assert.deepEqual(l1.notes, s.lines[1].notes);
  assert.deepEqual(
    changed.map((l) => l.id),
    ['song-fix-l1'],
  );

  // Line 2 moved a second earlier, over the end of line 1 (trimmed): line 1's last note is now line 2's.
  const r = fixLineTimes(s, [
    { id: 'song-fix-l1', startMs: 4000, endMs: 5000 },
    { id: 'song-fix-l2', startMs: 5000, endMs: 7000 },
  ]);
  assert.deepEqual(
    r.lines[1].notes.map((n) => n.startMs),
    [4000],
  );
  assert.deepEqual(
    r.lines[2].notes.map((n) => n.startMs),
    [5000, 7000, 8000],
  );
  assert.deepEqual(
    r.changed.map((l) => l.id),
    ['song-fix-l1', 'song-fix-l2'],
  );
  // Line 1's words (not given) squeezed into its shorter time.
  assert.deepEqual(r.lines[1].words, [
    { startMs: 4000, endMs: 4500 },
    { startMs: 4500, endMs: 5000 },
  ]);
});

test('fixLineTimes refuses what would break the song', () => {
  const s = song();
  const code = (fixes: Parameters<typeof fixLineTimes>[1]) => {
    try {
      fixLineTimes(s, fixes);
      return 'ok';
    } catch (err) {
      assert.ok(err instanceof LineTimesError);
      return err.code;
    }
  };
  assert.equal(code([{ id: 'nope', startMs: 0, endMs: 100 }]), 'unknown_line');
  assert.equal(
    code([
      { id: 'song-fix-l1', startMs: 4000, endMs: 5000 },
      { id: 'song-fix-l1', startMs: 4000, endMs: 5000 },
    ]),
    'duplicate_line',
  );
  assert.equal(code([{ id: 'song-fix-l1', startMs: 5000, endMs: 5000 }]), 'bad_line_time');
  assert.equal(code([{ id: 'song-fix-l3', startMs: 13_000, endMs: 15_000 }]), 'bad_line_time');
  // Into the previous line, into the next, or past it (out of order).
  assert.equal(code([{ id: 'song-fix-l1', startMs: 2900, endMs: 5000 }]), 'lines_overlap');
  assert.equal(code([{ id: 'song-fix-l1', startMs: 4000, endMs: 7100 }]), 'lines_overlap');
  assert.equal(code([{ id: 'song-fix-l1', startMs: 9500, endMs: 9800 }]), 'lines_overlap');
  // Words: one per word, in order, inside the line.
  assert.equal(code([{ id: 'song-fix-l1', startMs: 4000, endMs: 6000, words: [{ startMs: 4000, endMs: 5000 }] }]), 'bad_word_times');
  assert.equal(
    code([
      {
        id: 'song-fix-l1',
        startMs: 4000,
        endMs: 6000,
        words: [
          { startMs: 5000, endMs: 6000 },
          { startMs: 4000, endMs: 5000 },
        ],
      },
    ]),
    'bad_word_times',
  );
  assert.equal(
    code([
      {
        id: 'song-fix-l1',
        startMs: 4000,
        endMs: 6000,
        words: [
          { startMs: 3900, endMs: 5000 },
          { startMs: 5000, endMs: 6000 },
        ],
      },
    ]),
    'bad_word_times',
  );
  // The moves from moveLineStart are always accepted.
  for (const to of [0, 2500, 4500, 9000]) assert.equal(code(moveLineStart(s.lines, 'song-fix-l1', to, s.durationMs)), 'ok', `to ${to}`);
});

// ---------- the endpoint ----------

test('PUT /api/songs/:id/line-times fixes the user own song, and only the lines given', async () => {
  const ctx = makeApp();
  const me = await deviceGuest(ctx);
  await ctx.repo.saveSong(me.id, song());
  const fixes = moveLineStart(song().lines, 'song-fix-l1', 2500, 14_000);
  const res = await me.call('PUT', '/api/songs/song-fix/line-times', { lines: fixes });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(
    res.json.lines.map((l: LyricLine) => [l.startMs, l.endMs]),
    [
      [1000, 2500],
      [2500, 4500],
      [7000, 9000],
      [10_000, 12_000],
    ],
  );
  assert.deepEqual(res.json.lines[1].words, fixes[1].words);
  assert.deepEqual(
    res.json.lines.map((l: LyricLine) => l.text),
    song().lines.map((l) => l.text),
  );
  assert.equal(res.json.status, 'ready');
  // It sticks.
  assert.deepEqual((await me.call('GET', '/api/songs/song-fix')).json.lines, res.json.lines);

  // Undo.
  const back = await me.call('PUT', '/api/songs/song-fix/line-times', { lines: lineTimesOf(song().lines, fixes) });
  assert.equal(back.status, 200);
  assert.deepEqual(back.json.lines, song().lines);

  // Bad times, bad bodies, other people's songs.
  const bad = await me.call('PUT', '/api/songs/song-fix/line-times', { lines: [{ id: 'song-fix-l1', startMs: 2000, endMs: 5000 }] });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'lines_overlap');
  assert.equal((await me.call('PUT', '/api/songs/song-fix/line-times', { lines: [] })).status, 400);
  assert.equal((await me.call('PUT', '/api/songs/song-fix/line-times', { lines: [{ id: 'song-fix-l1', startMs: -5, endMs: 5000 }] })).status, 400);
  assert.equal((await me.call('PUT', '/api/songs/song-fix/line-times', { lines: [{ id: 'song-fix-l1', startMs: 4000.5, endMs: 5000 }] })).status, 400);
  assert.equal((await me.call('PUT', '/api/songs/song-nope/line-times', { lines: fixes })).status, 404);
  const other = await deviceGuest(ctx);
  assert.equal((await other.call('PUT', '/api/songs/song-fix/line-times', { lines: fixes })).status, 404);
  assert.deepEqual((await me.call('GET', '/api/songs/song-fix')).json.lines, song().lines);
});

test('PUT /api/songs/:id/line-times: not for the shared guest, nor a song that is not ready', async () => {
  const ctx = makeApp();
  const shared = await ctx.call('PUT', '/api/songs/song-1/line-times', { lines: [{ id: 'song-1-l0', startMs: 0, endMs: 100 }] });
  assert.equal(shared.status, 403);
  assert.equal(shared.json.error.code, 'sign_in_required');
  const me = await deviceGuest(ctx);
  await ctx.repo.saveSong(me.id, { ...song(), status: 'draft' });
  const draft = await me.call('PUT', '/api/songs/song-fix/line-times', { lines: [{ id: 'song-fix-l1', startMs: 4500, endMs: 6500 }] });
  assert.equal(draft.status, 409);
  assert.equal(draft.json.error.code, 'song_not_ready');
});

// ---------- Postgres ----------

/** Own database next to TEST_DATABASE_URL's (pg-repo.test.ts wipes that one while running). Wiped. */
const base = process.env.TEST_DATABASE_URL;
const opts = { skip: base ? false : 'TEST_DATABASE_URL not set' };
let pool: pg.Pool;
before(async () => {
  if (!base) return;
  const u = new URL(base);
  const name = `${u.pathname.slice(1)}_line_times`;
  const admin = new pg.Pool({ connectionString: base });
  if (!(await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount) await admin.query(`create database "${name}"`);
  await admin.end();
  u.pathname = `/${name}`;
  pool = new pg.Pool({ connectionString: u.href });
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(pool, () => {});
});
after(() => pool?.end());

test('PgRepo.setLineTimes changes only the given lines, on the user own song', opts, async () => {
  const repo = new PgRepo(pool);
  const [me, other] = [await repo.createGuest(), await repo.createGuest()];
  const s = song('song-pg-fix');
  await repo.saveSong(me.id, s);
  const { changed } = fixLineTimes(s, moveLineStart(s.lines, 'song-pg-fix-l2', 5500, s.durationMs));
  assert.deepEqual(
    changed.map((l) => l.id),
    ['song-pg-fix-l1', 'song-pg-fix-l2'],
  );
  assert.equal(await repo.setLineTimes(other.id, s.id, changed), undefined);
  assert.deepEqual((await repo.getSong(me.id, s.id))!.lines, s.lines, "another user can't");
  const saved = (await repo.setLineTimes(me.id, s.id, changed))!;
  assert.deepEqual(saved.lines[0], s.lines[0]);
  assert.deepEqual(saved.lines[3], s.lines[3]);
  assert.deepEqual(saved.lines.slice(1, 3), changed);
  // Words can go (stored as none).
  const { words: _, ...bare } = changed[1];
  assert.equal((await repo.setLineTimes(me.id, s.id, [bare]))!.lines[2].words, undefined);
  assert.equal((await repo.getSong(me.id, s.id))!.lines[2].text, s.lines[2].text);
});
