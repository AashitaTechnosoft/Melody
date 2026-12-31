/** Photos added to an idea (/api/photos), songs made with them, and videos made from them (/api/photo-videos). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftInput, makeApp } from './helpers.ts';
import { MockAi } from './mock-ai.ts';
import { Accounts } from '../src/accounts.ts';
import { PhotoVideoMaker } from '../src/photos/videos.ts';
import { imageInfo } from '../src/photos/image.ts';
import { PainterUnavailable, type Painter } from '../src/photos/pictures.ts';
import { ffmpegTool, type Ffmpeg } from '../src/tools/audio.ts';
import { mockSongs, PHOTO_LIMITS } from '../src/shared.ts';
import type { LyricLine, Song } from '../src/shared.ts';

/** The smallest PNG header imageInfo reads: signature and IHDR with the size. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

/** The run that makes the video (the others measure photos for their touch-up). */
const isVideo = (args: string[]) => args.at(-1)!.endsWith('.mp4');

/** A real JPEG made by ffmpeg. */
function jpeg(dir: string, name: string, color: string, size = '640x480'): Uint8Array {
  const path = join(dir, name);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`, '-frames:v', '1', path]);
  return readFileSync(path);
}

async function setup(opts: { ffmpeg?: Ffmpeg; ai?: MockAi; painter?: Painter } = {}) {
  const ai = opts.ai ?? new MockAi();
  const ctx = makeApp({ ai, ffmpeg: opts.ffmpeg, painter: opts.painter });
  const signUp = async (email: string) => {
    const r = await ctx.call('POST', '/api/auth/signup', { email, password: 'correct horse' });
    const headers = { Authorization: `Bearer ${r.json.token}` };
    const call = (method: string, path: string, body?: unknown) => ctx.call(method, path, body, headers);
    const upload = async (bytes: Uint8Array, type = 'image/png', query = '') => {
      const res = await ctx.app.request(`/api/photos${query}`, { method: 'POST', headers: { ...headers, 'Content-Type': type }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]) });
      return { status: res.status, json: (await res.json()) as any };
    };
    return { id: r.json.user.id as string, headers, call, upload };
  };
  return { ...ctx, ai, signUp };
}

test('imageInfo reads the type and size from the file, not the name', () => {
  assert.deepEqual(imageInfo(png(1200, 800)), { type: 'png', width: 1200, height: 800 });
  const dir = mkdtempSync(join(tmpdir(), 'photos-test-'));
  try {
    assert.deepEqual(imageInfo(jpeg(dir, 'a.jpg', 'red', '320x200')), { type: 'jpeg', width: 320, height: 200 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(imageInfo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), undefined);
  assert.equal(imageInfo(png(0, 10)), undefined);
});

test('a photo is stored, described by the AI, listed, edited and deleted', async () => {
  const { signUp, ai, storage } = await setup();
  const a = await signUp('a@example.test');
  const up = await a.upload(png(1600, 1200));
  assert.equal(up.status, 201);
  assert.equal(up.json.width, 1600);
  assert.equal(up.json.height, 1200);
  assert.equal(up.json.description, 'A rainy railway platform at dusk');
  assert.match(up.json.url, /\/api\/media\/photos\/[0-9a-f-]{36}\.png$/);
  assert.equal(ai.photosSeen.length, 1);
  assert.equal(ai.photosSeen[0].mediaType, 'image/png');

  // The file is served to anyone with its unguessable URL (an <img> sends no token).
  assert.ok(await storage.get(storage.keyForUrl(up.json.url)!));

  assert.deepEqual((await a.call('GET', '/api/photos')).json.map((p: any) => p.id), [up.json.id]);

  const edited = await a.call('PATCH', `/api/photos/${up.json.id}`, { description: '  "Chai on a  windowsill."  ' });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.description, 'Chai on a windowsill');

  assert.equal((await a.call('PATCH', '/api/photos/not-a-uuid', { description: 'x' })).status, 404);

  assert.equal((await a.call('DELETE', `/api/photos/${up.json.id}`)).status, 204);
  assert.deepEqual((await a.call('GET', '/api/photos')).json, []);
  assert.equal(await storage.get(storage.keyForUrl(up.json.url)!), undefined);
  // Again, and an id that can't be one: still 204.
  assert.equal((await a.call('DELETE', `/api/photos/${up.json.id}`)).status, 204);
  assert.equal((await a.call('DELETE', '/api/photos/nope')).status, 204);
});

test('a photo is dated by the camera, or by the AI when it has no date or is a photo of an old print', async () => {
  const { signUp, ai } = await setup();
  const a = await signUp('a@example.test');
  const year = new Date().getUTCFullYear();

  ai.photoYear = year - 1;
  const camera = (await a.upload(png(800, 600), 'image/png', '?takenAt=' + `${year - 1}-04-05T06:07:08`)).json;
  assert.equal(camera.takenAt, `${year - 1}-04-05T06:07:08`);
  assert.equal(camera.takenFrom, 'camera');

  // A phone photo of a print from long ago: the camera's date is when the copy was made.
  ai.photoYear = 1985;
  const print = (await a.upload(png(800, 600), 'image/png', `?takenAt=${year - 1}-04-05`)).json;
  assert.equal(print.takenAt, '1985');
  assert.equal(print.takenFrom, 'ai');

  // No camera date (a forwarded photo), or one that can't be: the AI's year.
  ai.photoYear = 1999;
  assert.equal((await a.upload(png(800, 600))).json.takenAt, '1999');
  assert.equal((await a.upload(png(800, 600), 'image/png', '?takenAt=soon')).json.takenAt, '1999');

  // Nothing tells (a screenshot): no date.
  ai.photoYear = null;
  const plain = (await a.upload(png(800, 600))).json;
  assert.equal(plain.takenAt, undefined);
  assert.equal(plain.takenFrom, undefined);

  // The date stays with the photo, and goes with it onto a song.
  assert.equal((await a.call('GET', '/api/photos')).json.find((p: any) => p.id === print.id).takenAt, '1985');
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [camera.id] })).json;
  assert.deepEqual(song.photos.list.map((p: any) => [p.takenAt, p.takenFrom]), [[`${year - 1}-04-05T06:07:08`, 'camera']]);
  const more = (await a.call('POST', `/api/songs/${song.id}/photos`, { photoIds: [print.id, plain.id] })).json;
  assert.deepEqual(more.photos.list.map((p: any) => p.takenAt ?? null), [`${year - 1}-04-05T06:07:08`, '1985', null]);
});

test('uploads that are not photos, too big, or from the shared guest are refused', async () => {
  const { signUp, call, app } = await setup();
  const a = await signUp('a@example.test');
  assert.equal((await a.upload(png(10, 10), 'image/gif')).status, 415);
  assert.equal((await a.upload(new TextEncoder().encode('hello'), 'image/png')).json.error.code, 'bad_image');
  assert.equal((await a.upload(new Uint8Array(), 'image/png')).status, 400);
  assert.equal((await a.upload(png(PHOTO_LIMITS.maxSide + 1, 100))).json.error.code, 'bad_image');
  const big = new Uint8Array(PHOTO_LIMITS.maxBytes + 1);
  big.set(png(100, 100));
  assert.equal((await a.upload(big)).status, 413);

  // Without a token everyone shares one account, so photos there would be anyone's.
  const res = await app.request('/api/photos', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Blob([png(10, 10) as Uint8Array<ArrayBuffer>]) });
  assert.equal(res.status, 403);
  assert.equal((await call('GET', '/api/photos')).status, 403);
});

test("someone else's photo can't be seen, edited, deleted or used", async () => {
  const { signUp, ai, storage } = await setup();
  const a = await signUp('a@example.test');
  const b = await signUp('b@example.test');
  const photo = (await a.upload(png(100, 100))).json;
  assert.deepEqual((await b.call('GET', '/api/photos')).json, []);
  assert.equal((await b.call('PATCH', `/api/photos/${photo.id}`, { description: 'mine now' })).status, 404);
  assert.equal((await b.call('DELETE', `/api/photos/${photo.id}`)).status, 204);
  assert.ok(await storage.get(storage.keyForUrl(photo.url)!));

  // B's song with A's photo: made without it.
  const song = await b.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [photo.id], backgroundPhotoId: photo.id });
  assert.equal(song.status, 201);
  assert.equal(song.json.photos, undefined);
  assert.deepEqual(ai.photoNotes.at(-1), []);
});

test('the AI writes the idea from the photos: alone, or adding to what was typed; never from another person\'s photos', async () => {
  const { signUp, ai } = await setup();
  const a = await signUp('a@example.test');
  const b = await signUp('b@example.test');
  const one = (await a.upload(png(800, 600))).json;
  const two = (await a.upload(png(600, 800))).json;

  const r = await a.call('POST', '/api/photos/write', { photoIds: [two.id, one.id], for: 'song' });
  assert.equal(r.status, 200);
  assert.equal(r.json.text, ai.photoIdea);
  assert.equal(ai.ideasAsked.at(-1)!.what, 'song');
  assert.equal(ai.ideasAsked.at(-1)!.images.length, 2);
  assert.equal(ai.ideasAsked.at(-1)!.text, undefined);

  await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'shayari', text: 'Har shaam tera intezaar' });
  assert.equal(ai.ideasAsked.at(-1)!.what, 'shayari');
  assert.equal(ai.ideasAsked.at(-1)!.text, 'Har shaam tera intezaar');

  // In the language picked on the form: a song's (Hinglish) or a shayari's (Roman); anything else is refused.
  await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'song', language: 'hinglish' });
  assert.equal(ai.ideasAsked.at(-1)!.language, 'hinglish');
  await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'shayari', language: 'roman' });
  assert.equal(ai.ideasAsked.at(-1)!.language, 'roman');
  assert.equal((await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'song', language: 'klingon' })).status, 400);

  // Long answers are cut after a sentence; quotes round it go.
  ai.photoIdea = `"${'A long evening by the sea. '.repeat(40)}"`;
  const long = await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'song' });
  assert.ok(long.json.text.length <= PHOTO_LIMITS.ideaMax);
  assert.match(long.json.text, /^A long evening by the sea\..*sea\.$/);

  const asked = ai.ideasAsked.length;
  assert.equal((await b.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'song' })).status, 404);
  assert.equal((await a.call('POST', '/api/photos/write', { photoIds: [], for: 'song' })).status, 400);
  assert.equal((await a.call('POST', '/api/photos/write', { photoIds: [one.id], for: 'poem' })).status, 400);
  assert.equal((await a.call('POST', '/api/photos/write', { photoIds: [one.id, one.id], for: 'song' })).status, 400);
  assert.equal(ai.ideasAsked.length, asked);
});

test("the photos' descriptions go to the lyric, suggestion and shayari writers; empty ones are left out", async () => {
  const { signUp, ai } = await setup();
  const a = await signUp('a@example.test');
  const one = (await a.upload(png(100, 100))).json;
  ai.photoNote = null;
  const two = (await a.upload(png(100, 100))).json;
  assert.equal(two.description, '');
  ai.photoNote = 'Marigolds at a wedding';
  const three = (await a.upload(png(100, 100))).json;

  const photoIds = [three.id, one.id, two.id];
  assert.equal((await a.call('POST', '/api/songs/suggest', { ...draftInput, photoIds })).status, 200);
  assert.deepEqual(ai.photoNotes.at(-1), ['Marigolds at a wedding', 'A rainy railway platform at dusk']);

  const shayari = await a.call('POST', '/api/shayari/suggest', { thoughts: 'Shaadi', theme: 'wishes', style: 'classic', language: 'hindi', lines: 2, penName: '', photoIds: [one.id] });
  assert.equal(shayari.status, 200);
  assert.deepEqual(ai.photoNotes.at(-1), ['A rainy railway platform at dusk']);

  const song = await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds, backgroundPhotoId: one.id });
  assert.equal(song.status, 201);
  assert.deepEqual(ai.photoNotes.at(-1), ['Marigolds at a wedding', 'A rainy railway platform at dusk']);
  assert.deepEqual(
    song.json.photos.list.map((p: any) => p.id),
    photoIds,
  );
  assert.equal(song.json.photos.background, one.id);

  // Too many, or the same one twice: refused.
  assert.equal((await a.call('POST', '/api/songs/suggest', { ...draftInput, photoIds: [one.id, one.id] })).status, 400);
  const five = Array.from({ length: PHOTO_LIMITS.perIdea + 1 }, (_, i) => one.id.replace(/.$/, String(i)));
  assert.equal((await a.call('POST', '/api/songs/suggest', { ...draftInput, photoIds: five })).status, 400);
});

test('a background that is not one of the photos is not kept', async () => {
  const { signUp } = await setup();
  const a = await signUp('a@example.test');
  const p = (await a.upload(png(100, 100))).json;
  const song = await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p.id], backgroundPhotoId: '00000000-0000-4000-8000-000000000000' });
  assert.deepEqual(song.json.photos, { list: [{ id: p.id, url: p.url, width: 100, height: 100 }], background: null });
});

test("the photo behind a song's lyrics can be changed or taken away", async () => {
  const { signUp } = await setup();
  const a = await signUp('a@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p1.id, p2.id], backgroundPhotoId: p1.id })).json;

  const moved = await a.call('PUT', `/api/songs/${song.id}/photos`, { background: p2.id });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.photos.background, p2.id);
  assert.equal((await a.call('PUT', `/api/songs/${song.id}/photos`, { background: null })).json.photos.background, null);

  const other = (await a.upload(png(100, 100))).json;
  assert.equal((await a.call('PUT', `/api/songs/${song.id}/photos`, { background: other.id })).status, 400);

  const plain = (await a.call('POST', '/api/songs/draft', draftInput)).json;
  assert.equal((await a.call('PUT', `/api/songs/${plain.id}/photos`, { background: null })).json.error.code, 'no_photos');
});

test('photos can be added to a song after it was made, up to the most a video takes', async () => {
  const { signUp } = await setup();
  const a = await signUp('a@example.test');
  const b = await signUp('b@example.test');
  const plain = (await a.call('POST', '/api/songs/draft', draftInput)).json;
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;

  const r = await a.call('POST', `/api/songs/${plain.id}/photos`, { photoIds: [p1.id, p2.id] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.photos.list.map((p: any) => p.id), [p1.id, p2.id]);
  assert.equal(r.json.photos.background, null);
  // Again: nothing changes.
  assert.equal((await a.call('POST', `/api/songs/${plain.id}/photos`, { photoIds: [p2.id] })).json.photos.list.length, 2);

  const theirs = (await b.upload(png(100, 100))).json;
  assert.equal((await a.call('POST', `/api/songs/${plain.id}/photos`, { photoIds: [theirs.id] })).status, 404);
  assert.equal((await b.call('POST', `/api/songs/${plain.id}/photos`, { photoIds: [theirs.id] })).status, 404);

  const more = [];
  for (let i = 0; i < PHOTO_LIMITS.videoMax - 1; i++) more.push((await a.upload(png(100, 100))).json.id);
  assert.equal((await a.call('POST', `/api/songs/${plain.id}/photos`, { photoIds: more })).json.error.code, 'too_many_photos');
});

test("a photo can be taken off a song, from behind its lyrics too; it stays among the person's photos", async () => {
  const { signUp } = await setup();
  const a = await signUp('a@example.test');
  const b = await signUp('b@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p1.id, p2.id], backgroundPhotoId: p1.id })).json;

  const r = await a.call('DELETE', `/api/songs/${song.id}/photos/${p1.id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.photos, { list: [{ id: p2.id, url: p2.url, width: 100, height: 100 }], background: null });
  assert.ok((await a.call('GET', '/api/photos')).json.some((p: any) => p.id === p1.id), 'still among the photos');
  // Not on the song (any more), or someone else's song: not found.
  assert.equal((await a.call('DELETE', `/api/songs/${song.id}/photos/${p1.id}`)).status, 404);
  assert.equal((await b.call('DELETE', `/api/songs/${song.id}/photos/${p2.id}`)).status, 404);
  // The last one: the song has none.
  assert.deepEqual((await a.call('DELETE', `/api/songs/${song.id}/photos/${p2.id}`)).json.photos.list, []);
  // And it can be added back.
  assert.equal((await a.call('POST', `/api/songs/${song.id}/photos`, { photoIds: [p1.id] })).json.photos.list[0].id, p1.id);
});

test('pictures from the lyrics: drawn from the AI\'s design without an image model, added to the song', async () => {
  const { signUp, ai, storage } = await setup();
  const a = await signUp('a@example.test');
  const song = (await a.call('POST', '/api/songs/draft', draftInput)).json;
  const r = await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 3 });
  assert.equal(r.status, 200);
  assert.equal(r.json.painted, false);
  assert.equal(r.json.added.length, 3);
  assert.deepEqual(r.json.song.photos.list.map((p: any) => p.id), r.json.added.map((p: any) => p.id));
  assert.equal(ai.scenesAsked.at(-1)!.count, 3);
  assert.ok(ai.scenesAsked.at(-1)!.lines.length > 0);
  const file = await storage.get(storage.keyForUrl(r.json.added[0].url)!);
  assert.equal(file?.contentType, 'image/jpeg');
  assert.deepEqual(imageInfo(file!.bytes), { type: 'jpeg', width: 1080, height: 1920 });
  // They are the person's photos too, described by their scene.
  const mine = (await a.call('GET', '/api/photos')).json;
  assert.equal(mine.find((p: any) => p.id === r.json.added[0].id).description, `Scene 1 of ${song.title}`);

  // Only as many as the song has room for.
  const rest = await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 4 });
  assert.equal(rest.json.added.length, 4);
  const full = await a.call('POST', `/api/songs/${song.id}/pictures`, {});
  assert.equal(full.json.added.length, PHOTO_LIMITS.videoMax - 7);
  assert.equal((await a.call('POST', `/api/songs/${song.id}/pictures`, {})).json.error.code, 'too_many_photos');
  assert.equal((await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 9 })).status, 400);
});

test('pictures from the lyrics: painted when the image model can, drawn when it fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paint-test-'));
  try {
    const painted = jpeg(dir, 'p.jpg', 'orange', '1024x1536');
    const prompts: string[] = [];
    let fail: Error | null = null;
    const painter: Painter = async (prompt) => {
      prompts.push(prompt);
      if (fail) throw fail;
      return painted;
    };
    const { signUp, storage } = await setup({ painter });
    const a = await signUp('a@example.test');
    const song = (await a.call('POST', '/api/songs/draft', draftInput)).json;
    const r = await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 2 });
    assert.equal(r.json.painted, true);
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /^A quiet street at dusk, scene 1/);
    assert.match(prompts[0], /No text/);
    assert.ok(Buffer.from((await storage.get(storage.keyForUrl(r.json.added[0].url)!))!.bytes).equals(painted));

    // A passing failure draws that picture; a key without the model is not asked again for a while.
    fail = new Error('busy');
    const drawn = await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 1 });
    assert.equal(drawn.json.painted, false);
    assert.equal(prompts.length, 3);
    fail = new PainterUnavailable('no access');
    await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 1 });
    await a.call('POST', `/api/songs/${song.id}/pictures`, { count: 1 });
    assert.equal(prompts.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a song keeps showing a deleted photo; the file goes when the song goes too", async () => {
  const { signUp, storage } = await setup();
  const a = await signUp('a@example.test');
  const p = (await a.upload(png(100, 100))).json;
  const key = storage.keyForUrl(p.url)!;
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p.id], backgroundPhotoId: p.id })).json;

  assert.equal((await a.call('DELETE', `/api/photos/${p.id}`)).status, 204);
  assert.ok(await storage.get(key), 'the song still shows it');
  assert.equal((await a.call('GET', `/api/songs/${song.id}`)).json.photos.list[0].url, p.url);

  assert.equal((await a.call('DELETE', `/api/songs/${song.id}`)).status, 204);
  assert.equal(await storage.get(key), undefined);
});

test('deleting a song keeps a photo that is still in the idea', async () => {
  const { signUp, storage } = await setup();
  const a = await signUp('a@example.test');
  const p = (await a.upload(png(100, 100))).json;
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p.id] })).json;
  await a.call('DELETE', `/api/songs/${song.id}`);
  assert.ok(await storage.get(storage.keyForUrl(p.url)!));
});

test("deleting the account deletes its photos and videos", async () => {
  const fake: Ffmpeg = async (args) => {
    if (isVideo(args)) writeFileSync(args.at(-1)!, 'mp4');
    return '';
  };
  const { signUp, storage, repo, photoVideos } = await setup({ ffmpeg: fake });
  const a = await signUp('a@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;
  const p3 = (await a.upload(png(100, 100))).json;
  // p1 lives on only in a song.
  await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p1.id] });
  await a.call('DELETE', `/api/photos/${p1.id}`);
  const video = (await a.call('POST', '/api/photo-videos', { photoIds: [p2.id, p3.id] })).json;
  await photoVideos!.idle();
  const url = (await a.call('GET', `/api/photo-videos/${video.id}`)).json.url;
  assert.ok(url);
  for (const u of [p1.url, p2.url, p3.url, url]) assert.ok(await storage.get(storage.keyForUrl(u)!), u);

  await new Accounts({ repo, storage }).deleteUser(a.id);
  for (const u of [p1.url, p2.url, p3.url, url]) assert.equal(await storage.get(storage.keyForUrl(u)!), undefined, u);
});

test('a video: one at a time per person, with its progress, then listed and deleted', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const seen: string[][] = [];
  const fake: Ffmpeg = async (args) => {
    if (!isVideo(args)) return '';
    seen.push(args);
    await gate;
    writeFileSync(args.at(-1)!, 'mp4');
    return '';
  };
  const { signUp, storage, photoVideos } = await setup({ ffmpeg: fake });
  const a = await signUp('a@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;

  assert.equal((await a.call('POST', '/api/photo-videos', { photoIds: [] })).status, 400);
  const started = await a.call('POST', '/api/photo-videos', { photoIds: [p1.id, p2.id] });
  assert.equal(started.status, 202);
  assert.equal(started.json.status, 'queued');
  assert.equal((await a.call('POST', '/api/photo-videos', { photoIds: [p2.id, p1.id] })).json.error.code, 'video_busy');

  release();
  await photoVideos!.idle();
  const done = (await a.call('GET', `/api/photo-videos/${started.json.id}`)).json;
  assert.equal(done.status, 'done');
  assert.equal(done.progress, 100);
  assert.equal(done.step, 'Done, without music');
  assert.equal(done.durationMs, 7000);
  assert.match(done.url, /\/api\/media\/videos\/.+\.mp4$/);
  // 9:16, the two photos in order, no sound.
  const args = seen[0];
  assert.ok(args.join(' ').includes('1080x1920'));
  assert.ok(!args.includes('-c:a'));

  assert.deepEqual((await a.call('GET', '/api/photo-videos')).json.map((v: any) => v.id), [started.json.id]);
  const b = await signUp('b@example.test');
  assert.equal((await b.call('GET', `/api/photo-videos/${started.json.id}`)).status, 404);

  assert.equal((await a.call('DELETE', `/api/photo-videos/${started.json.id}`)).status, 204);
  assert.equal(await storage.get(storage.keyForUrl(done.url)!), undefined);
  assert.deepEqual((await a.call('GET', '/api/photo-videos')).json, []);
});

test('a song that is not ready, or a deleted photo, makes no video; without ffmpeg it is a 503', async () => {
  const { signUp } = await setup({ ffmpeg: async () => '' });
  const a = await signUp('a@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;
  const song = (await a.call('POST', '/api/songs/draft', { ...draftInput, photoIds: [p1.id, p2.id] })).json;
  assert.equal((await a.call('POST', '/api/photo-videos', { photoIds: [p1.id, p2.id], songId: song.id })).json.error.code, 'song_not_ready');
  await a.call('DELETE', `/api/photos/${p2.id}`);
  assert.equal((await a.call('POST', '/api/photo-videos', { photoIds: [p1.id, p2.id] })).status, 404);

  const plain = await setup();
  const b = await plain.signUp('b@example.test');
  const q1 = (await b.upload(png(100, 100))).json;
  const q2 = (await b.upload(png(100, 100))).json;
  assert.equal((await b.call('POST', '/api/photo-videos', { photoIds: [q1.id, q2.id] })).status, 503);
});

test('a failed ffmpeg run says so in plain words', async () => {
  const { signUp, photoVideos } = await setup({
    ffmpeg: async () => {
      throw new Error('Conversion failed!');
    },
  });
  const a = await signUp('a@example.test');
  const p1 = (await a.upload(png(100, 100))).json;
  const p2 = (await a.upload(png(100, 100))).json;
  const v = (await a.call('POST', '/api/photo-videos', { photoIds: [p1.id, p2.id] })).json;
  await photoVideos!.idle();
  const failed = (await a.call('GET', `/api/photo-videos/${v.id}`)).json;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'The video could not be made. Please try again.');
});

test("a song's music that can't be read stops the video; mock music is rendered for it", async () => {
  const seen: string[][] = [];
  const ctx = await setup({
    ffmpeg: async (args) => {
      if (!isVideo(args)) return '';
      seen.push(args);
      writeFileSync(args.at(-1)!, 'mp4');
      return '';
    },
  });
  const a = await ctx.signUp('a@example.test');
  const ids = [(await a.upload(png(100, 100))).json.id, (await a.upload(png(100, 100))).json.id];
  const dir = mkdtempSync(join(tmpdir(), 'photos-music-'));
  try {
    const wav = join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '1', wav]);
    const song = await readySong(ctx, a.id, wav, 20_000, [['chorus', 'la la la', 2000, 8000]]);

    // The plan promised the song: a video without it is not made, and nothing is run.
    await ctx.storage.delete(ctx.storage.keyForUrl(song.audio!.full!)!);
    const v = (await a.call('POST', '/api/photo-videos', { photoIds: ids, songId: song.id })).json;
    await ctx.photoVideos!.idle();
    const failed = (await a.call('GET', `/api/photo-videos/${v.id}`)).json;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error, "We couldn't get the song's music, so the video wasn't made. Please try again.");
    assert.equal(seen.length, 0);

    // Mock music is made on request, never stored: the video renders it and plays it.
    await ctx.repo.saveSong(a.id, { ...song, audio: { full: `http://localhost:8787/api/audio/mock/${song.id}/full.wav` } });
    const w = (await a.call('POST', '/api/photo-videos', { photoIds: ids, songId: song.id })).json;
    await ctx.photoVideos!.idle();
    const done = (await a.call('GET', `/api/photo-videos/${w.id}`)).json;
    assert.equal(done.status, 'done');
    assert.equal(done.step, 'Done');
    assert.ok(seen[0].includes('-c:a'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with the real ffmpeg: a 9:16 H.264 video with the song from its first chorus', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'photos-video-'));
  try {
    const { signUp, storage, repo, photoVideos } = await setup({ ffmpeg: ffmpegTool() });
    const a = await signUp('a@example.test');
    const p1 = (await a.upload(jpeg(dir, 'a.jpg', 'orange', '1600x1200'), 'image/jpeg')).json;
    const p2 = (await a.upload(jpeg(dir, 'b.jpg', 'navy', '900x1600'), 'image/jpeg')).json;

    // A ready song whose music is a stored WAV.
    const wav = join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=440:duration=20', '-ac', '2', wav]);
    const full = await storage.put('songs/test/full.wav', readFileSync(wav), 'audio/wav');
    const base = structuredClone(mockSongs[0]);
    const line = (section: 'verse' | 'chorus', startMs: number) => ({ ...base.lines[0], section, startMs, endMs: startMs + 2500, text: 'la la la' });
    const song: Song = { ...base, id: 'song-video', status: 'ready', durationMs: 20_000, lines: [line('verse', 1000), line('chorus', 6000), line('chorus', 9000), line('chorus', 12_000)], audio: { full } };
    await repo.saveSong(a.id, song);

    const v = (await a.call('POST', '/api/photo-videos', { photoIds: [p1.id, p2.id], songId: song.id })).json;
    await photoVideos!.idle();
    const done = (await a.call('GET', `/api/photo-videos/${v.id}`)).json;
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.step, 'Done');
    // From half a second before the first chorus line to the end of the song.
    assert.equal(done.durationMs, 14_500);

    const out = join(dir, 'out.mp4');
    writeFileSync(out, (await storage.get(storage.keyForUrl(done.url)!))!.bytes);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out]).toString());
    const video = probe.streams.find((s: any) => s.codec_type === 'video');
    const audio = probe.streams.find((s: any) => s.codec_type === 'audio');
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.width, 1080);
    assert.equal(video.height, 1920);
    assert.equal(video.pix_fmt, 'yuv420p');
    assert.equal(audio.codec_name, 'aac');
    assert.ok(Math.abs(Number(probe.format.duration) - 14.5) < 0.3, probe.format.duration);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with the real ffmpeg: each gap its own transition, lyrics in serif and sky blue, and a dedication', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'photos-video-'));
  try {
    const ctx = await setup({ ffmpeg: ffmpegTool() });
    const a = await ctx.signUp('a@example.test');
    const ids: string[] = [];
    for (const [i, color] of ['navy', 'orange', 'teal'].entries()) ids.push((await a.upload(jpeg(dir, `${i}.jpg`, color, '900x1600'), 'image/jpeg')).json.id);
    const wav = join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=440:duration=12', '-ac', '2', wav]);
    const song = await readySong(ctx, a.id, wav, 12_000, [
      ['verse', 'Evening drives by the sea', 500, 3500],
      ['chorus', 'Orange into purple', 4000, 7000],
      ['chorus', 'You make quiet feel alive', 7500, 10_500],
    ]);

    // More transitions than gaps is refused.
    const tooMany = await a.call('POST', '/api/photo-videos', { photoIds: ids, songId: song.id, transitions: Array(8).fill('cut') });
    assert.equal(tooMany.status, 400);

    const body = { photoIds: ids, songId: song.id, length: 'full', transitions: ['fade', 'flash'], font: 'serif', textColor: 'sky', dedication: { to: 'Maa', from: 'Kirtika', message: 'For every evening' } };
    const v = (await a.call('POST', '/api/photo-videos', body)).json;
    await ctx.photoVideos!.idle();
    const done = (await a.call('GET', `/api/photo-videos/${v.id}`)).json;
    assert.equal(done.status, 'done', done.error);

    const out = join(dir, 'out.mp4');
    writeFileSync(out, (await ctx.storage.get(ctx.storage.keyForUrl(done.url)!))!.bytes);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', out]).toString());
    assert.ok(Math.abs(Number(probe.format.duration) - done.durationMs / 1000) < 0.3, `${probe.format.duration} vs ${done.durationMs}`);

    // A frame near the start (the dark photo): only the dedication's words are light in the top strip.
    const frame = join(dir, 'frame.png');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '1.5', '-i', out, '-frames:v', '1', '-vf', 'crop=1080:300:0:150,format=gray', '-f', 'rawvideo', frame]);
    const gray = readFileSync(frame);
    let light = 0;
    for (const v of gray) if (v > 200) light++;
    assert.ok(light > 1000, `${light} light pixels where the dedication is`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A ready song with a stored music file: lines of [section, text, startMs, endMs], timed word by word (even split). */
async function readySong(ctx: Awaited<ReturnType<typeof setup>>, userId: string, wav: string, durationMs: number, lines: [LyricLine['section'], string, number, number][]): Promise<Song> {
  const full = await ctx.storage.put(`songs/${userId}/full.wav`, readFileSync(wav), 'audio/wav');
  const base = structuredClone(mockSongs[0]);
  const song: Song = {
    ...base,
    id: `song-${durationMs}`,
    title: 'दिल की बातें',
    status: 'ready',
    durationMs,
    audio: { full },
    lines: lines.map(([section, text, startMs, endMs], i) => {
      const n = text.split(' ').length;
      const step = (endMs - startMs) / n;
      const words = Array.from({ length: n }, (_, k) => ({ startMs: Math.round(startMs + k * step), endMs: Math.round(startMs + (k + 1) * step) }));
      return { ...base.lines[0], id: `l${i}`, section, text, startMs, endMs, notes: [], words };
    }),
  };
  await ctx.repo.saveSong(userId, song);
  return song;
}

test('the plan says which photo shows when, on which part, before anything is made', async () => {
  const ctx = await setup({ ffmpeg: async () => '' });
  const a = await ctx.signUp('a@example.test');
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await a.upload(png(100, 100))).json.id);

  // Without a song: a few seconds each, in the order asked, in silence.
  const plain = (await a.call('POST', '/api/photo-videos/plan', { photoIds: ids })).json;
  assert.equal(plain.withMusic, false);
  assert.deepEqual(plain.segments.map((s: any) => [s.photoId, s.startMs, s.endMs, s.label]), ids.map((id, i) => [id, i * 3500, (i + 1) * 3500, '']));

  const dir = mkdtempSync(join(tmpdir(), 'photos-plan-'));
  try {
    const wav = join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '1', wav]);
    const song = await readySong(ctx, a.id, wav, 60_000, [
      ['verse', 'one two three', 6000, 14_000],
      ['verse', 'four five six', 14_500, 22_000],
      ['chorus', 'la la la', 22_500, 32_000],
      ['verse', 'seven eight', 40_000, 50_000],
      ['chorus', 'la la la', 50_500, 58_000],
    ]);
    // The whole song: back to back from 0 to its end, each photo opening on a part of it.
    const full = (await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, songId: song.id, length: 'full' })).json;
    assert.equal(full.withMusic, true);
    assert.equal(full.startMs, 0);
    assert.equal(full.durationMs, 60_000);
    assert.deepEqual(full.segments.map((s: any) => s.photoId), ids);
    assert.equal(full.segments[0].startMs, 0);
    assert.equal(full.segments.at(-1).endMs, 60_000);
    full.segments.slice(1).forEach((s: any, i: number) => assert.equal(s.startMs, full.segments[i].endMs));
    assert.deepEqual(full.segments.map((s: any) => s.label), ['Verse 1', 'Chorus', 'Verse 2']); // 6 s of intro, then 16 s of the first verse
    // The clip: from just before the first chorus.
    const clip = (await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, songId: song.id })).json;
    assert.equal(clip.startMs, 22_000);
    assert.equal(clip.segments[0].label, 'Chorus');
    assert.ok(clip.durationMs <= 30_000);
    // A part the person picked.
    const custom = (await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, songId: song.id, length: 'custom', range: { startMs: 14_000, endMs: 40_000 } })).json;
    assert.deepEqual([custom.startMs, custom.durationMs], [14_000, 26_000]);
    assert.equal(custom.segments.at(-1).endMs, 26_000);
    assert.equal((await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, songId: song.id, length: 'custom' })).status, 400);
    assert.equal((await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, songId: song.id, length: 'custom', range: { startMs: 9000, endMs: 9000 } })).status, 400);
    // Groups: the first photo opens over the 6 s intro and comes back once in the story; the last closes.
    const four = [...ids, (await a.upload(png(100, 100))).json.id];
    const groups = { photoIds: four, songId: song.id, length: 'full', opening: [four[0]], closing: [four[3]], returns: 1 };
    const grouped = (await a.call('POST', '/api/photo-videos/plan', groups)).json;
    assert.deepEqual(
      grouped.segments.map((s: any) => [s.photoId, s.group, !!s.again]),
      [[four[0], 'opening', false], [four[1], 'story', false], [four[0], 'opening', true], [four[2], 'story', false], [four[3], 'closing', false]],
    );
    assert.equal(grouped.segments[0].endMs, 6000);
    // One transition per gap between turns: 4 here, 5 is too many.
    assert.equal((await a.call('POST', '/api/photo-videos/plan', { ...groups, transitions: ['cut', 'fade', 'flash', 'cut'] })).status, 200);
    assert.equal((await a.call('POST', '/api/photo-videos/plan', { ...groups, transitions: ['cut', 'fade', 'flash', 'cut', 'fade'] })).status, 400);
    assert.equal((await a.call('POST', '/api/photo-videos/plan', { ...groups, returns: 3 })).status, 400);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  assert.equal((await a.call('POST', '/api/photo-videos/plan', { photoIds: ids, length: 'all' })).status, 400);
  const b = await ctx.signUp('b@example.test');
  assert.equal((await b.call('POST', '/api/photo-videos/plan', { photoIds: ids })).status, 404);
  assert.equal((await ctx.call('POST', '/api/photo-videos/plan', { photoIds: ids })).status, 403);
});

test('with the real ffmpeg: a photo touched up for its video can be seen first', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'photos-touchup-'));
  try {
    const ctx = await setup({ ffmpeg: ffmpegTool() });
    const a = await ctx.signUp('a@example.test');
    // A dark photo with black bars above and below, as a phone screenshot of a wide photo has.
    const path = join(dir, 'barred.jpg');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1200x900,eq=brightness=-0.25', '-vf', 'pad=1200:1600:0:350:black', '-frames:v', '1', path]);
    const photo = (await a.upload(readFileSync(path), 'image/jpeg')).json;

    const res = await ctx.app.request(`/api/photos/${photo.id}/touch-up`, { headers: a.headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
    const info = imageInfo(new Uint8Array(await res.arrayBuffer()));
    assert.equal(info?.type, 'jpeg');
    // The bars are gone (a 4:3 photo again), the longer side at most 900.
    assert.equal(info!.width, 900);
    assert.ok(Math.abs(info!.height - 675) <= 12, String(info!.height));

    const b = await ctx.signUp('b@example.test');
    assert.equal((await ctx.app.request(`/api/photos/${photo.id}/touch-up`, { headers: b.headers })).status, 404);
    assert.equal((await ctx.app.request('/api/photos/not-an-id/touch-up', { headers: a.headers })).status, 404);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The frame at `s` seconds as RGB, and a count of the pixels in a box that pass a test. */
function frameAt(video: string, s: number) {
  const rgb = execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', String(s), '-i', video, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 << 20 });
  return (y0: number, y1: number, ok: (r: number, g: number, b: number) => boolean) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < 1080; x++) {
      const k = (y * 1080 + x) * 3;
      if (ok(rgb[k], rgb[k + 1], rgb[k + 2])) n++;
    }
    return n;
  };
}
const gold = (r: number, g: number, b: number) => r > 200 && g > 150 && g < 235 && b < 170 && r - b > 60;
const white = (r: number, g: number, b: number) => r > 235 && g > 235 && b > 235;

test('with the real ffmpeg: the whole song, with its title, its words turning gold and bars in the music', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'photos-full-'));
  try {
    const ctx = await setup({ ffmpeg: ffmpegTool() });
    const a = await ctx.signUp('a@example.test');
    const ids = [];
    for (const [i, c] of ['navy', 'teal', 'purple', 'darkgreen'].entries()) ids.push((await a.upload(jpeg(dir, `${i}.jpg`, c, '1200x1600'), 'image/jpeg')).json.id);
    // Music with every pitch in it, so the bars have something to show.
    const wav = join(dir, 'song.wav');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:r=44100:a=0.3', '-t', '40', '-ac', '2', wav]);
    const song = await readySong(ctx, a.id, wav, 40_000, [
      ['verse', 'दिल को समझने के लिए', 5000, 9000],
      ['verse', 'hold me close tonight', 9500, 14_000],
      ['chorus', 'la la la la', 15_000, 24_000],
      // 24 s to 31 s: music only.
      ['chorus', 'la la la la', 31_000, 36_000],
    ]);

    const v = (await a.call('POST', '/api/photo-videos', { photoIds: ids, songId: song.id, length: 'full' })).json;
    await ctx.photoVideos!.idle();
    const done = (await a.call('GET', `/api/photo-videos/${v.id}`)).json;
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.durationMs, 40_000);
    const out = join(dir, 'out.mp4');
    writeFileSync(out, (await ctx.storage.get(ctx.storage.keyForUrl(done.url)!))!.bytes);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-of', 'json', out]).toString());
    assert.ok(Math.abs(Number(probe.format.duration) - 40) < 0.3, probe.format.duration);

    const middle = [700, 1000] as const;
    const band = [1380, 1740] as const;
    // The title, a little above the middle, at the start and again at the end (none in between).
    assert.ok(frameAt(out, 2)(...middle, gold) > 2000);
    assert.equal(frameAt(out, 20)(...middle, gold), 0);
    assert.ok(frameAt(out, 37.5)(...middle, gold) > 2000);
    // "hold me close tonight", two words in: some gold, some white.
    const sung = frameAt(out, 12)(...band, gold);
    const unsung = frameAt(out, 12)(...band, white);
    assert.ok(sung > 300 && unsung > 300, `${sung} gold, ${unsung} white`);
    // In the music-only gap: bars, no words.
    assert.ok(frameAt(out, 27.5)(1660, 1800, gold) > 300);
    assert.equal(frameAt(out, 27.5)(1380, 1640, white), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a dedication video plays the combined track (not the song URL), whole, framed, with the credit; without the mixer it is a 503', async () => {
  const seen: string[][] = [];
  const framedStills: string[][] = [];
  const ffmpeg: Ffmpeg = async (args) => {
    if (args.at(-1)?.includes('framed-')) framedStills.push(args);
    if (!isVideo(args)) return '';
    seen.push(args);
    writeFileSync(args.at(-1)!, 'mp4');
    return '';
  };
  const ctx = await setup({ ffmpeg });
  const a = await ctx.signUp('a@example.test');
  const ids = [(await a.upload(png(100, 100))).json.id, (await a.upload(png(100, 100))).json.id];
  const song: Song = { ...structuredClone(mockSongs[0]), id: 'ded-song', status: 'ready', durationMs: 90_000, audio: { full: 'http://localhost/api/media/gone.mp3' } };
  await ctx.repo.saveSong(a.id, song);
  const input = { photoIds: ids, songId: song.id, length: 'clip' as const, dedicationId: 'd1', frame: 'framed' as const, credit: ['Creativity - Pankaj', 'Aashita.ai (Authentic Intelligence)'] };

  const bare = new PhotoVideoMaker({ repo: ctx.repo, storage: ctx.storage, ffmpeg });
  await assert.rejects(bare.start(a.id, input), (e: any) => e.status === 503);

  const asked: string[] = [];
  const combined = { ...song, title: '', durationMs: 120_000, audio: { full: 'dedication://combined' } };
  const maker = new PhotoVideoMaker({
    repo: ctx.repo,
    storage: ctx.storage,
    ffmpeg,
    dedications: { combined: async (userId, id, s) => (asked.push(`${userId}:${id}:${s.id}`), { song: combined, audio: { bytes: new Uint8Array([1, 2, 3]), contentType: 'audio/mp4' } }) },
  });
  const v = await maker.start(a.id, input);
  await maker.idle();
  assert.deepEqual(asked, [`${a.id}:d1:ded-song`]);
  assert.equal((await maker.get(a.id, v.id)).status, 'done');
  assert.equal((await maker.get(a.id, v.id)).durationMs, 120_000);
  const args = seen.find((x) => x.at(-1)!.endsWith('video.mp4'))!;
  assert.ok(args.some((x) => x.endsWith('song.m4a')));
  const g = args[args.indexOf('-filter_complex') + 1];
  // Each photo was framed once, over its shaded backdrop; the picture is made from those turn by turn,
  // and the video reads the turns joined.
  assert.equal(framedStills.length, 2);
  assert.ok(framedStills.every((a) => a.join(' ').includes('boxblur=30:2') && a.some((x) => x.endsWith('shade.png'))));
  const pieces = seen.filter((x) => /piece-\d+\.mp4$/.test(x.at(-1)!));
  for (const n of [0, 1]) assert.ok(pieces.some((p) => p.some((x) => x.endsWith(`framed-${n}.jpg`))), `no turn of photo ${n}`);
  assert.ok(args.some((x) => x.endsWith('picture.ffconcat')));
  assert.doesNotMatch(g, /boxblur/);
  assert.match(g, /\[credit\]overlay=0:0:enable='gte\(t,115\)'/);
});
