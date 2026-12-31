/**
 * /api/dedications: "For someone", a spoken shayari for one person and a song for them, in one video.
 * No Skia here (see commit fe2c39c): the video maker comes in through `videos`, a structural type.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env } from '../app.ts';
import type { AiService } from '../ai/service.ts';
import { HttpError, notFound } from '../errors.ts';
import { GUEST_USER_ID } from '../repo.ts';
import type { Repo } from '../repo.ts';
import { DedicationIdSchema, DedicationTributeBodySchema, DedicationVideoBodySchema, ReadPersonBodySchema, ReciteDedicationBodySchema, SaveDedicationBodySchema } from '../schemas.ts';
import { creditLines, OPENING_SPOKEN_MS, PHOTO_LIMITS, tributeKey } from '../shared.ts';
import type { Dedication, MakePhotoVideoInput, PhotoVideo, ReadPersonResult, RecitedPart, Recitation } from '../shared.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { gapsToFit, joinRecitation, reciteAll, spokenLanguage } from './recite.ts';
import type { Reciter } from './recite.ts';

export interface DedicationRoutesDeps {
  repo: Repo;
  ai: AiService;
  storage: AudioStorage;
  /** Speaks the tribute. Unset: POST /:id/recite answers 503. */
  reciter?: Reciter;
  /** The photo video maker, passed in by index.ts so this module stays free of Skia. */
  videos?: { start(userId: string, input: MakePhotoVideoInput): Promise<PhotoVideo> };
  now: () => Date;
}


async function jsonOrEmpty(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
}

export function dedicationRoutes(deps: DedicationRoutesDeps) {
  const { repo, ai, storage } = deps;
  const uid = (c: Context<Env>) => c.get('userId');
  const r = new Hono<Env>();

  // Everyone without a token shares the guest account, so a dedication there would be anyone's.
  r.use('*', async (c, next) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to make a shayari and song for someone.');
    return next();
  });

  const idOf = (c: Context<Env>) => {
    const id = DedicationIdSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Dedication', c.req.param('id') ?? '');
    return id.data;
  };
  const load = async (c: Context<Env>) => {
    const id = idOf(c);
    const d = await repo.getDedication(uid(c), id);
    if (!d) throw notFound('Dedication', id);
    return d;
  };
  const keysOf = (rec: Recitation | null | undefined) =>
    [rec?.opening.url, rec?.closing?.url].flatMap((url) => {
      const key = url ? storage.keyForUrl(url) : undefined;
      return key ? [key] : [];
    });
  const dropKeys = async (keys: string[]) => {
    for (const key of keys) {
      await storage.delete(key).catch((err) => console.warn(`[dedication] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
  };

  // Who it is about, read from what was written about them: the form fills itself from it. Nothing is kept.
  r.post('/read', async (c) => {
    const { details } = ReadPersonBodySchema.parse(await jsonOrEmpty(c));
    return c.json({ reading: await ai.readPerson(details) } satisfies ReadPersonResult);
  });

  r.post('/tribute', async (c) => {
    const input = DedicationTributeBodySchema.parse(await jsonOrEmpty(c));
    const photos = input.photoIds.length ? await repo.getPhotos(uid(c), input.photoIds) : [];
    const photoNotes = photos.map((p) => p.description).filter(Boolean);
    return c.json({ takes: await ai.writeTribute({ person: input.person, count: input.count, photoNotes }) });
  });

  r.get('/', async (c) => c.json(await repo.listDedications(uid(c))));

  r.get('/:id', async (c) => c.json(await load(c)));

  // Creates or replaces it (the client makes the id).
  r.put('/:id', async (c) => {
    const id = idOf(c);
    const input = SaveDedicationBodySchema.parse(await jsonOrEmpty(c));
    if (input.songId && !(await repo.getSong(uid(c), input.songId))) throw notFound('Song', input.songId);
    const at = deps.now().toISOString();
    let dropped: Recitation | null = null;
    // Read and written under one lock: a recite or video save running at the same time is not overwritten.
    const saved = await repo.updateDedication(uid(c), id, (stored) => {
      // A changed tribute makes the stored recitation old: it is dropped, so the video never speaks old words.
      const current = stored?.recitation && input.tribute && stored.recitation.tributeKey === tributeKey(input.tribute) ? stored.recitation : null;
      dropped = stored?.recitation && !current ? stored.recitation : null;
      return {
        id,
        person: input.person,
        photoIds: input.photoIds,
        tribute: input.tribute,
        songId: input.songId ?? null,
        recitation: current,
        videoId: stored?.videoId ?? null,
        credit: input.credit,
        createdAt: stored?.createdAt ?? at,
        updatedAt: at,
      };
    });
    if (!saved) throw new HttpError(500, 'save_failed', 'The dedication could not be saved.');
    // Only after the row is saved: a failed save leaves the old recitation playable.
    await dropKeys(keysOf(dropped));
    return c.json(saved);
  });

  r.post('/:id/recite', async (c) => {
    const { voice } = ReciteDedicationBodySchema.parse(await jsonOrEmpty(c));
    const d = await load(c);
    if (!d.tribute) throw new HttpError(409, 'tribute_missing', 'Choose or write the shayari first.');
    if (!deps.reciter) throw new HttpError(503, 'recite_unavailable', 'Reciting is not set up on this server yet.');
    const { reciter } = deps;
    const tribute = d.tribute;
    // Both are spoken before anything is stored, so a failure leaves nothing half-saved.
    // `targetMs`: the pauses are fitted to it (the shayari before the song), else they are the usual ones.
    const spoken = async (lines: string[], targetMs?: number) => {
      try {
        const clips = await reciteAll(reciter, lines, { voice, language: spokenLanguage([...tribute.opening, ...tribute.closing], d.person.language) });
        return joinRecitation(clips, lines, targetMs ? gapsToFit(clips, targetMs) : undefined);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, 'recite_failed', 'The voice could not speak the shayari. Please try again.');
      }
    };
    // Only the lines before the song are spoken.
    const opening = await spoken(tribute.opening, OPENING_SPOKEN_MS);
    const closing = null as typeof opening | null;
    const spokenKey = tributeKey(tribute);
    // A fresh key per recitation: the files are served with an immutable cache, so a re-recite must not reuse a key.
    const stamp = Date.now().toString(36);
    const prefix = `dedications/${uid(c)}/${d.id}`;
    const newKeys: string[] = [];
    const store = async (name: string, j: NonNullable<typeof opening>, replaces: string | undefined): Promise<RecitedPart> => {
      const key = `${prefix}/${name}-${stamp}.wav`;
      newKeys.push(key);
      return { url: await storage.put(key, j.wav, 'audio/wav', { userId: uid(c), replaces }), durationMs: j.durationMs, lines: j.lines };
    };
    const [oldOpening, oldClosing] = keysOf(d.recitation);
    let replaced: Recitation | null = null;
    let saved: Dedication;
    try {
      const recitation: Recitation = {
        voice,
        opening: await store('opening', opening, d.recitation?.opening.url ? oldOpening : undefined),
        closing: closing ? await store('closing', closing, d.recitation?.closing?.url ? oldClosing : undefined) : null,
        tributeKey: spokenKey,
      };
      // The speaking took seconds: merge into the row as it is now (under a lock), so a songId or edit saved meanwhile is kept.
      const result = await repo.updateDedication(uid(c), d.id, (fresh) => {
        if (!fresh) throw notFound('Dedication', d.id);
        if (!fresh.tribute || tributeKey(fresh.tribute) !== spokenKey) {
          throw new HttpError(409, 'tribute_changed', 'The shayari was changed while it was being spoken. Recite it again.');
        }
        replaced = fresh.recitation;
        return { ...fresh, recitation, updatedAt: deps.now().toISOString() };
      });
      if (!result) throw notFound('Dedication', d.id);
      saved = result;
    } catch (err) {
      await dropKeys(newKeys);
      throw err;
    }
    await dropKeys(keysOf(replaced).filter((k) => !newKeys.includes(k)));
    return c.json(saved);
  });

  r.post('/:id/video', async (c) => {
    const opts = DedicationVideoBodySchema.parse(await jsonOrEmpty(c));
    const d = await load(c);
    if (!deps.videos) throw new HttpError(503, 'video_unavailable', 'Videos cannot be made on this server.');
    if (!d.tribute) throw new HttpError(409, 'tribute_missing', 'Choose or write the shayari first.');
    // The queued run turns any error into the video's failure text, so these are answered here, before it starts.
    if (!d.recitation || d.recitation.tributeKey !== tributeKey(d.tribute)) {
      throw new HttpError(409, 'recitation_missing', 'Recite the shayari first (it was changed after it was spoken).');
    }
    if (d.photoIds.length < PHOTO_LIMITS.videoMin) {
      throw new HttpError(409, 'photos_missing', PHOTO_LIMITS.videoMin === 1 ? 'Add a photo first.' : `Add at least ${PHOTO_LIMITS.videoMin} photos first.`);
    }
    const song = d.songId ? await repo.getSong(uid(c), d.songId) : undefined;
    if (!song || song.status !== 'ready' || !song.audio?.full) {
      throw new HttpError(409, 'song_not_ready', 'The song is not ready yet. Make the video once it is.');
    }
    const video = await deps.videos.start(uid(c), {
      photoIds: d.photoIds,
      songId: song.id,
      dedicationId: d.id,
      length: 'full',
      frame: opts.frame,
      font: opts.font,
      textColor: opts.textColor,
      dedication: { headline: d.tribute.headline },
      credit: creditLines(d.credit),
      lyrics: true,
      returns: 1,
    });
    // Merge into the row as it is now (the person may have saved meanwhile).
    await repo.updateDedication(uid(c), d.id, (fresh) => (fresh ? { ...fresh, videoId: video.id, updatedAt: deps.now().toISOString() } : undefined));
    return c.json(video, 202);
  });

  // The song and the video stay: they are the person's own.
  r.delete('/:id', async (c) => {
    const id = idOf(c);
    const stored = await repo.getDedication(uid(c), id);
    if (await repo.deleteDedication(uid(c), id)) await dropKeys(keysOf(stored?.recitation));
    return c.body(null, 204);
  });

  return r;
}
