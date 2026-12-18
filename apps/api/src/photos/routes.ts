/**
 * /api/photos: photos added to an idea, each described by the AI so the lyrics or shayari can draw on it.
 * /api/photo-videos: 9:16 slideshow videos made from them (videos.ts), and /plan for what one would be.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env } from '../app.ts';
import type { AiService } from '../ai/service.ts';
import { cleanIdea, cleanPhotoNote, REWRITE_MAX } from '../ai/service.ts';
import { HttpError, notFound } from '../errors.ts';
import { GUEST_USER_ID } from '../repo.ts';
import type { Repo } from '../repo.ts';
import { MakePhotoVideoBodySchema, PhotoIdSchema, UpdatePhotoBodySchema, WriteFromPhotosBodySchema } from '../schemas.ts';
import { cleanTakenAt, exifTakenAt, PHOTO_LIMITS, photoTakenAt } from '../shared.ts';
import type { Photo } from '../shared.ts';
import type { AudioStorage, PutOptions } from '../storage/storage.ts';
import { baseContentType } from '../storage/storage.ts';
import { IMAGE_EXT, IMAGE_MIME, imageInfo } from './image.ts';
import type { PhotoVideoMaker } from './videos.ts';
import { clipKey } from './keys.ts';

/** The most photos one person keeps (each idea takes up to PHOTO_LIMITS.perIdea). */
export const MAX_PHOTOS_PER_USER = 200;
/** Photos one person can add in an hour: each one is an AI call. */
const PHOTOS_PER_HOUR = 60;
/** Ideas one person can have written from photos in an hour. */
const WRITES_PER_HOUR = 40;
const PHOTO_TYPES = new Set(Object.values(IMAGE_MIME));

export interface PhotoRoutesDeps {
  repo: Repo;
  ai: AiService;
  storage: AudioStorage;
  videos?: PhotoVideoMaker;
  /** storage.put with the API's storage errors (full, failed) as HTTP errors. */
  store: (key: string, bytes: Uint8Array, type: string, opts: PutOptions) => Promise<string>;
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
}

/** The photo file behind a URL this storage issued, if it is one of the photos. */
const photoKey = (storage: AudioStorage, url: string) => {
  const key = storage.keyForUrl(url);
  return key?.startsWith('photos/') ? key : undefined;
};

export function photoRoutes(deps: PhotoRoutesDeps) {
  const { repo, ai, storage } = deps;
  const uid = (c: Context<Env>) => c.get('userId');
  // Everyone without a token shares the guest account, so a photo there would be anyone's.
  const signedIn = (c: Context<Env>) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to add photos.');
  };

  const maker = () => {
    if (!deps.videos) throw new HttpError(503, 'video_unavailable', 'Videos cannot be made on this server.');
    return deps.videos;
  };

  const photos = new Hono<Env>();

  photos.get('/', async (c) => {
    signedIn(c);
    return c.json(await repo.listPhotos(uid(c)));
  });

  // The photo as raw bytes (image/jpeg, image/png or image/webp). The web app sends a JPEG scaled down
  // to PHOTO_LIMITS.uploadSide; what the file really is comes from its own header. Scaling drops the
  // camera's record, so the web app sends the date from it as ?takenAt= (photo-age.ts); a file sent as it
  // is still has its record.
  photos.post('/', async (c) => {
    signedIn(c);
    const type = baseContentType(c.req.header('Content-Type'));
    if (!PHOTO_TYPES.has(type as never)) throw new HttpError(415, 'unsupported_media_type', 'Add a photo (JPEG, PNG or WebP).');
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!bytes.byteLength) throw new HttpError(400, 'bad_image', 'The photo is empty.');
    if (bytes.byteLength > PHOTO_LIMITS.maxBytes) throw new HttpError(413, 'too_large', `The photo is larger than ${PHOTO_LIMITS.maxBytes / 1024 / 1024} MB.`);
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(400, 'bad_image', "That file isn't a photo we can read. Use a JPEG, PNG or WebP.");
    if (Math.max(info.width, info.height) > PHOTO_LIMITS.maxSide) throw new HttpError(400, 'bad_image', `The photo is too big. At most ${PHOTO_LIMITS.maxSide} pixels on a side.`);
    if ((await repo.countPhotos(uid(c))) >= MAX_PHOTOS_PER_USER) {
      throw new HttpError(409, 'too_many_photos', `You have ${MAX_PHOTOS_PER_USER} photos, the most we keep. Delete some you no longer need.`);
    }
    const used = await repo.countUse(`photo:${createHash('sha256').update(uid(c)).digest('hex')}`, 3_600_000);
    if (used > PHOTOS_PER_HOUR) throw new HttpError(429, 'too_many_requests', 'You added a lot of photos in the last hour. Please try again a little later.');

    const id = randomUUID();
    const url = await deps.store(`photos/${id}.${IMAGE_EXT[info.type]}`, bytes, IMAGE_MIME[info.type], { userId: uid(c) });
    // Without an AI, or when it can't say, the photo is kept with no description, dated by the camera alone.
    const look = await ai.describePhoto({ mediaType: IMAGE_MIME[info.type], base64: Buffer.from(bytes).toString('base64') });
    const taken = photoTakenAt(cleanTakenAt(c.req.query('takenAt')) ?? exifTakenAt(bytes), look?.takenYear);
    const photo: Photo = { id, url, width: info.width, height: info.height, description: look?.description ?? '', createdAt: new Date().toISOString(), ...taken };
    await repo.savePhoto(uid(c), photo);
    return c.json(photo, 201);
  });

  // The idea for a song or a shayari, written by the AI from these photos (to go in the idea box).
  photos.post('/write', async (c) => {
    signedIn(c);
    const input = WriteFromPhotosBodySchema.parse(await jsonBody(c));
    const found = await repo.getPhotos(uid(c), input.photoIds);
    const list = input.photoIds.map((id) => found.find((p) => p.id === id)).filter((p): p is Photo => !!p);
    if (!list.length) throw new HttpError(404, 'not_found', 'These photos were deleted. Add them again.');
    const used = await repo.countUse(`photo-write:${createHash('sha256').update(uid(c)).digest('hex')}`, 3_600_000);
    if (used > WRITES_PER_HOUR) throw new HttpError(429, 'too_many_requests', 'You asked for a lot of ideas in the last hour. Please try again a little later.');
    const images = [];
    for (const p of list) {
      const key = photoKey(storage, p.url);
      const file = key ? await storage.get(key) : undefined;
      const type = file && baseContentType(file.contentType);
      if (file && PHOTO_TYPES.has(type as never)) images.push({ mediaType: type as (typeof IMAGE_MIME)[keyof typeof IMAGE_MIME], base64: Buffer.from(file.bytes).toString('base64') });
    }
    if (!images.length) throw new HttpError(404, 'not_found', "These photos couldn't be read. Add them again.");
    const rewrite = !!(input.rewrite && input.text?.trim());
    const text = cleanIdea(await ai.writeFromPhotos({ images, what: input.for, text: input.text, language: input.language, rewrite }), rewrite ? REWRITE_MAX : undefined);
    // A box of one paragraph stays one paragraph in the new language.
    return c.json({ text: rewrite && !input.text!.trim().includes('\n') ? text.replace(/\s*\n\s*/g, ' ') : text });
  });

  // The description, as the person edited it; empty to leave the photo out of the idea's words.
  photos.patch('/:id', async (c) => {
    signedIn(c);
    // Not an id the server could have made: no such photo (not a 400, like any other unknown id).
    const id = PhotoIdSchema.safeParse(c.req.param('id'));
    const { description } = UpdatePhotoBodySchema.parse(await jsonBody(c));
    const photo = id.success ? await repo.setPhotoDescription(uid(c), id.data, cleanPhotoNote(description)) : undefined;
    if (!photo) throw notFound('Photo', c.req.param('id'));
    return c.json(photo);
  });

  // How the photo will look in a video once touched up (or as it is, when it needs nothing).
  photos.get('/:id/touch-up', async (c) => {
    signedIn(c);
    const id = PhotoIdSchema.safeParse(c.req.param('id'));
    const [photo] = id.success ? await repo.getPhotos(uid(c), [id.data]) : [];
    if (!photo) throw notFound('Photo', c.req.param('id'));
    const jpeg = await maker().touchUp(photo);
    return c.body(jpeg as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' });
  });

  // A song made with the photo keeps showing it, so then only the row goes and the file stays.
  photos.delete('/:id', async (c) => {
    signedIn(c);
    const id = PhotoIdSchema.safeParse(c.req.param('id'));
    if (!id.success) return c.body(null, 204);
    const [photo] = await repo.getPhotos(uid(c), [id.data]);
    if (!photo) return c.body(null, 204);
    const inSong = await repo.photoInSong(uid(c), photo.id);
    await repo.deletePhoto(uid(c), photo.id);
    const key = photoKey(storage, photo.url);
    if (key && !inSong) await storage.delete(key).catch((err) => console.warn(`[photos] could not delete ${key}:`, err instanceof Error ? err.message : err));
    // Its AI clip (videos.ts) goes with it, unless a song still shows the photo.
    if (!inSong) await storage.delete(clipKey(photo.id)).catch(() => {});
    return c.body(null, 204);
  });

  const videos = new Hono<Env>();

  videos.get('/', async (c) => {
    signedIn(c);
    return c.json(await maker().list(uid(c), c.req.query('songId') || undefined));
  });

  videos.post('/', async (c) => {
    signedIn(c);
    const input = MakePhotoVideoBodySchema.parse(await jsonBody(c));
    return c.json(await maker().start(uid(c), input), 202);
  });

  // What the video would be, before making it: which photo shows when, and on which part of the song.
  videos.post('/plan', async (c) => {
    signedIn(c);
    const input = MakePhotoVideoBodySchema.parse(await jsonBody(c));
    return c.json(await maker().plan(uid(c), input));
  });

  videos.get('/:id', async (c) => {
    signedIn(c);
    return c.json(await maker().get(uid(c), c.req.param('id')));
  });

  videos.delete('/:id', async (c) => {
    signedIn(c);
    await maker().remove(uid(c), c.req.param('id'));
    return c.body(null, 204);
  });

  return { photos, videos };
}

/** The photo files a user's rows lead to (their photos and the songs made with them), for deleting the account. */
export async function userPhotoKeys(repo: Repo, storage: AudioStorage, userId: string): Promise<string[]> {
  const urls = [
    ...(await repo.listPhotos(userId, 100_000)).map((p) => p.url),
    ...(await repo.listSongs(userId)).flatMap((s) => s.photos?.list.map((p) => p.url) ?? []),
  ];
  const keys = urls.map((u) => photoKey(storage, u)).filter((k): k is string => !!k);
  // Each photo's AI clip, if it has one (deleting a key that isn't there is fine).
  const clips = keys.map((k) => clipKey(k.slice('photos/'.length).replace(/\.[a-z]+$/, '')));
  return [...new Set([...keys, ...clips])];
}
