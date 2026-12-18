/** POST /api/lyrics/tidy: the person's own lyrics in lines and sections, their words kept. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftInput, makeApp } from './helpers.ts';
import { MockAi } from './mock-ai.ts';
import { tidyUserPrompt, TIDY_SYSTEM } from '../src/ai/prompts.ts';
import { PASTE_LIMITS, type SongLyrics } from '../src/shared.ts';

const TIDY = `[Verse 1]
G   D   Em   C
Main raaston pe chalta raha
Tera naam hi kehta raha

[Chorus x2]
Tu hi meri dua
Tu hi mera jahan`;

const RUN_ON =
  'we walked along the river in the evening light the city humming softly your hand in mine the lamps coming on one by one and I knew this was home and I knew I would stay';

test('tidy: tidy lyrics are done by the rules, without the AI', async () => {
  const ai = new MockAi();
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: TIDY, isDuet: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.by, 'rules');
  assert.equal(ai.tidyCalls, 0);
  const lyrics = r.json.lyrics as SongLyrics;
  assert.deepEqual(
    lyrics.lines.map((l) => [l.section, l.text]),
    [
      ['verse', 'Main raaston pe chalta raha'],
      ['verse', 'Tera naam hi kehta raha'],
      ['chorus', 'Tu hi meri dua'],
      ['chorus', 'Tu hi mera jahan'],
      ['chorus', 'Tu hi meri dua'],
      ['chorus', 'Tu hi mera jahan'],
    ],
  );
  assert.equal(r.json.report.chords, 1);
  assert.equal(r.json.report.repeats, 2);
  assert.equal(lyrics.title, 'Tu hi meri dua');
});

test('tidy: messy lyrics go to the AI, and its answer is used when it kept the words', async () => {
  const ai = new MockAi();
  const words = RUN_ON.split(' ');
  ai.tidied = {
    title: 'This was home',
    lines: [
      { section: 'verse', part: 'male', text: words.slice(0, 8).join(' ') },
      { section: 'verse', part: 'male', text: words.slice(8, 16).join(' ') },
      { section: 'verse', part: 'male', text: words.slice(16, 24).join(' ') },
      { section: 'chorus', part: 'both', text: words.slice(24).join(' ') },
    ],
  };
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: RUN_ON, isDuet: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.by, 'ai');
  assert.equal(ai.tidyCalls, 1);
  assert.equal(r.json.lyrics.lines.length, 4);
  // A solo song: everyone sings "both", whatever the AI said.
  assert.ok((r.json.lyrics as SongLyrics).lines.every((l) => l.part === 'both'));
});

test('tidy: an AI answer that changed the words is dropped for the rules', async () => {
  const ai = new MockAi();
  ai.tidied = { title: 'Home', lines: [{ section: 'chorus', part: 'both', text: 'We found our way back home tonight, my love' }] };
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: RUN_ON, isDuet: false });
  assert.equal(r.status, 200);
  assert.equal(r.json.by, 'rules');
  assert.equal(ai.tidyCalls, 1);
  assert.equal((r.json.lyrics as SongLyrics).lines.map((l) => l.text).join(' '), RUN_ON);
});

test('tidy: an AI answer with one word left out is dropped: the words must be exactly theirs', async () => {
  const ai = new MockAi();
  const words = RUN_ON.split(' ');
  ai.tidied = { title: 'Home', lines: [{ section: 'verse', part: 'both', text: words.slice(0, 12).join(' ') }, { section: 'chorus', part: 'both', text: words.slice(13).join(' ') }] };
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: RUN_ON, isDuet: false });
  assert.equal(r.status, 200);
  assert.equal(r.json.by, 'rules');
  assert.equal((r.json.lyrics as SongLyrics).lines.map((l) => l.text).join(' '), RUN_ON);
});

test('tidy: lyrics longer than one song are refused, not cut', async () => {
  const ai = new MockAi();
  const { call } = makeApp({ ai });
  const text = Array.from({ length: PASTE_LIMITS.linesMax + 3 }, (_, i) => `line number ${i + 1} of a long song`).join('\n');
  const r = await call('POST', '/api/lyrics/tidy', { text, isDuet: false });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.equal(r.json.error.code, 'lyrics_too_long');
  assert.match(r.json.error.message, /Take out 3 lines/);
  assert.equal(ai.tidyCalls, 0);
});

test('tidy: a failing AI falls back to the rules', async () => {
  const ai = new MockAi(); // tidied is null: tidyLyrics throws
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: RUN_ON, isDuet: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.by, 'rules');
  assert.ok(r.json.lyrics.lines.length > 1);
});

test('tidy: validation, and text with no lyric lines', async () => {
  const { call } = makeApp();
  for (const bad of [{ text: '', isDuet: true }, { text: '   ', isDuet: false }, { text: 'x'.repeat(PASTE_LIMITS.boxMax + 1), isDuet: true }, { text: 'la la', isDuet: 'no' }]) {
    const r = await call('POST', '/api/lyrics/tidy', bad);
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 80));
  }
  const r = await call('POST', '/api/lyrics/tidy', { text: 'Am G C\n[00:12]\nSinger: Someone', isDuet: true });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'no_lyrics');
});

test('tidy: the prompt keeps the words in tags and forbids rewriting', () => {
  const p = tidyUserPrompt({ text: TIDY, isDuet: true });
  assert.ok(p.includes(`<lyrics>\n${TIDY}\n</lyrics>`));
  assert.match(p, /duet/);
  assert.match(TIDY_SYSTEM, /Never translate, transliterate, rewrite/);
});

test('draft: a long song of own lyrics is taken; one over the ACE-Step limit is not', async () => {
  const { call } = makeApp();
  const line = 'tera mera saath rahe har pal yahan'; // 34 characters
  const long: SongLyrics = { title: 'Saath', lines: Array.from({ length: 80 }, (_, i) => ({ section: i % 8 < 4 ? 'verse' : 'chorus', part: 'both', text: line })) };
  const ok = await call('POST', '/api/songs/draft', { ...draftInput, isDuet: false, lyrics: long });
  assert.equal(ok.status, 201, JSON.stringify(ok.json).slice(0, 300));
  assert.equal(ok.json.lines.length, 80);

  const tooLong: SongLyrics = { ...long, lines: long.lines.map((l) => ({ ...l, text: `${line} ${line}` })) };
  const r = await call('POST', '/api/songs/draft', { ...draftInput, isDuet: false, lyrics: tooLong });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'validation_error');
});

const NOTES = `[COMPOSITION & VOICE INSTRUCTIONS] Warm Indian female playback voice. MUSIC: * Tempo: approximately 96 BPM. * Begin with soft piano and Indian flute.`;

test('tidy: instructions written in with the lyrics come back apart, never sung', async () => {
  const ai = new MockAi();
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: `${TIDY}\n\n${NOTES}`, isDuet: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.by, 'rules');
  assert.equal(r.json.instructions, NOTES.replace('[COMPOSITION & VOICE INSTRUCTIONS] ', ''));
  assert.equal((r.json.lyrics as SongLyrics).lines.length, 6);
  assert.ok(!(r.json.lyrics as SongLyrics).lines.some((l) => /piano|voice/i.test(l.text)));
  // None: the answer has no `instructions`.
  assert.equal((await call('POST', '/api/lyrics/tidy', { text: TIDY, isDuet: false })).json.instructions, undefined);
});

test('tidy: messy lyrics go to the AI without their instructions', async () => {
  const ai = new MockAi();
  const words = RUN_ON.split(' ');
  ai.tidied = { title: 'Home', lines: [{ section: 'verse', part: 'both', text: words.slice(0, 18).join(' ') }, { section: 'chorus', part: 'both', text: words.slice(18).join(' ') }] };
  const { call } = makeApp({ ai });
  const r = await call('POST', '/api/lyrics/tidy', { text: `${RUN_ON} ${NOTES}`, isDuet: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.by, 'ai');
  assert.equal(ai.tidyText, RUN_ON);
  assert.match(r.json.instructions, /^Warm Indian female playback voice/);
});

test('tidy: a title the person gave is kept as written, not the AI\'s', async () => {
  const words = RUN_ON.split(' ');
  const given = 'मेरा रेयान, मेरी दुआ ❤️';
  for (const text of [`TITLE: ${given}\n\n${RUN_ON}`, `${given}\n[Verse]\n${RUN_ON}`]) {
    const ai = new MockAi();
    ai.tidied = { title: 'मेरे रेयान, मेरी दुआ', lines: [{ section: 'verse', part: 'both', text: words.slice(0, 18).join(' ') }, { section: 'chorus', part: 'both', text: words.slice(18).join(' ') }] };
    const { call } = makeApp({ ai });
    const r = await call('POST', '/api/lyrics/tidy', { text, isDuet: false });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.by, 'ai', text);
    assert.equal(r.json.lyrics.title, given, text);
  }
  // No title given: the AI names the song.
  const ai = new MockAi();
  ai.tidied = { title: 'This was home', lines: [{ section: 'verse', part: 'both', text: RUN_ON }] };
  const { call } = makeApp({ ai });
  assert.equal((await call('POST', '/api/lyrics/tidy', { text: RUN_ON, isDuet: false })).json.lyrics.title, 'This was home');
});
