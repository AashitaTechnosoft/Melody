import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceGuest, makeApp } from './helpers.ts';
import { applyFixes, LiveAi, pickHighlights, pickShayari, undoubleEnd } from '../src/ai/service.ts';
import { shayariUserPrompt } from '../src/ai/prompts.ts';
import { shayariAsText } from '../src/shared.ts';

const ID = '7a2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e';
const ask = { thoughts: 'Waiting for her call on a rainy evening', lines: 4, theme: 'missing', style: 'classic', language: 'roman', ghazal: false, penName: '' };
const card = {
  title: 'Intezaar',
  lines: ['Shaam dhali to teri yaad ka diya jala', 'Chai thandi hui aur intezaar chala'],
  glossary: [{ word: 'intezaar', meaning: 'waiting' }],
  thoughts: 'Waiting for her call',
  theme: 'missing',
  style: 'simple',
  language: 'roman',
  ghazal: false,
  penName: 'Kirti',
  design: { background: 'night', font: 'serif' },
  songId: null,
};

test('suggest writes the asked number of takes, each with the asked number of lines', async () => {
  const { call } = makeApp();
  const r = await call('POST', '/api/shayari/suggest', { ...ask, count: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.json.suggestions.length, 2);
  for (const s of r.json.suggestions) {
    assert.equal(s.lines.length, 4);
    assert.ok(s.title);
    assert.equal(s.glossary.length, 1);
  }
  // One take when no count is given; the next is another one.
  const [one, ...more] = (await call('POST', '/api/shayari/suggest', ask)).json.suggestions;
  assert.equal(more.length, 0);
  const [next] = (await call('POST', '/api/shayari/suggest', { ...ask, avoid: [{ title: one.title, lines: one.lines }] })).json.suggestions;
  assert.notEqual(next.title, one.title);
});

test('suggest checks what it is asked', async () => {
  const { call } = makeApp();
  for (const bad of [{ ...ask, lines: 5 }, { ...ask, thoughts: 'a' }, { ...ask, language: 'klingon' }, { ...ask, count: 9 }, { ...ask, penName: 'x'.repeat(31) }]) {
    const r = await call('POST', '/api/shayari/suggest', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.json.error.code, 'validation_error');
  }
});

test('a shayari is saved, read, listed newest first, changed and deleted', async () => {
  const ctx = makeApp();
  const me = await deviceGuest(ctx);
  const first = await me.call('PUT', `/api/shayari/${ID}`, card);
  assert.equal(first.status, 200);
  assert.equal(first.json.id, ID);
  assert.deepEqual(first.json.lines, card.lines);
  assert.deepEqual(first.json.design, card.design);

  const other = '8b2c1c1e-3c55-4b0e-9d3a-0a2f3b4c5d6e';
  await me.call('PUT', `/api/shayari/${other}`, { ...card, title: 'Second' });
  const changed = await me.call('PUT', `/api/shayari/${ID}`, { ...card, title: 'Baarish', songId: 'song-1' });
  assert.equal(changed.json.title, 'Baarish');
  assert.equal(changed.json.songId, 'song-1');
  assert.equal(changed.json.createdAt, first.json.createdAt);

  const list = (await me.call('GET', '/api/shayari')).json;
  assert.deepEqual(
    list.map((s: { id: string }) => s.id),
    [ID, other],
  );
  assert.equal((await me.call('GET', `/api/shayari/${ID}`)).json.title, 'Baarish');

  assert.equal((await me.call('DELETE', `/api/shayari/${ID}`)).status, 204);
  assert.equal((await me.call('DELETE', `/api/shayari/${ID}`)).status, 204);
  assert.equal((await me.call('GET', `/api/shayari/${ID}`)).status, 404);
});

test('nobody else sees a shayari', async () => {
  const ctx = makeApp();
  const a = await deviceGuest(ctx);
  const b = await deviceGuest(ctx);
  await a.call('PUT', `/api/shayari/${ID}`, card);
  assert.equal((await b.call('GET', `/api/shayari/${ID}`)).status, 404);
  assert.deepEqual((await b.call('GET', '/api/shayari')).json, []);
});

test('the shared guest account cannot save', async () => {
  const { call } = makeApp();
  for (const r of [await call('GET', '/api/shayari'), await call('PUT', `/api/shayari/${ID}`, card), await call('DELETE', `/api/shayari/${ID}`)]) {
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'sign_in_required');
  }
});

test('saving refuses empty lines, bad ids and huge designs', async () => {
  const ctx = makeApp();
  const me = await deviceGuest(ctx);
  assert.equal((await me.call('PUT', `/api/shayari/${ID}`, { ...card, lines: [] })).status, 400);
  assert.equal((await me.call('PUT', '/api/shayari/not-a-uuid', card)).status, 400);
  const huge = await me.call('PUT', `/api/shayari/${ID}`, { ...card, design: { note: 'x'.repeat(20_000) } });
  assert.equal(huge.status, 413);
});

test('pickShayari keeps exact line counts, drops repeats and glossary words not in the take', () => {
  const takes = pickShayari(
    [
      { title: 'Ek', lines: ['a line one', 'a line two\na line three', 'a line four', ''], glossary: [{ word: 'four', meaning: 'char' }, { word: 'missing', meaning: 'x' }] },
      { title: 'Ek', lines: ['other', 'b', 'c', 'd'], glossary: [] },
      { title: 'Short', lines: ['only', 'two'], glossary: [] },
      { title: 'Do', lines: ['x1', 'x2', 'x3', 'x4', 'x5'], glossary: [] },
    ],
    { lines: 4, count: 2 },
  );
  assert.deepEqual(takes[0], { title: 'Ek', lines: ['a line one', 'a line two', 'a line three', 'a line four'], glossary: [{ word: 'four', meaning: 'char' }], highlights: [] });
  assert.deepEqual(takes[1].lines, ['x1', 'x2', 'x3', 'x4']);
  assert.throws(() => pickShayari([{ title: 'A', lines: ['one', 'two'], glossary: [] }], { lines: 2, count: 1, avoid: [{ title: 'B', lines: ['One', 'old'] }] }), /only 0 of 1/);
  assert.throws(() => pickShayari([{ title: 'A', lines: ['one'], glossary: [] }], { lines: 2, count: 1 }), /only 0 of 1/);
});

test('the prompt asks for ghazal form and the pen name only when they apply', () => {
  const base = { ...ask, theme: 'love', style: 'simple', language: 'hindi', count: 3 } as const;
  const two = shayariUserPrompt({ ...base, lines: 2, ghazal: true, penName: '' });
  assert.doesNotMatch(two, /radif/);
  const eight = shayariUserPrompt({ ...base, lines: 8, ghazal: true, penName: 'Aashna' });
  assert.match(eight, /radif/);
  assert.match(eight, /exactly 8 lines \(4 couplets\)/);
  assert.match(eight, /"Aashna"/);
});

test('shayariAsText breaks couplets apart and signs with the pen name', () => {
  assert.equal(shayariAsText({ title: 'T', lines: ['1', '2', '3', '4'], penName: 'K' }, true), 'T\n\n1\n2\n\n3\n4\n\n— K');
  assert.equal(shayariAsText({ title: 'T', lines: ['1', '2'] }), '1\n2');
});

test('scholarly marks are taken off Latin letters, other scripts stay', () => {
  const [s] = pickShayari([{ title: 'Café', lines: ['Kamre mein muṛā sa kambal', 'क़लम की ज़ुबाँ'], glossary: [] }], { lines: 2, count: 1 });
  assert.deepEqual([s.title, ...s.lines], ['Café', 'Kamre mein mura sa kambal', 'क़लम की ज़ुबाँ']);
});

test('pickShayari keeps only highlights found in the take', () => {
  const [take] = pickShayari(
    [{ title: 'Ek', lines: ['Shaam dhali to teri yaad ka diya jala', 'Chai thandi hui aur intezaar chala'], glossary: [], highlights: ['diya', 'chaand', 'Intezaar', 'diya'] }],
    { lines: 2, count: 1 },
  );
  // "chaand" is not in it; "Intezaar" is, written in lower case; the repeat goes.
  assert.deepEqual(take.highlights, ['diya', 'intezaar']);
});

test('pickHighlights: at most 3, copied as the line writes them, punctuation and quotes trimmed', () => {
  const lines = ['शाम ढली तो तेरी याद का दिया जला', 'چائے ٹھنڈی ہوئی اور انتظار چلا', 'The tea went cold, the waiting kept its camp'];
  assert.deepEqual(pickHighlights(['दिया', 'انتظار', '"The tea"', 'camp'], lines), ['दिया', 'انتظار', 'The tea']);
  assert.deepEqual(pickHighlights(['tea went cold,', '  ', 'missing word', 'WAITING'], lines), ['tea went cold', 'waiting']);
  assert.deepEqual(pickHighlights([], lines), []);
});

test('suggested shayari carry highlights; saved ones keep them', async () => {
  const ctx = makeApp();
  const r = await ctx.call('POST', '/api/shayari/suggest', { ...ask, count: 2 });
  for (const s of r.json.suggestions) {
    assert.ok(s.highlights.length >= 1);
    for (const h of s.highlights) assert.ok(s.lines.some((l: string) => l.includes(h)));
  }
  const me = await deviceGuest(ctx);
  assert.deepEqual((await me.call('PUT', `/api/shayari/${ID}`, { ...card, highlights: ['diya'] })).json.highlights, ['diya']);
  assert.deepEqual((await me.call('GET', `/api/shayari/${ID}`)).json.highlights, ['diya']);
});

test('the prompt asks for highlights copied from the lines', () => {
  assert.match(shayariUserPrompt({ ...ask, theme: 'love', style: 'simple', language: 'hindi', lines: 2, count: 2 }), /highlights/);
});

test('undoubleEnd: an end said twice to fill the beat is said once; real Hindi doubling stays', () => {
  const cases = [
    ['तेरी दुआ मेरे संग है, संग है', 'तेरी दुआ मेरे संग है'],
    ['याद तेरी हमेशा रहेगी, रहेगी।', 'याद तेरी हमेशा रहेगी।'],
    ['raat dhalti rahi dheere dheere', 'raat dhalti rahi dheere dheere'],
    ['tu mere saath hai', 'tu mere saath hai'],
    ['hai, hai', 'hai, hai'],
  ];
  for (const [line, want] of cases) assert.equal(undoubleEnd(line), want);
});

test('applyFixes takes corrections, not rewrites', () => {
  const lines = ['tu ek message bhi na kar saki', 'main teri awaaz sunti hoon'];
  assert.deepEqual(applyFixes(lines, [{ n: 1, text: '1. tu ek message bhi na kar saka' }]), ['tu ek message bhi na kar saka', lines[1]]);
  assert.deepEqual(applyFixes(lines, [{ n: 2, text: 'मैं तेरी आवाज़ सुनती हूँ' }, { n: 1, text: 'tu' }, { n: 9, text: 'x' }, { n: 1, text: '' }]), lines);
});

/** A LiveAi whose model writes one take and then proofreads it as `proof` says. */
function proofed(proof: () => Promise<unknown>) {
  const labels: string[] = [];
  const ai = new LiveAi((async (c: { label: string }) => {
    labels.push(c.label);
    return c.label === 'proofread' ? proof() : { shayaris: [{ angle: '', title: 'Khamoshi', lines: ['tu ek lafz bhi na keh saki', 'main ab bhi yahin rehti hoon'], glossary: [], highlights: ['keh saki'] }] };
  }) as never);
  return { ai, labels };
}
const live = { thoughts: 'x', lines: 2, theme: 'heartbreak', style: 'simple', language: 'roman', ghazal: false, penName: '', count: 1 } as const;

test('a shayari is proofread before it is shown; without it the lines stay; English is not', async () => {
  const good = proofed(async () => ({ corrections: [{ n: 1, text: 'tu ek lafz bhi na keh saka' }] }));
  const [take] = await good.ai.suggestShayari(live);
  assert.equal(take.lines[0], 'tu ek lafz bhi na keh saka');
  // The highlight was in the wrong line only.
  assert.deepEqual(take.highlights, []);

  const down = proofed(async () => Promise.reject(new Error('down')));
  assert.equal((await down.ai.suggestShayari(live))[0].lines[0], 'tu ek lafz bhi na keh saki');

  const english = proofed(async () => ({ corrections: [] }));
  await english.ai.suggestShayari({ ...live, language: 'english' });
  assert.deepEqual(english.labels, ['shayari']);
});

test('a take is written again with a change', async () => {
  const { call } = makeApp();
  const change = { how: 'name', title: 'Khamoshi', lines: ['a', 'b', 'c', 'd'], name: 'Riya' };
  assert.equal((await call('POST', '/api/shayari/suggest', { ...ask, count: 1, change })).status, 200);
  assert.equal((await call('POST', '/api/shayari/suggest', { ...ask, count: 1, change: { ...change, name: undefined } })).status, 400);
  const text = shayariUserPrompt({ ...live, lines: 4, change: { ...change, how: 'name' } });
  assert.match(text, /<name>Riya<\/name>/);
  assert.match(text, /exactly 1 take: this one with that change, in exactly 4 lines/);
});
