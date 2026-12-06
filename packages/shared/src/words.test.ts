import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partProgress, syllableCount, syllables, wordProgress, wordTimings } from './words.ts';
import { mockSongs } from './mock.ts';

const note = (midi: number, startMs: number, durMs: number) => ({ midi, startMs, durMs });
const line = (text: string, startMs: number, endMs: number, notes: ReturnType<typeof note>[] = []) => ({ text, startMs, endMs, notes });

test('syllables in Latin script', () => {
  assert.equal(syllableCount('rang'), 1);
  assert.equal(syllableCount('hazaaron'), 3);
  assert.equal(syllableCount('Pehla'), 2);
  // No vowel still takes time to sing.
  assert.equal(syllableCount('hmm'), 1);
  assert.equal(syllableCount('...'), 1);
});

test('syllables in Hindi and Punjabi script', () => {
  assert.equal(syllableCount('दिल'), 1);
  assert.equal(syllableCount('पहला'), 3);
  // A joined consonant has no vowel of its own, and a bare last consonant is silent.
  assert.equal(syllableCount('प्यार'), 1);
  assert.equal(syllableCount('ਦਿਲ'), 1);
});

test('no words or no time gives no timings', () => {
  assert.deepEqual(wordTimings(line('', 0, 1000)), []);
  assert.deepEqual(wordTimings(line('   ', 0, 1000)), []);
  assert.deepEqual(wordTimings(line('hello', 500, 500)), []);
});

test('one note per word: each word starts on its note', () => {
  const w = wordTimings(line('ek do teen', 1000, 2500, [note(60, 1000, 500), note(62, 1500, 500), note(64, 2000, 500)]));
  assert.deepEqual(w.map((x) => x.text), ['ek', 'do', 'teen']);
  assert.deepEqual(w.map((x) => x.startMs), [1000, 1500, 2000]);
  assert.deepEqual(w.map((x) => x.endMs), [1500, 2000, 2500]);
  assert.deepEqual(w.map((x) => x.midi), [60, 62, 64]);
});

test('the first word waits for the first note', () => {
  const w = wordTimings(line('rang ke', 1000, 4000, [note(60, 1800, 600), note(62, 2400, 600)]));
  assert.equal(w[0].startMs, 1800);
  assert.equal(w[1].endMs, 3000);
});

test('notes out of order or past the line are handled', () => {
  const w = wordTimings(line('ek do', 1000, 2000, [note(62, 1500, 900), note(60, 700, 800)]));
  assert.equal(w[0].startMs, 1000);
  assert.equal(w[0].midi, 60);
  assert.equal(w[1].startMs, 1500);
  assert.equal(w[1].endMs, 2000);
});

test('a line without notes shares its time and has no pitch', () => {
  const w = wordTimings(line('ek do teen', 0, 3200));
  assert.equal(w[0].startMs, 0);
  assert.equal(w[2].endMs, 3000);
  assert.ok(w.every((x) => x.midi === null));
  // The last word is held longest.
  assert.ok(w[2].endMs - w[2].startMs > w[0].endMs - w[0].startMs);
});

test('words stay in order, never overlap and keep a readable length', () => {
  // Many words on one short note is the hardest case.
  const crowded = line('a b c d e f g h', 0, 400, [note(60, 0, 300)]);
  const lines = [crowded, ...mockSongs.flatMap((s) => s.lines)];
  for (const l of lines) {
    const w = wordTimings(l);
    assert.equal(w.map((x) => x.text).join(' '), l.text.split(/\s+/).filter(Boolean).join(' '));
    for (const [i, x] of w.entries()) {
      assert.ok(x.endMs - x.startMs >= 80, `${l.text}: "${x.text}" is too short`);
      if (i) assert.equal(x.startMs, w[i - 1].endMs, `${l.text}: gap or overlap before "${x.text}"`);
    }
  }
});

test('progress through a line', () => {
  const w = wordTimings(line('ek do', 1000, 2000, [note(60, 1000, 500), note(62, 1500, 500)]));
  assert.deepEqual(wordProgress([], 0), { index: -1, frac: 0 });
  assert.deepEqual(wordProgress(w, 999), { index: -1, frac: 0 });
  assert.deepEqual(wordProgress(w, 1000), { index: 0, frac: 0 });
  assert.deepEqual(wordProgress(w, 1250), { index: 0, frac: 0.5 });
  assert.deepEqual(wordProgress(w, 1500), { index: 1, frac: 0 });
  assert.deepEqual(wordProgress(w, 9999), { index: 1, frac: 1 });
});

test('measured word times are used as they are', () => {
  const w = wordTimings({ ...line('ek do teen', 1000, 4000, [note(60, 1000, 900), note(64, 2100, 1500)]), words: [{ startMs: 1000, endMs: 1600 }, { startMs: 2100, endMs: 2600 }, { startMs: 2700, endMs: 3500 }] });
  // Each word ends where it was measured to, unless its note is held on past that: "ek" to the end of its
  // note, "do" until "teen" starts, "teen" to the end of the note under it.
  assert.deepEqual(w.map((x) => [x.startMs, x.endMs]), [[1000, 1900], [2100, 2700], [2700, 3600]]);
  // The pitch is still the note being sung as the word starts.
  assert.deepEqual(w.map((x) => x.midi), [60, 64, 64]);
});

test('a held note keeps the word lit past its measured end, until the next word or a break', () => {
  // "dil" measured to 1300, but its note is held to 2000 and sung on into another (a breath of 100 ms between).
  const held = wordTimings({ ...line('dil se', 1000, 4000, [note(60, 1000, 1000), note(62, 2100, 400), note(64, 3000, 800)]), words: [{ startMs: 1000, endMs: 1300 }, { startMs: 3000, endMs: 3500 }] });
  assert.deepEqual(held.map((x) => [x.startMs, x.endMs]), [[1000, 2500], [3000, 3800]]);
  // A note after a real break (here 600 ms) is not the word held on.
  const gap = wordTimings({ ...line('dil se', 1000, 4000, [note(60, 1000, 300), note(62, 1900, 400), note(64, 3000, 500)]), words: [{ startMs: 1000, endMs: 1300 }, { startMs: 3000, endMs: 3500 }] });
  assert.deepEqual(gap.map((x) => [x.startMs, x.endMs]), [[1000, 1300], [3000, 3500]]);
});

test('measured word times stay inside the line, in order', () => {
  const w = wordTimings({ ...line('ek do teen', 1000, 2000), words: [{ startMs: 500, endMs: 1200 }, { startMs: 900, endMs: 5000 }, { startMs: 4000, endMs: 4500 }] });
  assert.equal(w[0].startMs, 1000);
  assert.ok(w[1].startMs >= w[0].startMs + 80 && w[2].startMs >= w[1].startMs + 80);
  assert.ok(w.every((x) => x.endMs > x.startMs && x.endMs <= 2000));
});

test('measured word times that do not fit the words are not used', () => {
  // The line was edited after it was timed: the estimate from the notes is used.
  const plain = wordTimings(line('ek do teen', 1000, 2500, [note(60, 1000, 500), note(62, 1500, 500), note(64, 2000, 500)]));
  const stale = wordTimings({ ...line('ek do teen', 1000, 2500, [note(60, 1000, 500), note(62, 1500, 500), note(64, 2000, 500)]), words: [{ startMs: 1000, endMs: 1100 }] });
  assert.deepEqual(stale, plain);
});

const syl = (w: string) => syllables(w).join('·');
const nfc = (s: string) => s.normalize('NFC');

test('a word splits into sung syllables that make up the word', () => {
  const cases: [string, string][] = [
    ['हज़ारों', 'ह·ज़ा·रों'],
    ['धड़कन', 'धड़·कन'],
    ['समझा', 'सम·झा'],
    ['शरमाई', 'शर·मा·ई'],
    ['मंज़िल', 'मं·ज़िल'],
    ['प्यार', 'प्यार'],
    ['जहाँ', 'ज·हाँ'],
    ['तुझे,', 'तु·झे,'],
    ['ਪਿਆਰ', 'ਪਿ·ਆਰ'],
    ['hazaaron', 'ha·zaa·ron'],
    ['khushboo', 'khush·boo'],
    ['"hello,"', '"hel·lo,"'],
    ['rang', 'rang'],
    ['hmm', 'hmm'],
    // The "a" before a conjunct is sung (mo-hab-bat); one at the end after a conjunct into r, y or v too.
    ['मोहब्बत', 'मो·ह·ब्बत'],
    ['हमदर्द', 'हम·दर्द'],
    ['ज़ुल्फ़', 'ज़ुल्फ़'],
    ['इश्क़', 'इश्क़'],
    ['फ़िक्र', 'फ़ि·क्र'],
    ['सत्य', 'स·त्य'],
    ['बिछड़ना', 'बि·छड़·ना'],
    ['ਸੱਜਣ', 'ਸੱ·ਜਣ'],
    // A hyphen joins two words, each split on its own.
    ['शाम-सवेरे', 'शाम-·स·वे·रे'],
    ['khwaabon-khwaabon', 'khwaa·bon-·khwaa·bon'],
    ['aate-aate,', 'aa·te-·aa·te,'],
    // "ng" between vowels is two letters; vowels written together can be sung apart.
    ['rangeen', 'ran·geen'],
    ['angadaai,', 'an·ga·daa·i,'],
    ['tanhaai', 'tan·haa·i'],
    ['Koi', 'Ko·i'],
    ['hua', 'hu·a'],
    ['aaina', 'aa·i·na'],
    ['bitaaun', 'bi·taa·un'],
    ['Kaisi', 'Kai·si'],
    ['mein', 'mein'],
    ['qareeb', 'qa·reeb'],
  ];
  for (const [word, want] of cases) {
    assert.equal(syl(word), nfc(want), word);
    assert.equal(syllables(word).join(''), nfc(word), `${word} parts make up the word`);
  }
});

test('a held note keeps its syllable until the next one is sung', () => {
  const notes = [
    [60, 1210, 9360], [61, 300, 10660], [59, 200, 11100], [58, 150, 11480], [54, 230, 11860], [57, 320, 12460],
    [56, 240, 12780], [56, 1070, 13180], [55, 530, 14410], [54, 220, 15050], [53, 380, 15410], [50, 300, 15790], [55, 250, 16180],
  ].map(([m, d, s]) => note(m, s, d));
  const words = [[9360, 11460], [11480, 11860], [11860, 12760], [12780, 15410], [15410, 15790], [15790, 16300]].map(
    ([startMs, endMs]) => ({ startMs, endMs }),
  );
  const got = wordTimings({ ...line('हज़ारों रंग के नज़ारे बन गए', 9360, 17500, notes), words });
  const parts = (i: number) => got[i].parts.map((p) => `${p.text}@${p.startMs}-${p.endMs}`).join(' ');
  // ह is held for its whole 1.3 s note.
  assert.equal(parts(0), nfc('ह@9360-10660 ज़ा@10660-11100 रों@11100-11460'));
  assert.equal(parts(1), nfc('रंग@11480-11860'));
  assert.equal(parts(3), nfc('न@12780-13180 ज़ा@13180-14410 रे@14410-15410'));
  for (const w of got) {
    assert.equal(w.parts[0].startMs, w.startMs);
    assert.equal(w.parts.at(-1)!.endMs, w.endMs);
    w.parts.slice(1).forEach((p, i) => assert.equal(p.startMs, w.parts[i].endMs));
  }

  // Halfway through the held ह the fill is still on it, not on the next syllable.
  assert.deepEqual(partProgress(got[0], 10010), { index: 0, frac: 0.5 });
  assert.deepEqual(partProgress(got[0], 9000), { index: -1, frac: 0 });
  assert.deepEqual(partProgress(got[0], 10800), { index: 1, frac: (10800 - 10660) / 440 });
  assert.deepEqual(partProgress(got[0], 20000), { index: 2, frac: 1 });
});

test('a word too short to split keeps one part', () => {
  const [w] = wordTimings({ ...line('हज़ारों', 1000, 1100), words: [{ startMs: 1000, endMs: 1100 }] });
  assert.equal(w.parts.length, 1);
  assert.equal(w.parts[0].text, 'हज़ारों');
  // One part is the word as the parts are written (NFC), whatever form the lyric was typed in.
  const zulf = 'ज़ुल्फ़';
  const [z] = wordTimings({ ...line(zulf, 1000, 1500), words: [{ startMs: 1000, endMs: 1500 }] });
  assert.equal(z.parts.map((p) => p.text).join(''), nfc(zulf));
});

test('a word heard before its first note sings its first syllable on that note', () => {
  // गए was heard from 1000 but the voice starts at 1200: that note is ग, so ए comes after it, not on it.
  const [w] = wordTimings({ ...line('गए', 1000, 1600, [note(60, 1200, 200)]), words: [{ startMs: 1000, endMs: 1400 }] });
  assert.equal(w.parts.map((p) => p.text).join('·'), nfc('ग·ए'));
  assert.equal(w.parts[0].startMs, w.startMs);
  assert.ok(w.parts[1].startMs > 1200, `ए starts at ${w.parts[1].startMs}`);
  // With a second note, the second syllable starts on it.
  const [v] = wordTimings({ ...line('गए', 1000, 1600, [note(60, 1200, 150), note(62, 1400, 200)]), words: [{ startMs: 1000, endMs: 1600 }] });
  assert.deepEqual(v.parts.map((p) => p.startMs), [1000, 1400]);
});
