/** The text drawn for photo videos (src/photos/text.ts): the title card, the sparkle and the lyric track. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { LYRIC_H, LYRIC_W, LEAD_MS, HOLD_MS, lyricTrack, scriptOf, sparkle, titleCard } from '../src/photos/text.ts';
import type { LyricLine } from '../src/shared.ts';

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
