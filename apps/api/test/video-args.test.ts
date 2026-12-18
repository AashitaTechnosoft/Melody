/** The ffmpeg graph for photo videos (videoArgs in src/photos/videos.ts): transitions between photos, and what goes over them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVideo } from '../src/photos/plan.ts';
import { pingPongArgs, videoArgs, type VideoParts } from '../src/photos/videos.ts';

const parts = (n: number, extra: Partial<VideoParts> = {}): VideoParts => ({
  photos: Array.from({ length: n }, (_, i) => ({ path: `/tmp/p${i}.jpg`, touchUp: '' })),
  plan: planVideo(n),
  out: '/tmp/out.mp4',
  ...extra,
});
const graph = (v: VideoParts) => {
  const args = videoArgs(v);
  return args[args.indexOf('-filter_complex') + 1];
};
const count = (s: string, part: string) => s.split(part).length - 1;

test('one transition for all: flashes join every photo; fades blend every gap', () => {
  const flash = graph(parts(3));
  assert.equal(count(flash, 'xfade'), 0);
  assert.equal(count(flash, 'concat=n=3'), 1);
  // Each inner photo flashes in and out; the first only out, the last only in.
  assert.equal(count(flash, 'fade=t=in:st=0'), 2);
  assert.equal(count(flash, 'fade=t=out:st='), 2 + 1); // + the closing fade of the whole video

  const fade = graph(parts(3, { transition: 'fade' }));
  assert.equal(count(fade, 'xfade=transition=fade'), 2);
  assert.equal(count(fade, 'concat'), 0);
});

test('each gap its own transition: a fade blends, a cut and a flash join on the end', () => {
  const g = graph(parts(4, { transitions: ['fade', 'cut', 'flash'] }));
  assert.equal(count(g, 'xfade=transition=fade'), 1);
  assert.equal(count(g, 'concat=n=2'), 2);
  // Only the last gap flashes: photo 3 out, photo 4 in.
  assert.equal(count(g, 'fade=t=in:st=0:d=0.35'), 1);
  // The fade starts where the plan changes from photo 1 to photo 2.
  const plan = planVideo(4);
  assert.match(g, new RegExp(`xfade=transition=fade:duration=[\\d.]+:offset=${(plan.segments[0].endMs / 1000).toFixed(3)}`));
  // Only the photo before the fade runs on under the next one.
  const args = videoArgs(parts(4, { transitions: ['fade', 'cut', 'flash'] }));
  const lengths = args.flatMap((a, i) => (a === '-t' && args[i + 2] === '-loop' ? [] : a === '-t' ? [Number(args[i + 1])] : [])).slice(0, 4);
  const own = plan.segments.map((s) => (s.endMs - s.startMs) / 1000);
  assert.ok(lengths[0] > own[0], `${lengths} vs ${own}`);
  assert.deepEqual(lengths.slice(1), own.slice(1));
});

test('a slide uses slideleft; missing gaps fall back to the one for all', () => {
  const g = graph(parts(3, { transition: 'cut', transitions: ['slide'] }));
  assert.equal(count(g, 'xfade=transition=slideleft'), 1);
  assert.equal(count(g, 'concat=n=2'), 1);
  assert.equal(count(g, 'fade=t=in:st=0'), 0);
});

test('one photo has no transition', () => {
  const g = graph(parts(1, { transition: 'fade' }));
  assert.equal(count(g, 'xfade'), 0);
  assert.equal(count(g, 'fade=t=in:st=0'), 0);
});

test('the dedication goes over the photos at the top for the whole video', () => {
  const v = parts(2, { dedication: '/tmp/dedication.png' });
  const args = videoArgs(v);
  assert.ok(args.includes('/tmp/dedication.png'));
  assert.match(graph(v), /\[dedication\]overlay=0:150:eof_action=pass/);
  assert.doesNotMatch(graph(parts(2)), /dedication/);
});

test("motion 'animate': a photo with a clip loops its clip instead of zooming; one without zooms", () => {
  const v = parts(2, { motion: 'animate' });
  v.photos[0].clip = '/tmp/loop-0.mp4';
  const args = videoArgs(v);
  const g = args[args.indexOf('-filter_complex') + 1];
  // The clip is looped for as long as it shows, the second photo is a still image.
  const clipAt = args.indexOf('/tmp/loop-0.mp4');
  assert.equal(args[clipAt - 1], '-i');
  assert.deepEqual(args.slice(clipAt - 5, clipAt - 2), ['-stream_loop', '-1', '-t']);
  assert.equal(args[args.indexOf('/tmp/p1.jpg') - 7], '-loop');
  assert.equal(count(g, 'zoompan'), 1);
  assert.match(g, /\[0:v\]fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setpts=PTS-STARTPTS,trim=end_frame=/);
});

test('pingPongArgs plays the clip forward then backward, silent', () => {
  const args = pingPongArgs('/tmp/in.mp4', '/tmp/out.mp4');
  const g = args[args.indexOf('-filter_complex') + 1];
  assert.match(g, /split\[f\]\[b\];\[b\]reverse\[r\];\[f\]\[r\]concat=n=2:v=1:a=0/);
  assert.ok(args.includes('-an'));
  assert.equal(args.at(-1), '/tmp/out.mp4');
});

test('a crossfade after a cut or flash gets the photos\' timebase back (concat changes it, xfade needs it)', () => {
  const g = graph(parts(4, { transitions: ['cut', 'fade', 'flash'] }));
  assert.equal(count(g, 'concat=n=2:v=1:a=0,settb=1/30'), 2);
  assert.match(g, /\[x1\]\[p2\]xfade=transition=fade/);
});
