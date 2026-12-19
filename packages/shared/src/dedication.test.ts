import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creditLines, dedicationSongInput, occasionGreeting, tributeKey, tributeLanguage, type DedicationPerson, type Tribute } from './dedication.ts';

const person: DedicationPerson = { name: 'Archana', relation: 'our senior', occasion: 'birthday', details: 'PEC 1987, loves dancing', from: 'Pankaj', language: 'hindi' };
const line = 'a'.repeat(70);
const tribute: Tribute = { headline: 'Happy Birthday Archana', opening: ['one', 'two', 'three', 'four'], closing: ['bye', 'bye'] };

test('dedicationSongInput keeps the name, details and greeting verbatim', () => {
  const s = dedicationSongInput(person, tribute, ['p1', 'p2']);
  assert.ok(s.thoughts.includes('Archana… o Archana'));
  assert.ok(s.thoughts.includes('PEC 1987, loves dancing'));
  assert.ok(s.thoughts.includes(occasionGreeting('birthday', 'Archana', 'hindi')));
  assert.equal(s.mood, 'happy');
  assert.equal(s.language, 'hindi');
  assert.deepEqual(s.photoIds, ['p1', 'p2']);
});

test('dedicationSongInput cuts details, never the name, past 2000', () => {
  const s = dedicationSongInput({ ...person, details: 'x'.repeat(1500) }, { ...tribute, opening: Array(8).fill(line) }, []);
  assert.ok(s.thoughts.length <= 2000);
  assert.ok(s.thoughts.includes('Archana… o Archana'));
  assert.ok(s.thoughts.includes(occasionGreeting('birthday', 'Archana', 'hindi')));
});

test('dedicationSongInput picks mood and genre', () => {
  assert.equal(dedicationSongInput({ ...person, occasion: 'anniversary' }, tribute, []).mood, 'romantic');
  assert.equal(dedicationSongInput({ ...person, occasion: 'farewell' }, tribute, []).mood, 'nostalgic');
  assert.equal(dedicationSongInput({ ...person, occasion: 'thanks', language: 'english' }, tribute, []).genre, 'pop');
  assert.equal(dedicationSongInput(person, tribute, []).genre, 'bollywood');
  for (const language of ['english', 'spanish', 'french'] as const) assert.equal(dedicationSongInput({ ...person, language }, tribute, []).genre, 'pop');
  for (const language of ['hindi', 'hinglish', 'urdu', 'punjabi', 'tamil'] as const) assert.equal(dedicationSongInput({ ...person, language }, tribute, []).genre, 'bollywood');
});

test('occasionGreeting never changes the name', () => {
  assert.equal(occasionGreeting('birthday', 'Archana', 'english'), 'Happy Birthday, Archana!');
  assert.equal(occasionGreeting('birthday', 'Archana', 'hindi'), 'जन्मदिन मुबारक हो Archana!');
  assert.ok(occasionGreeting('birthday', 'علی $& رضا', 'urdu').includes('علی $& رضا'));
});

test('creditLines', () => {
  assert.deepEqual(creditLines({ show: false, creator: 'x' }), []);
  assert.deepEqual(creditLines({ show: true, creator: '' }), ['Aashita.ai (Authentic Intelligence)']);
  assert.deepEqual(creditLines({ show: true, creator: 'Pankaj Gupta (1985-89)' }), ['Creativity - Pankaj Gupta (1985-89)', 'Aashita.ai (Authentic Intelligence)']);
});

test('tributeKey changes when a line changes and ignores outer spaces', () => {
  const a = tributeKey(tribute);
  assert.equal(tributeKey({ ...tribute, opening: tribute.opening.map((s) => ` ${s} `) }), a);
  assert.notEqual(tributeKey({ ...tribute, closing: ['bye', 'bye!'] }), a);
});

test('tributeLanguage follows the chosen language, else the script of the name and details', () => {
  assert.equal(tributeLanguage({ ...person, language: 'hindi' }), 'hindi');
  assert.equal(tributeLanguage({ ...person, language: 'urdu' }), 'urdu');
  assert.equal(tributeLanguage({ ...person, language: 'english' }), 'english');
  assert.equal(tributeLanguage({ ...person, language: 'hinglish', name: 'Archana', details: 'PEC 1987' }), 'roman');
  assert.equal(tributeLanguage({ ...person, language: 'english', name: 'अर्चना' }), 'hindi');
});
