/** The light touch-up for photos in a video (src/photos/touchup.ts): what is measured, what changes, and by how much at most. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadImage } from '@napi-rs/canvas';
import { ffmpegTool } from '../src/tools/audio.ts';
import { GRID, PREVIEW_SIDE, TOUCH_UP_LIMITS, limiter, measureTouchUp, touchUpFilter, touchUpFromGrid, touchUpPreview, type TouchUp } from '../src/photos/touchup.ts';

type Rgb = [number, number, number];
const c255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** A GRID x GRID RGB grid, each pixel from `at(x, y)`. */
function grid(at: (x: number, y: number) => Rgb): Uint8Array {
  const pix = new Uint8Array(GRID * GRID * 3);
  for (let y = 0; y < GRID; y++)
    for (let x = 0; x < GRID; x++) {
      const [r, g, b] = at(x, y);
      pix.set([c255(r), c255(g), c255(b)], (y * GRID + x) * 3);
    }
  return pix;
}

/** An everyday photo: shadows to highlights left to right, warm but not loud. */
const everyday = (x: number): Rgb => {
  const v = 20 + (215 * x) / (GRID - 1);
  return [v + 30, v, v - 30];
};
/** The same light, with `tint` of colour (0 is black and white). */
const tinted = (lo: number, hi: number, tint: number) => (x: number): Rgb => {
  const v = lo + ((hi - lo) * x) / (GRID - 1);
  return [v + tint, v, v - tint];
};
/** Black from the top and bottom edges, `share` of the height each: a letterboxed photo. */
const letterbox = (share: number, photo: (x: number, y: number) => Rgb) => (x: number, y: number): Rgb =>
  y < GRID * share || y >= GRID * (1 - share) ? [0, 0, 0] : photo(x, y);

const near = (v: number, want: number, tol: number) => Math.abs(v - want) <= tol;

test('a photo that is already fine is left exactly as it is', () => {
  assert.deepEqual(touchUpFromGrid(grid(everyday), 1200, 1600), { sharpen: false });
  assert.equal(touchUpFilter({ sharpen: false }), '');
});

test('plain black letterbox bars are cropped off, in the photo\'s own pixels', () => {
  const t = touchUpFromGrid(grid(letterbox(0.12, everyday)), 1200, 1600);
  assert.ok(t.crop);
  const { w, h, x, y } = t.crop;
  // The bars are 192 px each: all of them goes, and very little of the photo.
  assert.equal(x, 0);
  assert.equal(w, 1200);
  assert.ok(y >= 192 && y <= 192 + 16, `top ${y}`);
  assert.ok(y + h <= 1600 - 192 && y + h >= 1600 - 192 - 16, `bottom ${y + h}`);
  for (const v of [w, h, x, y]) assert.equal(v % 2, 0, 'even, so the chroma lines up');
  // What stays is the everyday photo: nothing else changes, and it is sharpened lightly with the crop.
  assert.equal(t.eq, undefined);
  assert.equal(t.sharpen, true);
  assert.equal(touchUpFilter(t), `crop=${w}:${h}:${x}:${y},unsharp=5:5:0.4:5:5:0`);
});

test('a white border and a phone\'s bars with icons in them are cropped too', () => {
  const white = touchUpFromGrid(grid((x, y) => (x < 20 || x >= GRID - 20 ? [250, 250, 250] : everyday(x))), 1000, 1000);
  assert.ok(white.crop && white.crop.x >= 50 && white.crop.x + white.crop.w <= 950, JSON.stringify(white.crop));
  assert.equal(white.crop.h, 1000);

  // A status bar: black, with a clock and icons in a few of its lines.
  const phone = touchUpFromGrid(
    grid((x, y) => {
      if (y < 24) return y > 6 && y < 16 && (x < 40 || (x > 320 && x < 380 && x % 6 < 3)) ? [255, 255, 255] : [0, 0, 0];
      return everyday(x);
    }),
    1080,
    1920,
  );
  assert.ok(phone.crop && phone.crop.y >= (24 * 1920) / GRID, JSON.stringify(phone.crop));
});

test('no crop when the "border" is the photo: too wide, too thin, or not a plain colour', () => {
  // 40% black top and bottom: more than a border can be.
  assert.equal(touchUpFromGrid(grid(letterbox(0.4, everyday)), 1200, 1600).crop, undefined);
  // One line of black: too thin to matter.
  assert.equal(touchUpFromGrid(grid((x, y) => (y === 0 ? [0, 0, 0] : everyday(x))), 1200, 1600).crop, undefined);
  // A mid-grey band is part of the picture, not a border.
  assert.equal(touchUpFromGrid(grid((x, y) => (y < 40 ? [128, 128, 128] : everyday(x))), 1200, 1600).crop, undefined);
  // A coloured band (a red wall) is not a border either.
  assert.equal(touchUpFromGrid(grid((x, y) => (y < 40 ? [200, 20, 20] : everyday(x))), 1200, 1600).crop, undefined);
});

test('a dark photo is lifted, and a flat one given a touch of contrast, within the limits', () => {
  const dark = touchUpFromGrid(grid(tinted(10, 90, 12)), 1200, 1600);
  assert.ok(dark.eq);
  assert.ok(dark.eq.gamma > 1 && dark.eq.gamma <= TOUCH_UP_LIMITS.gamma, `gamma ${dark.eq.gamma}`);
  assert.ok(dark.eq.brightness > 0 && dark.eq.brightness <= TOUCH_UP_LIMITS.brightness, `brightness ${dark.eq.brightness}`);

  // Bright enough, but every tone in a narrow middle band.
  const flat = touchUpFromGrid(grid(tinted(90, 190, 30)), 1200, 1600);
  assert.ok(flat.eq);
  assert.ok(flat.eq.contrast > 1 && flat.eq.contrast <= TOUCH_UP_LIMITS.contrast, `contrast ${flat.eq.contrast}`);
  assert.equal(flat.eq.gamma, 1);
  // Contrast turns about the photo's own mean, which is near the middle here: barely brighter or darker.
  assert.ok(Math.abs(flat.eq.brightness) < 0.01, `brightness ${flat.eq.brightness}`);
});

test('dull colours are made a little richer, loud ones a little calmer, and black and white stays so', () => {
  const dull = touchUpFromGrid(grid(tinted(20, 235, 7)), 1200, 1600);
  assert.ok(dull.eq && dull.eq.saturation > 1 && dull.eq.saturation <= TOUCH_UP_LIMITS.saturationUp, JSON.stringify(dull.eq));

  const loud = touchUpFromGrid(grid((x): Rgb => [40 + (x * 200) / GRID, 30, 230 - (x * 200) / GRID]), 1200, 1600);
  assert.ok(loud.eq && loud.eq.saturation < 1 && loud.eq.saturation >= TOUCH_UP_LIMITS.saturationDown, JSON.stringify(loud.eq));

  // Black and white, even a dark one: lifted, never coloured.
  const grey = touchUpFromGrid(grid(tinted(10, 90, 0)), 1200, 1600);
  assert.ok(grey.eq);
  assert.equal(grey.eq.saturation, 1);
});

test('small photos are never sharpened', () => {
  const t = touchUpFromGrid(grid(tinted(10, 90, 12)), 500, 700);
  assert.ok(t.eq);
  assert.equal(t.sharpen, false);
  assert.ok(!touchUpFilter(t).includes('unsharp'));
});

test('whatever the photo, no change goes past its limit', () => {
  // A fixed seed, so a failure can be replayed.
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 60; i++) {
    const [lo, hi, tint, band] = [rand() * 200, rand() * 255, (rand() - 0.5) * 160, rand() * 0.3];
    const plain: Rgb = rand() < 0.5 ? [0, 0, 0] : [255, 255, 255];
    const t: TouchUp = touchUpFromGrid(
      grid((x, y) => (y < GRID * band ? plain : [lo + ((hi - lo) * x) / GRID + tint, lo + ((hi - lo) * y) / GRID, lo + ((hi - lo) * x) / GRID - tint])),
      1600,
      1200,
    );
    if (t.eq) {
      const L = TOUCH_UP_LIMITS;
      assert.ok(Math.abs(t.eq.brightness) <= L.brightness, JSON.stringify(t));
      assert.ok(t.eq.gamma >= 1 && t.eq.gamma <= L.gamma, JSON.stringify(t));
      assert.ok(t.eq.contrast >= 1 && t.eq.contrast <= L.contrast, JSON.stringify(t));
      assert.ok(t.eq.saturation >= L.saturationDown && t.eq.saturation <= L.saturationUp, JSON.stringify(t));
    }
    if (t.crop) {
      // At least half the photo stays, inside it.
      assert.ok(t.crop.w * t.crop.h >= 0.5 * 1600 * 1200, JSON.stringify(t));
      assert.ok(t.crop.x >= 0 && t.crop.y >= 0 && t.crop.x + t.crop.w <= 1600 && t.crop.y + t.crop.h <= 1200, JSON.stringify(t));
    }
    assert.equal(t.sharpen, !!(t.crop || t.eq));
  }
});

test('a grid too short to be one is refused', () => {
  assert.throws(() => touchUpFromGrid(new Uint8Array(10), 100, 100));
});

test('the limiter runs at most n at once, the rest in turn', async () => {
  const run = limiter(2);
  let active = 0;
  let most = 0;
  const started: number[] = [];
  const results = await Promise.all(
    [30, 10, 20, 5, 15].map((ms, i) =>
      run(async () => {
        started.push(i);
        most = Math.max(most, ++active);
        await new Promise((r) => setTimeout(r, ms));
        active--;
        if (i === 3) throw new Error('four');
        return i;
      }).catch((e: Error) => e.message),
    ),
  );
  assert.equal(most, 2);
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  // A task that fails frees its place like any other.
  assert.deepEqual(results, [0, 1, 2, 'four', 4]);
});

/** A JPEG made by ffmpeg from a filter graph. */
function jpeg(dir: string, name: string, lavfi: string, vf?: string): string {
  const out = join(dir, name);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', lavfi, ...(vf ? ['-vf', vf] : []), '-frames:v', '1', '-q:v', '2', out]);
  return out;
}

test('with the real ffmpeg: a letterboxed photo is measured, cropped and shown at most 900 px', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'touchup-'));
  try {
    const ffmpeg = ffmpegTool();
    // A 1200x1200 picture with 200 px of black above and below it.
    const boxed = jpeg(dir, 'boxed.jpg', 'testsrc2=s=1200x1200', 'pad=1200:1600:0:200:black');
    const t = await measureTouchUp(ffmpeg, boxed);
    assert.ok(t.crop, JSON.stringify(t));
    assert.equal(t.crop.w, 1200);
    assert.ok(near(t.crop.y, 200, 16) && near(t.crop.h, 1200, 32), JSON.stringify(t.crop));

    const preview = await touchUpPreview(ffmpeg, readFileSync(boxed), 'jpg');
    assert.deepEqual([...preview.subarray(0, 2)], [0xff, 0xd8]);
    const img = await loadImage(Buffer.from(preview));
    // The bars are gone (it is about square now), and its longer side is the preview's.
    assert.equal(Math.max(img.width, img.height), PREVIEW_SIDE);
    assert.ok(near(img.width / img.height, 1, 0.05), `${img.width}x${img.height}`);

    // A small photo is not made larger.
    const small = jpeg(dir, 'small.jpg', 'testsrc2=s=640x480');
    const sp = await loadImage(Buffer.from(await touchUpPreview(ffmpeg, readFileSync(small), 'jpg')));
    assert.deepEqual([sp.width, sp.height], [640, 480]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
