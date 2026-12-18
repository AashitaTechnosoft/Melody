import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCompositionPlan, composeRequest, ElevenLabsMusicProvider } from '../src/music/elevenlabs.ts';
import { draftSong } from './mock-ai.ts';
import { mockSongs } from '../src/shared.ts';

const duet = draftSong({ thoughts: 'rain on the window', mood: 'calm', genre: 'lofi', language: 'english', isDuet: true, tempo: 'fast' });

test('composition plan respects the documented music_v1 limits', () => {
  for (const song of [duet, ...mockSongs]) {
    const plan = buildCompositionPlan(song);
    assert.equal(plan.sections.flatMap((s) => s.lines).length, song.lines.length, 'every lyric line is in the plan');
    for (const s of plan.sections) {
      assert.ok(s.section_name.length >= 1 && s.section_name.length <= 100);
      assert.ok(s.duration_ms >= 3000 && s.duration_ms <= 120000, `${s.duration_ms}`);
      assert.ok(s.lines.length <= 30 && s.lines.every((l) => l.length <= 200));
    }
  }
  const plan = buildCompositionPlan(duet);
  assert.ok(plan.sections.some((s) => s.positive_local_styles.includes('male lead vocal')));
  assert.ok(plan.sections.some((s) => s.positive_local_styles.includes('female lead vocal')));
});

test('compose request is built but never sent; generate() refuses without network', async () => {
  const req = composeRequest(duet, 'k');
  assert.equal(req.method, 'POST');
  assert.equal(new URL(req.url).pathname, '/v1/music/detailed');
  assert.equal(req.headers.get('xi-api-key'), 'k');
  const body = await req.json();
  assert.equal(body.model_id, 'music_v1');
  assert.ok(body.composition_plan.sections.length > 0);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (() => assert.fail('ElevenLabs must not be called')) as typeof fetch;
  try {
    await assert.rejects(new ElevenLabsMusicProvider(undefined).generate(duet, () => {}), /ELEVENLABS_API_KEY/);
    await assert.rejects(new ElevenLabsMusicProvider('k').generate(duet, () => {}), /not implemented/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('own instructions: the voice, the felt section, notes and respelled names reach the plan', () => {
  const solo = draftSong({ thoughts: 'for my son', mood: 'happy', genre: 'bollywood', language: 'hindi', isDuet: false, tempo: 'medium' });
  const lines = solo.lines.map((l, i) => ({ ...l, text: i === 0 ? 'मेरे रेयान' : i === 5 ? 'पर सबसे पहले अच्छा इंसान बन जाना।' : l.text }));
  const song = { ...solo, lines, instructions: 'Female voice, warm. Pronounce “रेयान” as “Ray-aan”. Begin with soft piano. Give special emphasis to: “पर सबसे पहले अच्छा इंसान बन जाना।”' };
  const plan = buildCompositionPlan(song);
  assert.equal(plan.positive_global_styles.at(-1), 'Female voice, warm. Begin with soft piano.');
  const voiced = plan.sections.filter((s) => s.lines.length);
  assert.ok(voiced.every((s) => s.positive_local_styles.includes('female lead vocal')));
  const felt = voiced.filter((s) => s.positive_local_styles.some((p) => p.startsWith('special emotional emphasis')));
  assert.equal(felt.length, 1);
  assert.ok(felt[0].lines.includes('पर सबसे पहले अच्छा इंसान बन जाना।'));
  assert.equal(voiced[0].lines[0], 'मेरे Ray-aan');
  assert.equal(song.lines[0].text, 'मेरे रेयान');
});
