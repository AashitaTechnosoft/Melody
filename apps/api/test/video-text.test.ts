/** The text drawn for photo videos (src/photos/text.ts): the title card, the sparkle and the lyric track. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DEDICATION_H, DEDICATION_Y, LYRIC_H, LYRIC_W, LYRIC_Y, LEAD_MS, HOLD_MS, creditCard, dedicationCard, dedicationLine, lyricTrack, lyricY, scriptOf, sparkle, titleCard, type LyricStyle } from '../src/photos/text.ts';
import { wordKey, type LyricLine } from '../src/shared.ts';

const withDir = async (run: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), 'video-text-'));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A PNG's size and RGBA pixels. */
async function pixels(path: string) {
  const img = await loadImage(readFileSync(path));
  const c = createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return { w: img.width, h: img.height, data: g.getImageData(0, 0, img.width, img.height).data };
}

type Px = { w: number; h: number; data: Uint8ClampedArray };
const isGold = (d: Uint8ClampedArray, k: number) => d[k + 3] > 200 && d[k] > 200 && d[k + 1] > 150 && d[k] - d[k + 2] > 60;
const isWhite = (d: Uint8ClampedArray, k: number) => d[k + 3] > 200 && d[k] > 235 && d[k + 1] > 235 && d[k + 2] > 235;
/** How many pixels in rows [y0, y1) pass `is`. */
function count(p: Px, is: (d: Uint8ClampedArray, k: number) => boolean, y0 = 0, y1 = p.h): number {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < p.w; x++) if (is(p.data, (y * p.w + x) * 4)) n++;
  return n;
}
const alphaAt = (p: Px, x: number, y: number) => p.data[(y * p.w + x) * 4 + 3];

let ids = 0;
const line = (text: string, startMs: number, endMs: number): LyricLine => ({ id: `l${ids++}`, section: 'verse', text, part: 'both', startMs, endMs, notes: [] });

/** The lyric track's ffconcat list as [file, seconds] in order (without the closing repeat of the last file). */
function readTrack(listPath: string): { file: string; s: number }[] {
  const text = readFileSync(listPath, 'utf8');
  return [...text.matchAll(/file '([^']+)'\nduration ([\d.]+)\n/g)].map((m) => ({ file: m[1], s: Number(m[2]) }));
}

test('each text is drawn in the font of its own script', () => {
  assert.equal(scriptOf('hold me close'), 'latin');
  assert.equal(scriptOf('दिल को समझने के लिए'), 'devanagari');
  assert.equal(scriptOf('ਤੇਰੇ ਨਾਲ ਪਿਆਰ'), 'gurmukhi');
  assert.equal(scriptOf('دل کو سمجھنے'), 'arabic');
  assert.equal(scriptOf('আমার সোনার বাংলা'), 'bengali');
  assert.equal(scriptOf('வணக்கம்'), 'tamil');
  assert.equal(scriptOf('నమస్కారం'), 'telugu');
  // Most letters win; none at all is Latin.
  assert.equal(scriptOf('दिल दिमाग love'), 'devanagari');
  assert.equal(scriptOf('123 — !!'), 'latin');
});

test('the title card: gold, a little above the middle, on a transparent frame', async () => {
  await withDir(async (dir) => {
    const p = await pixels(await titleCard('दिल की बातें', dir));
    assert.deepEqual([p.w, p.h], [1080, 1920]);
    assert.equal(alphaAt(p, 0, 0), 0);
    assert.equal(alphaAt(p, 1079, 1919), 0);
    const gold = count(p, isGold, 650, 950);
    assert.ok(gold > 2000, `${gold} gold pixels around the middle`);
    // Nothing gold in the lower half, where the lyrics go.
    assert.equal(count(p, isGold, 1100, 1920), 0);
  });
});

test('a long title wraps to two lines rather than shrinking out of sight', async () => {
  await withDir(async (dir) => {
    const p = await pixels(await titleCard('The stars are falling all around us tonight and we never let go', dir));
    const rows = Array.from({ length: p.h }, (_, y) => count(p, isGold, y, y + 1) > 0);
    // Runs of rows with gold in them: two lines of text (the thin rule under them may add a third).
    const runs = rows.filter((on, y) => on && !rows[y - 1]).length;
    assert.ok(runs >= 2, `${runs} runs of gold rows`);
    // No gold within the side margins: it fits the width.
    let edge = 0;
    for (let y = 0; y < p.h; y++) for (const x of [0, 40, p.w - 41, p.w - 1]) if (isGold(p.data, (y * p.w + x) * 4)) edge++;
    assert.equal(edge, 0);
  });
});

test('an empty title is a blank card', async () => {
  await withDir(async (dir) => {
    const p = await pixels(await titleCard('   ', dir));
    assert.equal(count(p, (d, k) => d[k + 3] > 0), 0);
  });
});

test('the sparkle: a small glow, bright in the middle, clear at the edges', async () => {
  await withDir(async (dir) => {
    const p = await pixels(await sparkle(dir));
    assert.deepEqual([p.w, p.h], [40, 40]);
    assert.ok(alphaAt(p, 20, 20) > 230);
    for (const [x, y] of [
      [0, 0],
      [39, 0],
      [0, 39],
      [39, 39],
    ]) assert.equal(alphaAt(p, x, y), 0);
  });
});

test('no lyric track without words', async () => {
  await withDir(async (dir) => {
    assert.equal(await lyricTrack([], 10_000, dir), undefined);
    assert.equal(await lyricTrack([line('   ', 1000, 2000), line('la la', 3000, 3000), line('after the end', 12_000, 14_000)], 10_000, dir), undefined);
  });
});

test('the lyric track covers the video exactly, each line shown from just before it is sung', async () => {
  await withDir(async (dir) => {
    const lines = [line('hold me close tonight', 2000, 5000), line('दिल को समझने के लिए', 9000, 12_000)];
    const o = await lyricTrack(lines, 15_000, dir);
    assert.ok(o);
    assert.equal(o.x, 0);
    assert.ok(o.y + LYRIC_H <= 1920);
    const list = o.inputArgs[o.inputArgs.indexOf('-i') + 1];
    const track = readTrack(list);
    const total = track.reduce((s, t) => s + t.s, 0);
    assert.ok(Math.abs(total - 15) < 0.0015, `${total} s`);
    // The concat demuxer needs the last file listed once more to play it for its time.
    assert.ok(readFileSync(list, 'utf8').trimEnd().endsWith(`file '${track.at(-1)!.file}'`));

    // When each still starts, in ms.
    const starts = track.map((_, i) => Math.round(track.slice(0, i).reduce((s, t) => s + t.s, 0) * 1000));
    const blank = (i: number) => track[i].file.endsWith('lyric-blank.png');
    assert.ok(blank(0));
    const shown = starts.filter((_, i) => !blank(i) && (i === 0 || blank(i - 1)));
    assert.deepEqual(shown, [2000 - LEAD_MS, 9000 - LEAD_MS]);
    // A line goes HOLD_MS after it ends; after the last one, blank to the end.
    const firstEnd = starts.find((s, i) => blank(i) && s > 2000);
    assert.equal(firstEnd, 5000 + HOLD_MS);
    assert.ok(blank(track.length - 1));
  });
});

test('words turn gold as they are sung, one more in each still', async () => {
  await withDir(async (dir) => {
    const o = await lyricTrack([line('hold me close tonight', 1000, 5000)], 6000, dir);
    const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
    // 0, 1, 2, 3 and 4 words gold.
    assert.equal(stills.length, 5);
    const golds: number[] = [];
    const whites: number[] = [];
    for (const s of stills) {
      const p = await pixels(s.file);
      assert.deepEqual([p.w, p.h], [LYRIC_W, LYRIC_H]);
      golds.push(count(p, isGold));
      whites.push(count(p, isWhite));
    }
    assert.equal(golds[0], 0);
    assert.equal(whites.at(-1), 0);
    for (let i = 1; i < stills.length; i++) {
      assert.ok(golds[i] > golds[i - 1], `still ${i}: ${golds.join(', ')} gold`);
      assert.ok(whites[i] < whites[i - 1], `still ${i}: ${whites.join(', ')} white`);
    }
  });
});

test('lines close together: each gives way to the next, never two at once', async () => {
  await withDir(async (dir) => {
    // The second line shows LEAD_MS before 3000, which is before the first one's hold ends.
    const o = await lyricTrack([line('one two', 1000, 2800), line('three four', 3000, 4500)], 6000, dir);
    const track = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]);
    const starts = track.map((_, i) => Math.round(track.slice(0, i).reduce((s, t) => s + t.s, 0) * 1000));
    const firstWords = track.findIndex((t) => !t.file.endsWith('lyric-blank.png'));
    assert.equal(starts[firstWords], 1000 - LEAD_MS);
    // Straight from the first line's stills to the second's: no blank between.
    const blanks = track.map((t) => t.file.endsWith('lyric-blank.png'));
    assert.deepEqual(
      blanks.map((b, i) => (b ? 'blank' : starts[i] < 3000 - LEAD_MS ? 'first' : 'second')).filter((x, i, a) => x !== a[i - 1]),
      ['blank', 'first', 'second', 'blank'],
    );
  });
});

test('right-to-left and Indic lines are drawn', async () => {
  await withDir(async (dir) => {
    for (const text of ['دل کو سمجھنے کے لیے، دلدار چاہیے', 'ਤੇਰੇ ਨਾਲ ਪਿਆਰ ਹੋ ਗਿਆ', 'दिल को समझने के लिए, दिलदार चाहिए']) {
      const o = await lyricTrack([line(text, 500, 3000)], 4000, dir);
      const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
      const p = await pixels(stills[0].file);
      assert.ok(count(p, isWhite) > 500, `${text}: no words drawn`);
    }
  });
});

test('a long line wraps and stays inside the frame', async () => {
  await withDir(async (dir) => {
    const o = await lyricTrack([line('Hold me close tonight, the stars are falling all around us and we never let go', 500, 4000)], 5000, dir);
    const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
    const p = await pixels(stills[0].file);
    let edge = 0;
    for (let y = 0; y < p.h; y++) for (const x of [0, 30, p.w - 31, p.w - 1]) if (isWhite(p.data, (y * p.w + x) * 4)) edge++;
    assert.equal(edge, 0);
    const rows = Array.from({ length: p.h }, (_, y) => count(p, isWhite, y, y + 1) > 0);
    assert.equal(rows.filter((on, y) => on && !rows[y - 1]).length, 2);
  });
});

const isSky = (d: Uint8ClampedArray, k: number) => d[k + 3] > 200 && d[k + 2] > 200 && d[k + 2] - d[k] > 40;

test('sung words take the chosen colour instead of gold', async () => {
  await withDir(async (dir) => {
    const o = await lyricTrack([line('hold me close tonight', 1000, 5000)], 6000, dir, { font: 'sans', color: 'sky' });
    const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
    const last = await pixels(stills.at(-1)!.file);
    assert.ok(count(last, isSky) > 500, `${count(last, isSky)} sky pixels`);
    assert.equal(count(last, isGold), 0);
  });
});

test('white lyrics: the words still to come are dimmed, so the singing shows', async () => {
  await withDir(async (dir) => {
    const o = await lyricTrack([line('hold me close tonight', 1000, 5000)], 6000, dir, { font: 'sans', color: 'white' });
    const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
    const first = await pixels(stills[0].file);
    const last = await pixels(stills.at(-1)!.file);
    assert.ok(count(last, isWhite) > count(first, isWhite) * 2, `${count(first, isWhite)} → ${count(last, isWhite)} white`);
  });
});

test('the serif face draws the lyrics differently from the sans', async () => {
  await withDir(async (dir) => {
    const shapes: number[] = [];
    for (const font of ['sans', 'serif'] as const) {
      const sub = join(dir, font);
      mkdirSync(sub);
      const o = await lyricTrack([line('Evening drives by the sea', 1000, 5000)], 6000, sub, { font, color: 'gold' });
      const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
      shapes.push(count(await pixels(stills[0].file), isWhite));
    }
    assert.notEqual(shapes[0], shapes[1]);
  });
});

/** The stills of one line drawn with `style`, in order (blanks left out). */
async function stillsOf(l: LyricLine, style: Partial<LyricStyle>, dir: string, total = 6000) {
  const o = await lyricTrack([l], total, dir, { font: 'sans', color: 'gold', ...style });
  return readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
}
const isRose = (d: Uint8ClampedArray, k: number) => d[k + 3] > 200 && d[k] > 220 && d[k + 1] < 200 && d[k + 2] > 130 && d[k] - d[k + 1] > 50;
/** The band: dark, see-through. */
const isBand = (d: Uint8ClampedArray, k: number) => d[k + 3] > 80 && d[k + 3] < 130 && d[k] < 30 && d[k + 1] < 30 && d[k + 2] < 30;
/** Rows [first, last] that have a pixel passing `is`. */
function rowsOf(p: Px, is: (d: Uint8ClampedArray, k: number) => boolean): [number, number] {
  let first = -1;
  let last = -1;
  for (let y = 0; y < p.h; y++) if (count(p, is, y, y + 1)) [first, last] = [first < 0 ? y : first, y];
  return [first, last];
}

test('the lyrics go at the bottom, in the middle, or at the top below a dedication', async () => {
  assert.equal(lyricY('bottom'), LYRIC_Y);
  assert.equal(lyricY('middle'), (1920 - LYRIC_H) / 2);
  assert.ok(lyricY('top') < lyricY('middle'));
  assert.ok(lyricY('top', true) >= DEDICATION_Y + DEDICATION_H - 40);
  await withDir(async (dir) => {
    const o = await lyricTrack([line('hold me close', 1000, 3000)], 4000, dir, { font: 'sans', color: 'gold', place: 'middle' });
    assert.equal(o!.y, lyricY('middle'));
  });
});

test('appear: words show only as they are sung', async () => {
  await withDir(async (dir) => {
    const stills = await stillsOf(line('hold me close tonight', 1000, 5000), { effect: 'reveal' }, dir);
    assert.equal(stills.length, 5);
    const ps = await Promise.all(stills.map((s) => pixels(s.file)));
    assert.equal(count(ps[0], isWhite) + count(ps[0], isGold), 0, 'nothing before the first word');
    for (const p of ps) assert.equal(count(p, isWhite), 0, 'no word waits in white');
    for (let i = 1; i < ps.length; i++) assert.ok(count(ps[i], isGold) > count(ps[i - 1], isGold));
  });
});

test('whole line: one still, every word in the sung colour', async () => {
  await withDir(async (dir) => {
    const stills = await stillsOf(line('hold me close tonight', 1000, 5000), { effect: 'line' }, dir);
    assert.equal(stills.length, 1);
    const p = await pixels(stills[0].file);
    assert.equal(count(p, isWhite), 0);
    assert.ok(count(p, isGold) > 1000);
  });
});

test('pop: the word being sung is larger, and settles when the line ends', async () => {
  await withDir(async (dir) => {
    const stills = await stillsOf(line('hold me close tonight', 1000, 5000), { effect: 'pop' }, dir);
    // None sung, then each word popped as it is sung, then all sung and none popped after the line.
    assert.equal(stills.length, 6);
    const [popped, settled] = await Promise.all([pixels(stills[4].file), pixels(stills[5].file)]);
    assert.ok(count(popped, isGold) > count(settled, isGold) * 1.05, `${count(popped, isGold)} vs ${count(settled, isGold)}`);
    const [a, b] = [rowsOf(popped, isGold), rowsOf(settled, isGold)];
    assert.ok(a[1] - a[0] > b[1] - b[0], 'the popped word is taller');
  });
});

test('size: large lyrics are bigger than small ones', async () => {
  await withDir(async (dir) => {
    const ink: number[] = [];
    for (const size of ['small', 'large'] as const) {
      const sub = join(dir, size);
      mkdirSync(sub);
      const stills = await stillsOf(line('hold me', 1000, 3000), { size }, sub);
      ink.push(count(await pixels(stills[0].file), isWhite));
    }
    assert.ok(ink[1] > ink[0] * 1.8, ink.join(' vs '));
  });
});

test('shadow only: no dark band behind the words', async () => {
  await withDir(async (dir) => {
    const band: number[] = [];
    for (const back of ['band', 'shadow'] as const) {
      const sub = join(dir, back);
      mkdirSync(sub);
      const stills = await stillsOf(line('hold me close tonight', 1000, 5000), { back }, sub);
      const p = await pixels(stills[0].file);
      band.push(count(p, isBand));
      assert.ok(count(p, isWhite) > 500, `${back}: the words are drawn`);
    }
    assert.ok(band[0] > 20_000 && band[1] < band[0] / 10, band.join(' vs '));
  });
});

test('a part that stands out: larger, sung in its own colour', async () => {
  await withDir(async (dir) => {
    const plain = line('hold me close', 1000, 3000);
    const out = line('hold me close', 5000, 7000);
    const o = await lyricTrack([plain, out], 9000, dir, { font: 'sans', color: 'gold', standOut: [out.id], standOutColor: 'rose' });
    const stills = readTrack(o!.inputArgs[o!.inputArgs.indexOf('-i') + 1]).filter((t) => !t.file.endsWith('lyric-blank.png'));
    // Three words each: stills 0..3 are the plain line, 4..7 the one that stands out.
    assert.equal(stills.length, 8);
    const [first, firstAll, second, secondAll] = await Promise.all([0, 3, 4, 7].map((i) => pixels(stills[i].file)));
    // Gold has little blue; rose has much.
    const isDeepGold = (d: Uint8ClampedArray, k: number) => isGold(d, k) && d[k + 2] < 150;
    assert.ok(count(firstAll, isDeepGold) > 500 && count(firstAll, isRose) === 0, `${count(firstAll, isDeepGold)} gold, ${count(firstAll, isRose)} rose`);
    assert.ok(count(secondAll, isRose) > 500 && count(secondAll, isDeepGold) === 0, `${count(secondAll, isRose)} rose, ${count(secondAll, isDeepGold)} gold`);
    assert.ok(count(second, isWhite) > count(first, isWhite) * 1.25, 'larger');
  });
});

test('a coloured word shows in its colour before and as it is sung', async () => {
  await withDir(async (dir) => {
    const l = line('hold me close tonight', 1000, 5000);
    const stills = await stillsOf(l, { wordColors: { [wordKey(l.id, 2)]: 'sky' }, color: 'gold' }, dir);
    const [before, after] = await Promise.all([pixels(stills[0].file), pixels(stills.at(-1)!.file)]);
    assert.ok(count(before, isSky) > 300, 'sky before it is sung');
    assert.equal(count(before, isGold), 0);
    assert.ok(count(after, isSky) > 300, 'still sky once sung');
    // Other words are not touched.
    const sub = join(dir, 'other');
    mkdirSync(sub);
    const other = await stillsOf({ ...l, id: 'other' }, { wordColors: { [wordKey(l.id, 2)]: 'sky' } }, sub);
    assert.equal(count(await pixels(other[0].file), isSky), 0);
  });
});

test('the dedication line: For and From, either alone, or nothing', () => {
  assert.equal(dedicationLine({ to: 'Maa', from: 'Kirtika' }), 'For Maa · from Kirtika');
  assert.equal(dedicationLine({ to: ' Maa ' }), 'For Maa');
  assert.equal(dedicationLine({ from: 'Kirtika' }), 'From Kirtika');
  assert.equal(dedicationLine({ to: ' ', from: '' }), '');
});

test('the dedication card: words across the top strip, on a clear frame; none when empty', async () => {
  await withDir(async (dir) => {
    assert.equal(await dedicationCard({ to: '', message: '  ' }, dir), undefined);
    const path = await dedicationCard({ to: 'माँ', from: 'Kirtika', message: 'Happy birthday, with all my love' }, dir);
    const p = await pixels(path!);
    assert.deepEqual([p.w, p.h], [LYRIC_W, DEDICATION_H]);
    assert.ok(count(p, (d, k) => d[k + 3] > 200 && d[k] > 200) > 1000, 'the words are drawn');
    // Clear at the corners, so the photo shows around the words.
    assert.equal(alphaAt(p, 2, 2), 0);
    assert.equal(alphaAt(p, p.w - 3, p.h - 3), 0);
  });
});

test('the dedication card draws a headline alone: gold, with a rule under it', async () => {
  await withDir(async (dir) => {
    const path = await dedicationCard({ headline: 'Happy Birthday Archana' }, dir);
    const p = await pixels(path!);
    assert.deepEqual([p.w, p.h], [LYRIC_W, DEDICATION_H]);
    assert.ok(count(p, isGold) > 800, 'the headline is gold');
    assert.equal(alphaAt(p, 2, 2), 0);
    assert.equal(await dedicationCard({ headline: '  ' }, dir), undefined);
    // With the For line and a message too, everything still fits the strip.
    const all = await pixels((await dedicationCard({ headline: 'Happy Birthday Archana', to: 'Archana', from: 'Pankaj', message: 'x'.repeat(30) + ' ' + 'y'.repeat(30) + ' ' + 'z'.repeat(30) }, dir))!);
    assert.deepEqual([all.w, all.h], [LYRIC_W, DEDICATION_H]);
    assert.equal(count(all, (d, k) => d[k + 3] > 0, 0, 3), 0, 'nothing touches the top edge');
    assert.equal(count(all, (d, k) => d[k + 3] > 0, all.h - 3), 0, 'nothing touches the bottom edge');
  });
});

test('the dedication card fits a 40-character Urdu headline, drawn right to left', async () => {
  await withDir(async (dir) => {
    const name = 'محمد عبدالرحمن صدیقی ' + 'فاطمہ زہرا نقوی بخاری';
    assert.equal(Array.from(name).length >= 40, true);
    const headline = name.slice(0, 40);
    assert.equal(scriptOf(headline), 'arabic');
    const path = await dedicationCard({ headline }, dir);
    const p = await pixels(path!);
    assert.deepEqual([p.w, p.h], [LYRIC_W, DEDICATION_H]);
    assert.ok(count(p, isGold) > 800, 'drawn in gold');
    // Not cut: no ink at the left or right edge columns.
    let edge = 0;
    for (let y = 0; y < p.h; y++) for (const x of [0, 1, 2, p.w - 3, p.w - 2, p.w - 1]) edge += p.data[(y * p.w + x) * 4 + 3] > 0 ? 1 : 0;
    assert.equal(edge, 0);
  });
});

test('the credit card: a scrim over the frame, first line gold, second white; none for no lines', async () => {
  await withDir(async (dir) => {
    assert.equal(await creditCard([], dir), undefined);
    assert.equal(await creditCard(['  '], dir), undefined);
    const p = await pixels((await creditCard(['Creativity - Pankaj Gupta', 'Aashita.ai (Authentic Intelligence)'], dir))!);
    assert.deepEqual([p.w, p.h], [1080, 1920]);
    assert.ok(alphaAt(p, 2, 2) > 100, 'dark scrim everywhere');
    const mid = Math.floor(p.h / 2);
    assert.ok(count(p, isGold, mid - 200, mid) > 500, 'gold first line above the middle');
    assert.ok(count(p, isWhite, mid, mid + 200) > 500, 'white second line below it');
  });
});
