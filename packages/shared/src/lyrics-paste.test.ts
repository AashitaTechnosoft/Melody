import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeLyrics, sameWords, tooLongText, lyricsPlainText, parseHeader, PASTE_LIMITS, tidyLyrics, splitInstructions, INSTRUCTIONS_MAX } from './lyrics-paste.ts';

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

test('looksLikeLyrics: one paragraph with section headers inside reads as lyrics, as tidyLyrics reads it', () => {
  assert.ok(looksLikeLyrics('मेरा रेयान, मेरी दुआ ❤️ [SPOKEN INTRO – Mother’s Message] मेरे प्यारे रेयान… यह गीत आपके लिए। [मुखड़ा] मेरे रेयान, मेरे अरमान, आपसे रोशन मेरा जहान। [अंतरा 1] ये अल्हड़ उम्र, ये मस्ती के दिन'));
  // One header in a request is still a request.
  assert.ok(!looksLikeLyrics('Write a song for my sister with a big [Chorus] about our childhood in Jaipur and the mango tree'));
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

test('sameWords: the tidied lyrics must sing every word as written, in order', () => {
  const line = (text: string) => ({ section: 'chorus' as const, part: 'both' as const, text });
  const theirs = { title: 'x', lines: [line('Tum ho to gaata hai dil,'), line('tum nahi to geet kahan ❤️')] };
  // Lines broken elsewhere, case and punctuation: the same words.
  assert.ok(sameWords(theirs, { title: 'y', lines: [line('tum ho to'), line('gaata hai dil tum nahi'), line('to geet kahan!')] }));
  // Rewritten, one word changed, one left out, one added, two swapped, a line sung twice: not.
  assert.ok(!sameWords(theirs, { title: 'x', lines: [line('when you are here my heart sings')] }));
  assert.ok(!sameWords(theirs, { title: 'x', lines: [line('tum ho to gaata hai mann'), line('tum nahi to geet kahan')] }));
  assert.ok(!sameWords(theirs, { title: 'x', lines: [line('tum ho to gaata dil'), line('tum nahi to geet kahan')] }));
  assert.ok(!sameWords(theirs, { title: 'x', lines: [line('tum ho to gaata hai dil'), line('tum nahi to geet kahan yaar')] }));
  assert.ok(!sameWords(theirs, { title: 'x', lines: [line('tum ho to hai gaata dil'), line('tum nahi to geet kahan')] }));
  assert.ok(!sameWords(theirs, { title: 'x', lines: [...theirs.lines, line('tum nahi to geet kahan')] }));
  assert.ok(!sameWords({ title: 'x', lines: [] }, { title: 'x', lines: [] }));
});

test('tidyLyrics: lyrics pasted in one paragraph, headers inside the lines', () => {
  const text =
    'TITLE: मेरा रेयान [SPOKEN INTRO – Mother’s Message] मेरे प्यारे रेयान… यह गीत आपके लिए। [मुखड़ा] मेरे रेयान, मेरे अरमान, आपसे रोशन मेरा जहान। [अंतरा 1] ये अल्हड़ उम्र, ये मस्ती के दिन, [Am] सपनों से सजे पल। [OUTRO – Soft Voice] I love you, my child.';
  const { lyrics, report } = tidyLyrics(text, false);
  assert.equal(lyrics.title, 'मेरा रेयान');
  assert.ok(report.labelled);
  const by = (s: string) => lyrics.lines.filter((l) => l.section === s).map((l) => l.text).join(' ');
  assert.equal(by('intro'), 'मेरे प्यारे रेयान… यह गीत आपके लिए।');
  assert.ok(lyrics.lines.filter((l) => l.section === 'intro').every((l) => l.spoken));
  assert.equal(by('chorus'), 'मेरे रेयान, मेरे अरमान, आपसे रोशन मेरा जहान।');
  // A chord in brackets is not a header: it goes, the line goes on.
  assert.equal(by('verse'), 'ये अल्हड़ उम्र, ये मस्ती के दिन, सपनों से सजे पल।');
  assert.equal(by('outro'), 'I love you, my child.');
});

test('tooLongText: says how many lines to take out', () => {
  assert.match(tooLongText(1), /Take out 1 line:/);
  assert.match(tooLongText(3), /Take out 3 lines:/);
});

test('a spoken intro and outro: "[SPOKEN INTRO – …]" lines are said, not sung; the song keeps its words', () => {
  assert.deepEqual(parseHeader("[SPOKEN INTRO – Mother's Personal Message to Her Son]"), { section: 'intro', part: undefined, repeat: 1, spoken: true });
  assert.deepEqual(parseHeader('Spoken outro:'), { section: 'outro', part: undefined, repeat: 1, spoken: true });
  assert.equal(parseHeader('[OUTRO – Soft, Emotional Mother’s Voice]')?.spoken, undefined);
  const text = [
    '[SPOKEN INTRO – Mother’s Personal Message to Her Son]',
    'मेरे प्यारे रेयान… आज मैं यह गीत सिर्फ़ आपके लिए लिख रही हूँ।',
    '',
    '[मुखड़ा]',
    'मेरे रेयान, मेरे अरमान, आपसे रोशन मेरा जहान।',
    'आपकी शरारत, आपकी हँसी, महकाए जीवन की हर एक घड़ी।',
    '',
    '[Spoken Outro]',
    'मैं हमेशा आपके साथ हूँ… I love you, my child.',
  ].join('\n');
  const { lyrics } = tidyLyrics(text, false);
  assert.deepEqual(
    lyrics.lines.map((l) => [l.section, !!l.spoken]),
    [['intro', true], ['chorus', false], ['chorus', false], ['outro', true]],
  );
  assert.equal(lyrics.lines[0].text, 'मेरे प्यारे रेयान… आज मैं यह गीत सिर्फ़ आपके लिए लिख रही हूँ।');
});

const RAYAN_TAIL = `[OUTRO – Soft, Emotional Mother’s Voice] मेरे रेयान, मेरी हर दुआ, आपके संग चले बनकर रोशनी सदा। I love you, my child. [COMPOSITION & VOICE INSTRUCTIONS] Create an original, heart-touching Hindi Bollywood birthday ballad. VOICE: * Warm, expressive Indian female playback voice. MUSIC: * Tempo: approximately 96 BPM, 4/4. Preserve all lyrics.`;

test('splitInstructions: a bracketed block inside a run-on paste goes to the end', () => {
  const { lyrics, instructions } = splitInstructions(RAYAN_TAIL);
  assert.ok(lyrics.endsWith('I love you, my child.'), lyrics);
  assert.ok(!lyrics.includes('INSTRUCTIONS'));
  assert.ok(instructions.startsWith('Create an original'), instructions);
  assert.ok(instructions.endsWith('Preserve all lyrics.'));
});

test('splitInstructions: a block ends at the next lyric header', () => {
  const text = `[Verse]\nline one of the song\nline two of the song\n\n[Notes]\nsoft piano, slow\nChorus:\nbig drums here\n\n[Chorus]\nla la la la\nla la la la`;
  const { lyrics, instructions } = splitInstructions(text);
  // "Chorus:" with a colon inside the notes stays theirs; "[Chorus]" starts the lyrics again.
  assert.equal(instructions, 'soft piano, slow\nChorus:\nbig drums here');
  assert.equal(lyrics, '[Verse]\nline one of the song\nline two of the song\n\n[Chorus]\nla la la la\nla la la la');
});

test('splitInstructions: "Instructions: …" on one line runs to the blank line; capitals alone on a line count', () => {
  const a = splitInstructions('Instructions: slow, female voice, 80 bpm\n\nTujhe dekha to ye jaana sanam\nPyaar hota hai deewana sanam');
  assert.equal(a.instructions, 'slow, female voice, 80 bpm');
  assert.equal(a.lyrics, 'Tujhe dekha to ye jaana sanam\nPyaar hota hai deewana sanam');
  const b = splitInstructions('मुखड़ा\nतेरी यादों में खोया रहता हूँ\n\nSONG NOTES\nsoft tabla\nflute in the end');
  assert.equal(b.instructions, 'soft tabla\nflute in the end');
  assert.equal(b.lyrics, 'मुखड़ा\nतेरी यादों में खोया रहता हूँ');
});

test('splitInstructions: lyrics without instructions are given back as they are', () => {
  for (const t of [HINDI, ENGLISH_CHORDS, 'Notes of love fill the air\nwhen you are here\n\n[Chorus]\nnotes notes notes']) {
    const s = splitInstructions(t);
    assert.equal(s.instructions, '', t);
    assert.equal(s.lyrics, t);
  }
  // A section header with "notes" in it is a section, not instructions.
  assert.equal(splitInstructions('[Chorus notes]\nla la la').instructions, '');
});

test('splitInstructions: instructions are kept within INSTRUCTIONS_MAX', () => {
  const { instructions } = splitInstructions(`[Verse]\nla la la\n[Instructions]\n${'soft piano and flute, '.repeat(200)}`);
  assert.ok(instructions.length <= INSTRUCTIONS_MAX && instructions.length > INSTRUCTIONS_MAX - 40);
  assert.ok(instructions.endsWith('flute,') || instructions.endsWith('piano') || instructions.endsWith('and') || instructions.endsWith('soft'), instructions.slice(-20));
});

test('tidyLyrics: instructions are never sung and come back in `instructions`', () => {
  const r = tidyLyrics(`${HINDI}\n\n[COMPOSITION & VOICE INSTRUCTIONS]\nVOICE:\n* Warm female voice.\nMUSIC:\n* Begin with soft piano.`, false);
  assert.equal(r.instructions, 'VOICE:\n* Warm female voice.\nMUSIC:\n* Begin with soft piano.');
  assert.ok(!r.lyrics.lines.some((l) => /voice|piano/i.test(l.text)));
  assert.equal(tidyLyrics(HINDI, false).instructions, '');
});

test('tidyLyrics: one short line above the first section header is the title', () => {
  const r = tidyLyrics('मेरा रेयान, मेरी दुआ ❤️ [मुखड़ा] मेरे रेयान, मेरे अरमान, आपसे रोशन मेरा जहान। [अंतरा 1] ये अल्हड़ उम्र, ये मस्ती के दिन', false);
  assert.equal(r.lyrics.title, 'मेरा रेयान, मेरी दुआ ❤️');
  assert.deepEqual(r.lyrics.lines.map((l) => l.section), ['chorus', 'verse']);
  // Not when it says "Title:" already, and not two lines or no headers.
  assert.equal(tidyLyrics('Title: Saath\nPehli line\n\n[Chorus]\nla la la', false).lyrics.lines[0].text, 'Pehli line');
  assert.equal(tidyLyrics('one line here\nand another\n\n[Chorus]\nla la la', false).lyrics.lines.length, 3);
  // titleGiven: the person named the song; a title made from the chorus is not theirs.
  assert.ok(r.titleGiven);
  assert.ok(tidyLyrics('Title: Saath\nPehli line\n\n[Chorus]\nla la la', false).titleGiven);
  assert.ok(!tidyLyrics('one line here\nand another\n\n[Chorus]\nla la la', false).titleGiven);
  // A title line is the title, not a credit removed.
  assert.equal(tidyLyrics('Title: Saath\nPehli line\n\n[Chorus]\nla la la', false).report.credits, 0);
});
