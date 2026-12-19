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
import { DedicationIdSchema, DedicationTributeBodySchema, DedicationVideoBodySchema, ReciteDedicationBodySchema, SaveDedicationBodySchema } from '../schemas.ts';
import { creditLines, tributeKey } from '../shared.ts';
import type { Dedication, MakePhotoVideoInput, PhotoVideo, RecitedPart } from '../shared.ts';
import type { AudioStorage } from '../storage/storage.ts';
import { joinRecitation, reciteAll } from './recite.ts';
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

const openingKey = (id: string) => `dedications/${id}/opening.wav`;
const closingKey = (id: string) => `dedications/${id}/closing.wav`;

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
  const dropFiles = async (id: string) => {
    for (const key of [openingKey(id), closingKey(id)]) {
      await storage.delete(key).catch((err) => console.warn(`[dedication] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
  };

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
    const stored = await repo.getDedication(uid(c), id);
    // A changed tribute makes the stored recitation old: it is dropped, so the video never speaks old words.
    const current = stored?.recitation && input.tribute && stored.recitation.tributeKey === tributeKey(input.tribute) ? stored.recitation : null;
    if (stored?.recitation && !current) await dropFiles(id);
    const at = deps.now().toISOString();
    const saved: Dedication = {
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
    await repo.saveDedication(uid(c), saved);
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
    const spoken = async (lines: string[]) => {
      try {
        return joinRecitation(await reciteAll(reciter, lines, { voice, language: d.person.language }), lines);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, 'recite_failed', 'The voice could not speak the shayari. Please try again.');
      }
    };
    const [opening, closing] = await Promise.all([spoken(tribute.opening), tribute.closing.length ? spoken(tribute.closing) : Promise.resolve(null)]);
    const stored = async (key: string, j: NonNullable<typeof opening>): Promise<RecitedPart> => ({ url: await storage.put(key, j.wav, 'audio/wav'), durationMs: j.durationMs, lines: j.lines });
    const saved: Dedication = {
      ...d,
      recitation: {
        voice,
        opening: await stored(openingKey(d.id), opening),
        closing: closing ? await stored(closingKey(d.id), closing) : null,
        tributeKey: tributeKey(tribute),
      },
      updatedAt: deps.now().toISOString(),
    };
    if (!closing) await storage.delete(closingKey(d.id)).catch(() => {});
    await repo.saveDedication(uid(c), saved);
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
    await repo.saveDedication(uid(c), { ...d, videoId: video.id, updatedAt: deps.now().toISOString() });
    return c.json(video, 202);
  });

  // The song and the video stay: they are the person's own.
  r.delete('/:id', async (c) => {
    const id = idOf(c);
    if (await repo.deleteDedication(uid(c), id)) await dropFiles(id);
    return c.body(null, 204);
  });

  return r;
}
