/** The ffmpeg graph for photo videos (videoArgs in src/photos/videos.ts): transitions between photos, and what goes over them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVideo } from '../src/photos/plan.ts';
import { LYRIC_Y } from '../src/photos/text.ts';
import { framedStillArgs, pingPongArgs, videoArgs, type VideoParts } from '../src/photos/videos.ts';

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

test('framed: a still is drawn once (framedStillArgs) and the video graph stays plain; only a clip is framed in the graph', () => {
  const still = framedStillArgs('/tmp/p0.jpg', 'eq=contrast=1.1', '/tmp/framed-0.jpg');
  const f = still[still.indexOf('-filter_complex') + 1];
  assert.equal(still.at(-1), '/tmp/framed-0.jpg');
  assert.ok(still.includes('-frames:v') && still.includes('/tmp/p0.jpg') && still.join(' ').includes('-q:v 2'));
  assert.match(f, /^\[0:v\]eq=contrast=1\.1,split=2\[bg\]\[fg\]/);
  assert.equal(count(f, 'boxblur=30:2'), 1);
  assert.equal(count(f, 'eq=brightness=-0.18'), 1);
  assert.equal(count(f, 'force_original_aspect_ratio=decrease'), 1);
  assert.match(f, /overlay=\(W-w\)\/2:890-h\/2/);
  assert.match(f, /pad=iw\+12:ih\+12:6:6:color=white@0\.85/);
  assert.match(framedStillArgs('/tmp/p0.jpg', '', 'o.png')[6], /^\[0:v\]split=2/);

  // The photo's frame is clear of the headline strip text (ends near y 350) and the lyric band (from LYRIC_Y).
  const centre = 890;
  assert.ok(centre - (960 + 12) / 2 > 350 && centre + (960 + 12) / 2 < LYRIC_Y);

  // In the video graph a still is a plain fill, framed or not.
  assert.equal(graph(parts(2, { frame: 'framed' })), graph(parts(2)));
  assert.equal(graph(parts(2, { frame: 'fill' })), graph(parts(2)));
  assert.doesNotMatch(graph(parts(2, { frame: 'framed' })), /boxblur|decrease/);
  // A clip is framed in the graph, and keeps its own motion.
  const v = parts(1, { frame: 'framed', motion: 'animate' });
  v.photos[0].clip = '/tmp/loop-0.mp4';
  const c = graph(v);
  assert.match(c, /\[0:v\]fps=30,setpts=PTS-STARTPTS,split=2/);
  assert.equal(count(c, 'boxblur=30:2'), 1);
  assert.match(c, /overlay=\(W-w\)\/2:890-h\/2/);
  assert.doesNotMatch(c, /zoompan/);
});

test('the credit card is the topmost layer over the last 5 s, fading in', () => {
  const plan = { ...planVideo(2), durationMs: 60000 };
  const v = parts(2, { plan, credit: '/tmp/credit.png', title: { path: '/tmp/title.png', again: true }, dedication: '/tmp/dedication.png' });
  const g = graph(v);
  assert.match(g, /fade=t=in:d=0\.5:alpha=1,setpts=PTS\+55\.000\/TB\[credit\]/);
  assert.match(g, /\[credit\]overlay=0:0:enable='gte\(t,55\)':eof_action=pass\[o(\d+)\];\[o\1\]fade=t=out/);
  assert.ok(videoArgs(v).includes('/tmp/credit.png'));
  assert.doesNotMatch(graph(parts(2)), /credit/);
});

test('the public body takes frame, and drops dedicationId, credit and a dedication headline', async () => {
  const { MakePhotoVideoBodySchema } = await import('../src/schemas.ts');
  const r = MakePhotoVideoBodySchema.parse({ photoIds: ['11111111-1111-4111-8111-111111111111'], frame: 'framed', dedicationId: 'x', credit: ['hi'], dedication: { to: 'Maa', headline: 'Happy' } });
  assert.equal(r.frame, 'framed');
  assert.equal('dedicationId' in r, false);
  assert.equal('credit' in r, false);
  assert.deepEqual(r.dedication, { to: 'Maa' });
});
