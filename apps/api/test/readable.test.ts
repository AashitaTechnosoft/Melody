import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consonants, inLatin } from '../src/catalog/readable.ts';

// The first lines LRCLIB has for "Likhe Jo Khat Tujhe": timed in Urdu script, untimed in Latin.
const TIMED = [
  { startMs: 17210, text: 'لکھے جو خط تجھے، وہ تیری یاد میں' },
  { startMs: 25940, text: 'ہزاروں رنگ کے نظارے بن گئے' },
  { startMs: 33000, text: '' },
  { startMs: 35220, text: 'لکھے جو خط تجھے، وہ تیری یاد میں' },
];
const PLAIN = ['Likhe Jo Khat Tuje Vo Teri Yaad Mein', 'Hazaaron Rang Ke Najaare Ban Gae', 'Savera Jab Hua To Phool Ban Gae', 'Jo Raat Aayi To Sitaare Ban Gae'];

test('readable lyrics: the Urdu lines’ times go on the Latin words that sound the same', () => {
  assert.deepEqual(inLatin(TIMED, PLAIN), [
    { startMs: 17210, text: PLAIN[0] },
    { startMs: 25940, text: PLAIN[1] },
    { startMs: 33000, text: '' },
    { startMs: 35220, text: PLAIN[0] },
  ]);
});

test('readable lyrics: the words of another song get no times', () => {
  assert.equal(inLatin(TIMED, ['Tum hi ho, ab tum hi ho', 'Zindagi ab tum hi ho', 'Chain bhi mera dard bhi']), undefined);
  assert.equal(inLatin(TIMED, []), undefined);
});

test('readable lyrics: both scripts give the same consonants', () => {
  assert.equal(consonants('ہزاروں رنگ کے نظارے بن گئے'), consonants('Hazaaron Rang Ke Nazare Ban Gae'));
});
