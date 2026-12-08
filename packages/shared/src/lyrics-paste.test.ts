import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptWords, looksLikeLyrics, lyricsPlainText, parseHeader, PASTE_LIMITS, tidyLyrics } from './lyrics-paste.ts';

const HINDI = `मुखड़ा
तेरी यादों में खोया रहता हूँ
हर पल तुझको ही सोचा करता हूँ

अंतरा 1
शाम ढली तो तेरा नाम लिया
चाँद ने भी मेरा साथ दिया

मुखड़ा
तेरी यादों में खोया रहता हूँ
हर पल तुझको ही सोचा करता हूँ

अंतरा 2
बारिश की बूँदों में तेरी हँसी
दिल की गलियों में तेरी कमी`;

const ENGLISH_CHORDS = `Song: Paper Boats
Singer: Someone
[00:12.30] G        D
[00:12.30] We folded paper boats in June
[00:15.10] Em       C
[00:15.10] And sent them racing to the moon

[Chorus]
[00:20.00] Oh, carry me home (x2)
[00:24.00] Carry me home tonight

[Verse 2]
Rain on the window, songs on the radio
Your hand in mine and nowhere else to go

[Chorus]

You might also like
12Embed`;

test('looksLikeLyrics: pasted songs read as lyrics', () => {
  assert.ok(looksLikeLyrics(HINDI));
  assert.ok(looksLikeLyrics(ENGLISH_CHORDS));
  // No headers, but stanzas and a repeated chorus.
  assert.ok(looksLikeLyrics('Tujhe dekha to ye jaana sanam\nPyaar hota hai deewana sanam\n\nAb yahan se kahan jaayein hum\nTeri baahon mein mar jaayein hum\n\nTujhe dekha to ye jaana sanam\nPyaar hota hai deewana sanam'));
  // Many short lines, no breaks.
  assert.ok(looksLikeLyrics(Array.from({ length: 8 }, (_, i) => `line number ${i} of the song goes here`).join('\n')));
});

test('looksLikeLyrics: thoughts stay thoughts', () => {
  for (const t of [
    '',
    'Missing my best friend who moved to another city',
    'A song for my mom.\nShe loves chai and old Kishore songs.\nMake it happy.',
    'Write a song about our college days\nthe canteen\nthe bunked classes\nthe last farewell',
    'We met in the monsoon of 2019. I was late for my train and she lent me her umbrella. We have been together ever since and next month is our wedding, so I want a song that tells this story.',
    'Line one.\nThis is a long sentence that explains what I want the song to be about in detail.\nAnother long sentence that continues the story about how we met in Pune.\nAnd a final sentence about the wedding next month and the family.',
  ])
    assert.ok(!looksLikeLyrics(t), t);
});

test('parseHeader: section and voice headers, not lyric lines', () => {
  assert.deepEqual(parseHeader('[Chorus x2]'), { section: 'chorus', part: undefined, repeat: 2 });
  assert.deepEqual(parseHeader('Verse 2 (Female):'), { section: 'verse', part: 'female', repeat: 1 });
  assert.deepEqual(parseHeader('[Verse 1: Arijit Singh]'), { section: 'verse', part: undefined, repeat: 1 });
  assert.deepEqual(parseHeader('Pre-Chorus'), { section: 'prechorus', part: undefined, repeat: 1 });
  assert.deepEqual(parseHeader('अंतरा 1'), { section: 'verse', part: undefined, repeat: 1 });
  assert.deepEqual(parseHeader('[Male & Female]'), { section: undefined, part: 'both', repeat: 1 });
  assert.deepEqual(parseHeader('M:'), { section: undefined, part: 'male', repeat: 1 });
  assert.equal(parseHeader('V1')?.section, 'verse');
  for (const t of ['Him and her', 'All of me', 'Verse of the poet in the night', '(Oh oh oh)', 'Break my heart again', 'F']) assert.equal(parseHeader(t), null, t);
});

test('tidyLyrics: Hindi mukhda and antaras become chorus and verses, words kept', () => {
  const { lyrics, report, messy } = tidyLyrics(HINDI, true);
  assert.equal(messy, false);
  assert.ok(report.labelled);
  assert.equal(lyrics.lines.length, 8);
  assert.deepEqual(
    lyrics.lines.map((l) => l.section),
    ['chorus', 'chorus', 'verse', 'verse', 'chorus', 'chorus', 'verse', 'verse'],
  );
  // Choruses together, verses take turns.
  assert.deepEqual(
    lyrics.lines.map((l) => l.part),
    ['both', 'both', 'male', 'male', 'both', 'both', 'female', 'female'],
  );
  assert.equal(lyrics.title, 'तेरी यादों में खोया रहता हूँ');
  assert.equal(lyrics.lines[2].text, 'शाम ढली तो तेरा नाम लिया');
});

test('tidyLyrics: chords, timestamps, credits and site text go; x2 and an empty [Chorus] are sung out', () => {
  const { lyrics, report } = tidyLyrics(ENGLISH_CHORDS, false);
  assert.equal(lyrics.title, 'Paper Boats');
  const text = lyrics.lines.map((l) => l.text);
  assert.deepEqual(text, [
    'We folded paper boats in June',
    'And sent them racing to the moon',
    'Oh, carry me home',
    'Oh, carry me home',
    'Carry me home tonight',
    'Rain on the window, songs on the radio',
    'Your hand in mine and nowhere else to go',
    'Oh, carry me home',
    'Oh, carry me home',
    'Carry me home tonight',
  ]);
  assert.deepEqual(
    lyrics.lines.map((l) => l.section),
    ['verse', 'verse', 'chorus', 'chorus', 'chorus', 'verse', 'verse', 'chorus', 'chorus', 'chorus'],
  );
  assert.ok(lyrics.lines.every((l) => l.part === 'both'));
  assert.equal(report.chords, 2);
  assert.equal(report.timestamps, 6);
  assert.ok(report.credits >= 3);
  assert.equal(report.repeats, 4);
});

test('tidyLyrics: duet marks set who sings', () => {
  const { lyrics } = tidyLyrics('Male:\nMain tera hoon\nTu meri hai\n\nFemale:\nTu mera hai\nMain teri hoon\n\n[Chorus - Both]\nHum saath hain\nF: bas tu hi tu', true);
  assert.deepEqual(
    lyrics.lines.map((l) => [l.section, l.part, l.text]),
    [
      ['verse', 'male', 'Main tera hoon'],
      ['verse', 'male', 'Tu meri hai'],
      ['verse', 'female', 'Tu mera hai'],
      ['verse', 'female', 'Main teri hoon'],
      ['chorus', 'both', 'Hum saath hain'],
      ['chorus', 'female', 'bas tu hi tu'],
    ],
  );
});

test('tidyLyrics: what repeats is the chorus when nothing is labelled', () => {
  const a = 'Ek do teen chaar\nPaanch chhe saat aath';
  const { lyrics } = tidyLyrics(`${a}\n\nNau das gyaarah\nBaarah terah chaudah\n\n${a}\n\nPandrah solah\nSatrah athaarah\n\nUnnees bees`, false);
  assert.deepEqual([...new Set(lyrics.lines.map((l, i) => `${i}:${l.section}`))].map((s) => s.split(':')[1]), [
    'chorus', 'chorus', 'verse', 'verse', 'chorus', 'chorus', 'verse', 'verse', 'outro',
  ]);
});

test('tidyLyrics: long and run-on text is split and flagged for the AI', () => {
  const runOn = 'we walked along the river in the evening light, the city humming softly, your hand in mine, the lamps coming on one by one, and I knew this was home';
  const { lyrics, messy, report } = tidyLyrics(runOn, false);
  assert.ok(messy);
  assert.ok(report.split > 0);
  assert.ok(lyrics.lines.every((l) => l.text.length <= 90));
  assert.equal(lyricsPlainText(lyrics).replace(/\n/g, ' '), runOn);
  // Many lines and no shape at all.
  assert.ok(tidyLyrics(Array.from({ length: 14 }, (_, i) => `a different line ${i} here`).join('\n'), false).messy);
  assert.ok(!tidyLyrics(HINDI, false).messy);
});

test('tidyLyrics: a song stays within the lines and characters ACE-Step can sing', () => {
  const long = Array.from({ length: 120 }, (_, i) => `line ${i} of a very long song that goes on`).join('\n');
  const { lyrics, report } = tidyLyrics(long, false);
  assert.ok(lyrics.lines.length <= PASTE_LIMITS.linesMax);
  assert.ok(lyrics.lines.reduce((n, l) => n + l.text.length, 0) <= PASTE_LIMITS.charsMax);
  assert.equal(report.cut, 120 - lyrics.lines.length);
});

test('tidyLyrics: a "repeat" in the words is kept', () => {
  const { lyrics } = tidyLyrics('History will repeat\nAnd so will we\nThe tide comes back\nTo you and me', false);
  assert.equal(lyrics.lines[0].text, 'History will repeat');
  assert.equal(lyrics.lines.length, 4);
});

test('keptWords: the AI may only reshape the words', () => {
  const original = 'tum ho to gaata hai dil\ntum nahi to geet kahan';
  assert.ok(keptWords(original, { title: 'x', lines: [{ section: 'chorus', part: 'both', text: 'tum ho to gaata hai dil' }, { section: 'chorus', part: 'both', text: 'tum nahi to geet kahan' }] }));
  // Rewritten.
  assert.ok(!keptWords(original, { title: 'x', lines: [{ section: 'chorus', part: 'both', text: 'when you are here my heart sings' }] }));
  // Half of it dropped.
  assert.ok(!keptWords(original, { title: 'x', lines: [{ section: 'chorus', part: 'both', text: 'tum ho to gaata hai dil' }] }));
});
