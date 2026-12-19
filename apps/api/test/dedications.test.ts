import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from '../src/repo.ts';
import { pickTribute } from '../src/ai/service.ts';
import { tributeUserPrompt } from '../src/ai/prompts.ts';
import type { Dedication, DedicationPerson } from '../src/shared.ts';

const person: DedicationPerson = { name: 'Archana', relation: 'our senior', occasion: 'birthday', details: 'PEC 1987, loves dancing', from: 'Pankaj', language: 'hindi' };

function take(opening: string[], extra: Partial<{ headline: string; closing: string[] }> = {}) {
  return { angle: 'spirit', headline: 'Happy Birthday Archana', opening, closing: ['Keep smiling', 'Happy Birthday, Archana!'], ...extra };
}

function dedication(id: string, updatedAt: string): Dedication {
  return {
    id,
    person,
    photoIds: ['p1'],
    tribute: { headline: 'Happy Birthday Archana', opening: ['a', 'b', 'c', 'd'], closing: ['e', 'f'] },
    songId: null,
    recitation: null,
    videoId: null,
    credit: { show: true, creator: 'Pankaj' },
    createdAt: updatedAt,
    updatedAt,
  };
}

test('tributeUserPrompt carries the person as data and asks for N takes', () => {
  const p = tributeUserPrompt({ person, count: 2, photoNotes: ['green lehenga'] });
  assert.ok(p.includes('<person>'));
  assert.ok(p.includes('Archana'));
  assert.ok(p.includes('PEC 1987, loves dancing'));
  assert.ok(p.includes('Write exactly 2 different takes'));
  assert.ok(p.includes('Devanagari'));
});

test('pickTribute cleans and refuses short takes', () => {
  const long = 'word '.repeat(16).trim(); // 79 chars
  const out = pickTribute([take(['a1', 'b2', 'c3']), take(['  one ', '', long, 'three', 'four'])], { count: 1 });
  assert.equal(out.length, 1);
  assert.equal(out[0].opening.length, 4);
  assert.equal(out[0].opening[0], 'one');
  assert.ok(out[0].opening[1].length <= 70 && out[0].opening[1].length > 40);
  assert.ok(!out[0].opening[1].endsWith(' ') && !out[0].opening[1].endsWith('wor'));
  assert.throws(() => pickTribute([take(['a1', 'b2', 'c3'])], { count: 1 }), /ai_bad_output|only 0 of 1/);
});

test('repo saves, lists newest first, and deletes dedications', async () => {
  const repo = new MemoryRepo();
  const a = dedication('d1', '2026-12-19T10:00:00.000Z');
  const b = dedication('d2', '2026-12-19T11:00:00.000Z');
  await repo.saveDedication('u1', a);
  await repo.saveDedication('u1', b);
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d2', 'd1']);
  await repo.saveDedication('u1', { ...a, updatedAt: '2026-12-19T12:00:00.000Z', songId: 's1' });
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d1', 'd2']);
  assert.equal((await repo.getDedication('u1', 'd1'))?.songId, 's1');
  assert.equal(await repo.getDedication('u2', 'd1'), undefined);
  assert.deepEqual(await repo.listDedications('u2'), []);
  assert.equal(await repo.deleteDedication('u2', 'd1'), false);
  assert.equal(await repo.deleteDedication('u1', 'd1'), true);
  assert.equal(await repo.deleteDedication('u1', 'd1'), false);
  assert.deepEqual((await repo.listDedications('u1')).map((d) => d.id), ['d2']);
});
