import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emphasisedLines, MUSIC_NOTES_MAX, respell, songDirections } from './song-instructions.ts';

/** Pankaj sir's instructions for Rayan's song, as pasted (one run-on line). */
const RAYAN = `Create an original, heart-touching Hindi Bollywood birthday ballad. VOICE: * Warm, expressive Indian female playback voice. * The singer is the mother herself, speaking and singing directly to her son. * The spoken introduction must sound like a personal mother-to-son conversation, not a formal dedication or third-person narration. * Never say “Yuvika Ji” or address Yuvika by name. * Maintain natural, emotionally expressive Hindi pronunciation. NAME PRONUNCIATION: * The son’s name is written as “रेयान”. * Pronounce it consistently as “Ray-aan”, in two clear syllables. * Never pronounce it as “रियान”. MUSIC: * Tempo: approximately 96 BPM, 4/4. * Begin with soft piano and Indian flute. * Add acoustic guitar, gentle strings and light percussion in the mukhda. * Give the football antara a youthful, cheerful energy. * Build cinematic strings in the second antara. * Give special emotional emphasis to: “पर सबसे पहले अच्छा इंसान बन जाना।” * End with soft piano, flute and an intimate mother’s voice. Keep the melody memorable, emotional, joyful and inspirational. Preserve all lyrics. Do not add any age or extra names.`;

test('songDirections: Rayan’s instructions', () => {
  const d = songDirections(RAYAN);
  assert.equal(d.bpm, 96);
  assert.equal(d.voice, 'female');
  assert.deepEqual(d.pronounce, [{ word: 'रेयान', sound: 'Ray-aan' }]);
  assert.deepEqual(d.emphasis, ['पर सबसे पहले अच्छा इंसान बन जाना।']);
  assert.ok(d.music.startsWith('Begin with soft piano and Indian flute.'), d.music);
  assert.ok(d.music.includes('Build cinematic strings in the second antara.'));
  assert.ok(d.music.length <= MUSIC_NOTES_MAX);
  // Rules about the words, the tempo, names and emphasis are not music notes.
  for (const gone of ['Preserve', 'Yuvika', 'BPM', 'Ray-aan', 'emphasis', 'Never']) assert.ok(!d.music.includes(gone), gone);
});

test('songDirections: other ways of writing it', () => {
  const a = songDirections('Voice: male\nTempo 120\nPronounce "Kabir" as "Kuh-beer".\n"Aarav" is pronounced as "Aa-rav".\nStress the line "you are my sky"');
  assert.equal(a.bpm, 120);
  assert.equal(a.voice, 'male');
  assert.deepEqual(a.pronounce, [
    { word: 'Kabir', sound: 'Kuh-beer' },
    { word: 'Aarav', sound: 'Aa-rav' },
  ]);
  assert.deepEqual(a.emphasis, ['you are my sky']);
  const b = songDirections('NAME PRONUNCIATION:\nरेयान → Ray-aan\nMUSIC:\n- soft tabla and flute\n- slow and gentle');
  assert.deepEqual(b.pronounce, [{ word: 'रेयान', sound: 'Ray-aan' }]);
  assert.equal(b.music, 'soft tabla and flute slow and gentle');
  assert.equal(b.voice, undefined);
});

test('songDirections: nothing asked, nothing given; a duet or both voices names no one voice', () => {
  assert.deepEqual(songDirections(''), { pronounce: [], emphasis: [], music: '' });
  assert.deepEqual(songDirections(undefined), { pronounce: [], emphasis: [], music: '' });
  assert.equal(songDirections('A duet: male and female voices taking turns.').voice, undefined);
  assert.equal(songDirections('Female voice for the verses, male voice for the chorus.').voice, undefined);
  // A song for a mother sung by a man.
  assert.equal(songDirections('A song for my mother. Male voice, soft.').voice, 'male');
  assert.equal(songDirections('Tempo: 300 bpm').bpm, undefined);
});

test('respell: whole words only, the song’s text unchanged', () => {
  const p = [{ word: 'रेयान', sound: 'Ray-aan' }];
  const line = 'मेरे रेयान, मेरे अरमान, मुस्कुराते रहना मेरे प्यारे रेयान।';
  assert.equal(respell(line, p), 'मेरे Ray-aan, मेरे अरमान, मुस्कुराते रहना मेरे प्यारे Ray-aan।');
  // "रेयानों" is another word.
  assert.equal(respell('रेयानों का', p), 'रेयानों का');
  assert.equal(respell('Kabir and Kabira', [{ word: 'Kabir', sound: 'Kuh-beer' }]), 'Kuh-beer and Kabira');
  assert.equal(respell(line, []), line);
});

test('emphasisedLines: the line, or the lines of a longer quote', () => {
  const lines = [{ text: 'एक अच्छा प्रोफेशनल बनकर दिखाना,' }, { text: 'पर सबसे पहले अच्छा इंसान बन जाना।' }, { text: 'दूसरों के दर्द को भी समझना,' }];
  assert.deepEqual(emphasisedLines(lines, ['पर सबसे पहले अच्छा इंसान बन जाना।']), [1]);
  assert.deepEqual(emphasisedLines(lines, ['पर सबसे पहले अच्छा इंसान बन जाना, दूसरों के दर्द को भी समझना']), [1, 2]);
  assert.deepEqual(emphasisedLines(lines, ['बन']), []);
  assert.deepEqual(emphasisedLines(lines, []), []);
});
