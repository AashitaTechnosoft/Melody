import { createHash, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { bestTranspose, buildLines, newSong, relayoutSong, scoreTake, transposeKey } from './shared.ts';
import type { CreateSongInput, Exercise, ProgressPoint, Song, VoiceProfile } from './shared.ts';
import type { Config } from './config.ts';
import { EmailTakenError, GUEST_USER_ID, sessionExpiry } from './repo.ts';
import type { Repo, StoredTake, User } from './repo.ts';
import { hashPassword, hashToken, newSessionToken, NO_PASSWORD_HASH, verifyPassword } from './auth.ts';
import type { JobRunner } from './jobs.ts';
import type { AiService, LyricsDraft } from './ai/service.ts';
import type { Transcriber } from './ai/transcribe.ts';
import { firstBlock } from './ai/service.ts';
import { collectTrickySpots } from './coach.ts';
import { HttpError, notFound } from './errors.ts';
import { analyzeVoice, NotEnoughVoiceError } from './voice.ts';
import { billingDay, billingInfo, effectiveCredits, IDEMPOTENCY_KEY, OutOfCreditsError, outOfCreditsError } from './billing.ts';
import { mockVariantUrls } from './music/mock.ts';
import { renderMockTrack } from './music/synth.ts';
import type { MockTrack } from './music/synth.ts';
import { AUDIO_TYPES, baseContentType, isValidKey, MEDIA_ROUTE_PREFIX, MemoryStorage, StorageFullError } from './storage/storage.ts';
import type { AudioStorage, PutOptions } from './storage/storage.ts';
import { songAudioPrefix } from './music/acestep.ts';
import { listSamples } from './music/style-samples.ts';
import { NoStoredAudioError, roundTempo, TEMPO_MAX, TEMPO_MIN, TRANSPOSE_RANGE } from './music/variants.ts';
import type { StemVariants } from './music/variants.ts';
import type { CatalogService } from './catalog/service.ts';
import { toolRoutes } from './tools/routes.ts';
import type { ToolRunner } from './tools/runner.ts';
import { listVoices } from './tools/voices.ts';
import {
  AudioVariantBodySchema,
  CatalogImportBodySchema,
  CatalogSearchQuerySchema,
  CoachPlanBodySchema,
  CreateTakeBodySchema,
  DraftSongBodySchema,
  ExercisePatchBodySchema,
  IdeaIdSchema,
  LoginBodySchema,
  RegenerateSectionBodySchema,
  SaveIdeaBodySchema,
  SaveVoiceProfileBodySchema,
  SignupBodySchema,
  SuggestLyricsBodySchema,
  UpdateSongBodySchema,
  VoiceAnalyzeBodySchema,
} from './schemas.ts';

export interface AppDeps {
  repo: Repo;
  ai: AiService;
  /** Speech to text. Unset: POST /api/transcribe answers 503. */
  transcribe?: Transcriber;
  jobs: JobRunner;
  config: Pick<Config, 'aiMode' | 'musicProvider'>;
  /** Music provider name for /health. */
  musicProviderName?: string;
  /** False: no real music backend, so generating answers 503 instead of making fake (beep) audio. Default: true. */
  musicReady?: boolean;
  /** Where uploaded take audio goes. Default: in-memory (tests). */
  storage?: AudioStorage;
  /** Upload limit for take audio. Default 20 MB. */
  maxAudioBytes?: number;
  /** Clock for billing days (tests move it). Default: real time. */
  now?: () => Date;
  /** Key / tempo variants of generated stems (needs the stem-split service). Unset: not offered. */
  stemVariants?: StemVariants;
  /** Studio tools (mastering, stems, …). Unset: the tool routes answer 503. */
  tools?: ToolRunner;
  /** Whether the stem service can also split drums, bass and other. Unset: it can't. */
  canSplitFour?: () => Promise<boolean>;
  /** Upload limit for the tools. Default 100 MB. */
  maxToolBytes?: number;
  /** Catalog search and import (yt-dlp + stem-split). Unset: the catalog routes answer 503. */
  catalog?: CatalogService;
  /**
   * Public servers: each visitor gets their own guest account (POST /api/auth/guest) with a copy of the
   * demo songs, and requests without a token are refused. Unset: no token means the one shared guest.
   */
  privateGuests?: { demoSongs: Song[]; audioFor: (song: Song) => Song['audio'] };
  /** The visitor's address, as the host reports it: limits sign-ins and new guests per address. Unset: no such limits. */
  clientIp?: (headers: Headers) => string | undefined;
  /** The most songs and takes one user can keep. Unset: no limit. */
  maxPerUser?: { songs: number; takes: number };
}

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
/** Reachable without a token on private-guest servers: signing in, and audio that players load by its unguessable URL. */
const OPEN_PATH = /^\/api\/(auth\/(signup|login|logout|guest)\/?$|audio\/mock\/|media\/)/;
const SIGNUP_PATH = /^\/api\/auth\/signup\/?$/;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
/** The largest saved Create form: far more than one idea needs, with all its lyrics. */
const MAX_IDEA_BYTES = 256 * 1024;
/** POST /api/coach/plan: many small objects cost far more memory parsed than sent, and a real plan request is small. */
const MAX_PLAN_BODY_BYTES = 512 * 1024;
const COACH_PLAN_PATH = /^\/api\/coach\/plan\/?$/;
const DEFAULT_MAX_AUDIO_BYTES = 20 * 1024 * 1024;
/** A whole song as WAV: 9 minutes at CD quality. */
const DEFAULT_MAX_TOOL_BYTES = 100 * 1024 * 1024;
/** PUT/POST /api/takes/:id/audio gets its own (larger) body limit. */
const TAKE_AUDIO_PATH = /^\/api\/takes\/[^/]+\/audio\/?$/;
/** PUT/POST /api/profile/voice/consent-audio: same limit as take audio. */
const CONSENT_AUDIO_PATH = /^\/api\/profile\/voice\/consent-audio\/?$/;
/** POST /api/tools/uploads: a whole song, so larger than a recording. */
const TOOL_UPLOAD_PATH = /^\/api\/tools\/uploads\/?$/;
const isAudioUploadPath = (path: string) => TAKE_AUDIO_PATH.test(path) || CONSENT_AUDIO_PATH.test(path);

/** Parses a single `bytes=a-b` / `bytes=a-` / `bytes=-n` range. null = no/ignored range, 'invalid' = 416. */
function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header ?? '').trim());
  if (!m || (!m[1] && !m[2])) return null; // missing, multi-range or malformed: send the whole file
  let start: number;
  let end: number;
  if (!m[1]) {
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
  return schema.parse(raw);
}

function melodyRange(song: Song): { low: number; high: number } | undefined {
  const midis = song.lines.flatMap((l) => l.notes.map((n) => n.midi));
  return midis.length ? { low: Math.min(...midis), high: Math.max(...midis) } : undefined;
}

/** Song from the AI draft: shared newSong() supplies bpm/cover/etc., buildLines() the timings and melody. */
export function songFromDraft(input: CreateSongInput, draft: LyricsDraft, profile?: VoiceProfile): Song {
  const base = newSong(input);
  const id = `song-${randomUUID()}`;
  const lines = buildLines(id, draft.lines, base.bpm);
  const song = relayoutSong({ ...base, id, title: draft.title, lines });
  let key = draft.key ?? base.key;
  if (!draft.key && profile) {
    const r = melodyRange(song);
    if (r) key = transposeKey(base.key, bestTranspose(r.low, r.high, profile.comfortLowMidi, profile.comfortHighMidi));
  }
  return { ...song, key };
}

export type Env = { Variables: { userId: string; tokenHash?: string } };

/** Local calendar day, YYYY-MM-DD (the coach plan is per day). */
const today = () => new Date().toLocaleDateString('en-CA');

function bearer(c: Context): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization') ?? '');
  return m?.[1];
}

export function createApp(deps: AppDeps) {
  const { repo, ai, jobs } = deps;
  const storage: AudioStorage = deps.storage ?? new MemoryStorage(`http://localhost${MEDIA_ROUTE_PREFIX.replace(/\/$/, '')}`);
  const maxAudioBytes = deps.maxAudioBytes ?? DEFAULT_MAX_AUDIO_BYTES;
  const audioMb = Math.round((maxAudioBytes / 1024 / 1024) * 10) / 10;
  const maxToolBytes = deps.maxToolBytes ?? DEFAULT_MAX_TOOL_BYTES;
  const now = deps.now ?? (() => new Date());
  const app = new Hono<Env>();

  app.use(
    '*',
    cors({
      // Browsers on localhost (web dev server, Flutter web). Native apps send no Origin and aren't affected by CORS.
      origin: (origin) => (LOCAL_ORIGIN.test(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      exposeHeaders: ['Retry-After'],
      maxAge: 600,
    }),
  );
  const jsonLimit = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw new HttpError(413, 'payload_too_large', 'Request body is larger than 5 MB.');
    },
  });
  const audioLimit = bodyLimit({
    maxSize: maxAudioBytes,
    onError: () => {
      throw new HttpError(413, 'payload_too_large', `Recording is larger than ${audioMb} MB.`);
    },
  });
  const tooLarge = (what: string, bytes: number) => new HttpError(413, 'payload_too_large', `${what} is larger than ${Math.round((bytes / 1024 / 1024) * 10) / 10} MB.`);
  const toolLimit = bodyLimit({
    maxSize: maxToolBytes,
    onError: () => {
      throw tooLarge('The file', maxToolBytes);
    },
  });
  const planLimit = bodyLimit({
    maxSize: MAX_PLAN_BODY_BYTES,
    onError: () => {
      throw new HttpError(413, 'payload_too_large', 'Request body is larger than 512 KB.');
    },
  });
  app.use('/api/*', (c, next) =>
    (TOOL_UPLOAD_PATH.test(c.req.path) ? toolLimit : isAudioUploadPath(c.req.path) ? audioLimit : COACH_PLAN_PATH.test(c.req.path) ? planLimit : jsonLimit)(c, next),
  );

  app.onError((err, c) => {
    if (err instanceof z.ZodError) {
      return c.json(
        { error: { code: 'validation_error', message: 'Some fields are missing or invalid.', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } },
        400,
      );
    }
    if (err instanceof NotEnoughVoiceError) {
      return c.json({ error: { code: 'not_enough_voice', message: err.message } }, 422);
    }
    if (err instanceof HttpError) {
      for (const [k, v] of Object.entries(err.headers ?? {})) c.header(k, v);
      return c.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, err.status);
    }
    // Characters Postgres can't store (NUL).
    if (['22021', '22P05'].includes((err as { code?: string }).code ?? '')) {
      return c.json({ error: { code: 'validation_error', message: 'Some of that text contains characters we can’t store.' } }, 400);
    }
    console.error('[api] unhandled error', err);
    return c.json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: 'not_found', message: `No route for ${c.req.method} ${c.req.path}.` } }, 404));

  // Who is calling: a valid bearer token → its user; no token → the shared guest user.
  // A token that is unknown or expired is a 401 so clients drop it instead of silently becoming the guest.
  app.use('/api/*', async (c, next) => {
    const token = bearer(c);
    if (!token) {
      if (deps.privateGuests && !OPEN_PATH.test(c.req.path)) throw new HttpError(401, 'sign_in_required', 'Please sign in or continue as a guest.');
      c.set('userId', GUEST_USER_ID);
      return next();
    }
    const tokenHash = hashToken(token);
    const userId = await repo.userIdForSession(tokenHash);
    if (!userId) {
      // Creating an account needs no session, so a dead one must not get in the way.
      if (SIGNUP_PATH.test(c.req.path)) {
        c.set('userId', GUEST_USER_ID);
        return next();
      }
      throw new HttpError(401, 'invalid_token', 'Your session has expired. Please sign in again.');
    }
    c.set('userId', userId);
    c.set('tokenHash', tokenHash);
    return next();
  });

  const uid = (c: Context<Env>) => c.get('userId');

  const getSongOr404 = async (c: Context<Env>, id: string) => {
    const song = await repo.getSong(uid(c), id);
    if (!song) throw notFound('Song', id);
    return jobs.refresh(uid(c), song);
  };

  /** Best-effort removal of uploaded audio (only URLs this storage issued). */
  const deleteStoredAudio = async (urls: (string | undefined)[]) => {
    for (const url of urls) {
      const key = url ? storage.keyForUrl(url) : undefined;
      if (!key) continue;
      try {
        await storage.delete(key);
      } catch (err) {
        console.warn(`[storage] could not delete ${key}:`, err instanceof Error ? err.message : err);
      }
    }
  };

  /**
   * True when `url` is audio this storage issued for take `takeId` (uploaded through /api/takes/:id/audio).
   * POST /api/takes accepts any client-sent audioUrl, so without this check a take pointing at someone
   * else's recording would delete it when the song is deleted or the take's audio replaced.
   */
  const isOwnTakeAudio = (takeId: string, url: string | undefined): url is string =>
    !!url && !!storage.keyForUrl(url)?.startsWith(`takes/${takeId}-`);

  /** True when `url` is a consent recording this storage issued for `userId` (so it is theirs to delete). */
  const isOwnConsentAudio = (userId: string, url: string | undefined): url is string =>
    !!url && !!storage.keyForUrl(url)?.startsWith(`consent/${userId}-`);

  /**
   * Reads an audio upload: raw body with an audio/* Content-Type, or multipart/form-data with the file in
   * an `audio` (or `file`) field. Throws the 400/415/413 errors shared by every audio upload route.
   */
  const readAudioUpload = async (c: Context<Env>, maxBytes = maxAudioBytes): Promise<{ bytes: Uint8Array; type: string; ext: string }> => {
    const header = baseContentType(c.req.header('Content-Type'));
    let bytes: Uint8Array;
    let type: string;
    if (header === 'multipart/form-data') {
      let form: Record<string, unknown>;
      try {
        form = await c.req.parseBody();
      } catch {
        throw new HttpError(400, 'invalid_body', 'Could not read the uploaded form.');
      }
      const file = form.audio ?? form.file;
      if (!(file instanceof Blob)) throw new HttpError(400, 'validation_error', 'Attach the recording as an "audio" file field.', [{ path: 'audio', message: 'Required' }]);
      bytes = new Uint8Array(await file.arrayBuffer());
      type = baseContentType(file.type);
    } else {
      bytes = new Uint8Array(await c.req.arrayBuffer());
      type = header;
    }
    const ext = AUDIO_TYPES[type];
    if (!ext) throw new HttpError(415, 'unsupported_media_type', `Upload an audio file (webm, ogg, mp4/m4a, aac, mp3, wav or flac), not "${type || 'unknown'}".`);
    if (!bytes.byteLength) throw new HttpError(400, 'empty_audio', 'The recording is empty.');
    if (bytes.byteLength > maxBytes) throw tooLarge('Recording', maxBytes);
    return { bytes, type, ext };
  };

  /** storage.put, with storage failures as a 502 the client can retry. */
  const storeAudio = async (key: string, bytes: Uint8Array, type: string, opts: PutOptions) => {
    try {
      return await storage.put(key, bytes, type, opts);
    } catch (err) {
      if (err instanceof StorageFullError) {
        if (err.scope === 'user') throw new HttpError(413, 'storage_full', `Your recordings have used all ${Math.round(err.limitBytes / 1024 / 1024)} MB of your space. Delete a song you no longer need to make room.`);
        if (err.scope === 'day') throw new HttpError(429, 'upload_limit', 'You’ve saved a lot of recordings today. Your score is saved; new recordings can be kept again tomorrow.');
        console.error('[storage] full:', err.message);
        throw new HttpError(507, 'storage_full', 'SongMate has no room for new recordings right now. Your score is saved.');
      }
      console.error('[storage] upload failed:', err instanceof Error ? err.message : err);
      throw new HttpError(502, 'storage_error', 'Could not save the recording. Please try again.');
    }
  };

  const noVoiceProfile = () => new HttpError(409, 'no_voice_profile', 'Take the voice test first so your coach knows your range.');

  /** The user as clients see it: credits after today's top-up, no internal fields. */
  const publicUser = (user: User) => {
    const { creditsDay: _, ...rest } = user;
    return { ...rest, songCredits: effectiveCredits(user, billingDay(now())) };
  };

  const startSession = async (user: User) => {
    const { token, tokenHash } = newSessionToken();
    await repo.createSession(tokenHash, user.id, sessionExpiry());
    return { token, user: publicUser(user) };
  };

  /** At most `max` of `what` per hour from one address (IPv6: one network). */
  const limitPerAddress = async (c: Context<Env>, what: string, max: number) => {
    const ip = deps.clientIp?.(c.req.raw.headers);
    if (!ip) return;
    const net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
    const used = await repo.countUse(`${what}:${createHash('sha256').update(net).digest('hex')}`, 3_600_000);
    if (used > max) throw new HttpError(429, 'too_many_requests', 'Too many tries from your network. Please try again in an hour.');
  };

  const currentUser = async (c: Context<Env>) => {
    const user = await repo.getUser(uid(c));
    if (!user) throw new HttpError(401, 'invalid_token', 'Your session has expired. Please sign in again.');
    return user;
  };

  app.get('/health', (c) => c.json({ ok: true, aiMode: ai.mode, musicProvider: deps.musicProviderName ?? deps.config.musicProvider, time: new Date().toISOString() }));

  // ---------- auth & profile ----------

  app.post('/api/auth/signup', async (c) => {
    const b = await body(c, SignupBodySchema);
    await limitPerAddress(c, 'signup', 30);
    const account = { email: b.email, passwordHash: await hashPassword(b.password), displayName: b.displayName ?? b.email.split('@')[0] };
    try {
      // A visitor on their own guest account keeps it, with its songs and takes.
      const user = (c.get('tokenHash') && (await repo.upgradeGuest(uid(c), account))) || (await repo.createUser(account));
      return c.json(await startSession(user), 201);
    } catch (err) {
      if (err instanceof EmailTakenError) throw new HttpError(409, 'email_taken', err.message);
      throw err;
    }
  });

  app.post('/api/auth/login', async (c) => {
    const b = await body(c, LoginBodySchema);
    await limitPerAddress(c, 'login', 60);
    const found = await repo.getUserByEmail(b.email);
    // Same message for unknown email and wrong password, so accounts can't be probed.
    const matches = await verifyPassword(b.password, found?.passwordHash ?? NO_PASSWORD_HASH);
    if (!found || !matches) {
      throw new HttpError(401, 'invalid_credentials', 'That email and password don’t match.');
    }
    const { passwordHash: _, ...user } = found;
    return c.json(await startSession(user));
  });

  // A private guest account for this visitor (404 on servers with the one shared guest).
  app.post('/api/auth/guest', async (c) => {
    const guests = deps.privateGuests;
    if (!guests) throw new HttpError(404, 'not_found', 'Guest accounts are not available on this server.');
    await limitPerAddress(c, 'guest', 60);
    await repo.deleteExpiredGuests().catch((err) => console.warn('[guests] cleanup failed:', err instanceof Error ? err.message : err));
    const user = await repo.createGuest();
    for (const demo of guests.demoSongs) {
      const id = `song-${randomUUID()}`;
      const song: Song = { ...demo, id, lines: demo.lines.map((l, i) => ({ ...l, id: `${id}-l${i}` })) };
      await repo.saveSong(user.id, { ...song, audio: guests.audioFor(song) });
    }
    return c.json(await startSession(user), 201);
  });

  app.post('/api/auth/logout', async (c) => {
    const tokenHash = c.get('tokenHash');
    if (tokenHash) await repo.deleteSession(tokenHash);
    return c.body(null, 204);
  });

  app.get('/api/me', async (c) => {
    const user = await currentUser(c);
    return c.json({ user: publicUser(user), voiceProfile: (await repo.getVoiceProfile(user.id)) ?? null, billing: billingInfo(user, now()) });
  });

  // Plan and credits only (the same object as `billing` on /api/me), e.g. to refresh after a 402.
  app.get('/api/billing', async (c) => c.json(billingInfo(await currentUser(c), now())));

  app.put('/api/profile/voice', async (c) => {
    const { consentAudioUrl: sent, ...b } = await body(c, SaveVoiceProfileBodySchema);
    // A re-test saves a new profile without the recording: keep the stored one unless the client sends one.
    const previous = (await repo.getVoiceProfile(uid(c)))?.consentAudioUrl;
    const consentAudioUrl = sent ?? previous;
    const profile: VoiceProfile = { ...b, ...(consentAudioUrl ? { consentAudioUrl } : {}), userId: uid(c), updatedAt: new Date().toISOString() };
    const saved = await repo.saveVoiceProfile(uid(c), profile);
    if (previous !== consentAudioUrl && isOwnConsentAudio(uid(c), previous)) await deleteStoredAudio([previous]);
    return c.json(saved);
  });

  app.delete('/api/profile/voice', async (c) => {
    const consentAudioUrl = (await repo.getVoiceProfile(uid(c)))?.consentAudioUrl;
    await repo.deleteVoiceProfile(uid(c));
    if (isOwnConsentAudio(uid(c), consentAudioUrl)) await deleteStoredAudio([consentAudioUrl]);
    return c.body(null, 204);
  });

  // Upload (or replace) the voice test's consent recording (the user reading the consent phrase).
  // Same body formats, types, size limit and errors as take audio; 409 no_voice_profile until a profile is saved.
  const uploadConsentAudio = async (c: Context<Env>) => {
    const profile = await repo.getVoiceProfile(uid(c));
    if (!profile) throw noVoiceProfile();
    const { bytes, type, ext } = await readAudioUpload(c);
    const old = isOwnConsentAudio(uid(c), profile.consentAudioUrl) ? storage.keyForUrl(profile.consentAudioUrl) : undefined;
    const url = await storeAudio(`consent/${uid(c)}-${Date.now().toString(36)}.${ext}`, bytes, type, { userId: uid(c), replaces: old });
    // Re-read so a profile re-saved during the upload isn't overwritten with stale fields.
    const current = await repo.getVoiceProfile(uid(c));
    if (!current) {
      await deleteStoredAudio([url]); // the profile was deleted meanwhile
      throw noVoiceProfile();
    }
    const saved = await repo.saveVoiceProfile(uid(c), { ...current, consentAudioUrl: url }).catch(async (err) => {
      await deleteStoredAudio([url]);
      throw err;
    });
    if (current.consentAudioUrl !== url && isOwnConsentAudio(uid(c), current.consentAudioUrl)) await deleteStoredAudio([current.consentAudioUrl]);
    return c.json(saved);
  };
  app.put('/api/profile/voice/consent-audio', uploadConsentAudio);
  app.post('/api/profile/voice/consent-audio', uploadConsentAudio);

  // Daily practice stats from stored takes (days with no takes are left out).
  app.get('/api/progress', async (c) => {
    const days = Math.max(1, Math.min(90, Number(c.req.query('days')) || 14));
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toLocaleDateString('en-CA');
    const profile = await repo.getVoiceProfile(uid(c));
    const rangeSemitones = profile ? profile.highestMidi - profile.lowestMidi : 0;
    const byDay = new Map<string, { pitch: number[]; ms: number }>();
    for (const t of await repo.listTakes(uid(c), { limit: 2000 })) {
      const day = new Date(t.createdAt).toLocaleDateString('en-CA');
      if (day < since) continue;
      const d = byDay.get(day) ?? { pitch: [], ms: 0 };
      if (t.score) d.pitch.push(t.score.pitch);
      d.ms += t.durationMs;
      byDay.set(day, d);
    }
    const points: ProgressPoint[] = [...byDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({
        date,
        accuracy: d.pitch.length ? Math.round(d.pitch.reduce((a, b) => a + b, 0) / d.pitch.length) : 0,
        rangeSemitones,
        minutes: Math.round((d.ms / 60_000) * 10) / 10,
      }));
    return c.json(points);
  });

  // ---------- songs ----------

  // Creating a song is what costs a credit (billing.ts). Send an `Idempotency-Key` header to make retries
  // safe: a repeat with the same key returns the first song (200) without writing or paying again.
  app.post('/api/songs/draft', async (c) => {
    const { voiceProfile, ...input } = await body(c, DraftSongBodySchema);
    const key = c.req.header('Idempotency-Key')?.trim() || undefined;
    if (key !== undefined && !IDEMPOTENCY_KEY.test(key)) {
      throw new HttpError(400, 'validation_error', 'Some fields are missing or invalid.', [{ path: 'Idempotency-Key', message: 'Use 1–200 visible ASCII characters, e.g. a UUID.' }]);
    }
    const replay = async (songId: string | null) => {
      const song = songId ? await repo.getSong(uid(c), songId) : undefined;
      if (!song) throw new HttpError(409, 'idempotency_key_used', 'This request already created a song, which has since been deleted.');
      c.header('Idempotent-Replayed', 'true');
      return c.json(song, 200);
    };
    if (key) {
      const prev = await repo.songForIdempotencyKey(uid(c), key);
      if (prev) return replay(prev.songId);
    }
    if (deps.maxPerUser && (await repo.countSongs(uid(c))) >= deps.maxPerUser.songs) {
      throw new HttpError(409, 'too_many_songs', `You have ${deps.maxPerUser.songs} songs, the most we can keep. Delete one you no longer need to make a new one.`);
    }
    // Check before paying for the AI call; the atomic spend below is what actually enforces it.
    const before = billingInfo(await currentUser(c), now());
    if (!before.canCreateSong) throw outOfCreditsError(before);

    const profile = voiceProfile ?? (await repo.getVoiceProfile(uid(c)));
    if (input.ownVoice && !(await repo.getVoiceProfile(uid(c)))?.consentAudioUrl) {
      throw new HttpError(409, 'no_voice_recording', 'Take the voice test first so the song can be sung in your voice.');
    }
    // Lyrics the user picked, edited or typed are used as they are; otherwise the AI writes them.
    const draft: LyricsDraft = input.lyrics ? { title: input.lyrics.title, key: null, lines: input.lyrics.lines } : await ai.writeSong(input, profile);
    try {
      const result = await repo.createDraftSong(uid(c), songFromDraft(input, draft, profile), { day: billingDay(now()), idempotencyKey: key });
      return result.status === 'created' ? c.json(result.song, 201) : replay(result.songId);
    } catch (err) {
      // Another request spent the last credit while the AI was writing.
      if (err instanceof OutOfCreditsError) throw outOfCreditsError(billingInfo(await currentUser(c), now()));
      throw err;
    }
  });

  // 2–5 lyric suggestions for a thought. Free: only creating the song costs a credit.
  app.post('/api/songs/suggest', async (c) => {
    const input = await body(c, SuggestLyricsBodySchema);
    return c.json({ suggestions: await ai.suggestLyrics(input) });
  });

  // Speaking an idea instead of typing it. The recording is not stored.
  app.post('/api/transcribe', async (c) => {
    if (!deps.transcribe) throw new HttpError(503, 'transcribe_not_configured', 'Speaking your idea is not set up on this server yet. Please type it instead.');
    const text = await deps.transcribe(await readAudioUpload(c));
    if (!text) throw new HttpError(422, 'no_speech', "We didn't hear any words. Please try again.");
    return c.json({ text });
  });

  app.get('/api/songs', async (c) => c.json(await Promise.all((await repo.listSongs(uid(c))).map((s) => jobs.refresh(uid(c), s)))));

  app.get('/api/songs/:id', async (c) => c.json(await getSongOr404(c, c.req.param('id'))));

  app.delete('/api/songs/:id', async (c) => {
    const song = await repo.getSong(uid(c), c.req.param('id'));
    const takes = await repo.listTakes(uid(c), { songId: c.req.param('id') });
    if (!song || !(await repo.deleteSong(uid(c), c.req.param('id')))) throw notFound('Song', c.req.param('id'));
    await deleteStoredAudio(takes.filter((t) => isOwnTakeAudio(t.id, t.audioUrl)).map((t) => t.audioUrl));
    // Generated song audio (MUSIC_PROVIDER=acestep stores it under songs/<id>/).
    await deleteStoredAudio(Object.values(song.audio ?? {}).filter((u) => !!u && !!storage.keyForUrl(u)?.startsWith(songAudioPrefix(song.id))));
    await deps.stemVariants?.deleteAll(song.id);
    return c.body(null, 204);
  });

  // The generated stems re-rendered at another key / speed for the studio (first request per
  // combination waits for the render, later ones come from storage).
  app.post('/api/songs/:id/audio/variant', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    const { transpose, tempo } = await body(c, AudioVariantBodySchema);
    if (song.status !== 'ready' || !song.audio?.instrumental) throw new HttpError(409, 'no_audio', 'This song has no generated music yet.');
    const mock = mockVariantUrls(song, transpose, roundTempo(tempo));
    if (mock) return c.json({ transpose, tempo: roundTempo(tempo), audio: mock });
    const variants = deps.stemVariants;
    if (!variants) throw new HttpError(503, 'variants_unavailable', 'Changing the key of the generated music is not available on this server.');
    try {
      const audio = await variants.get(song, transpose, tempo);
      return c.json({ transpose, tempo: roundTempo(tempo), audio });
    } catch (err) {
      if (err instanceof NoStoredAudioError) throw new HttpError(409, 'no_stored_audio', err.message);
      console.warn(`[variants] ${song.id} k${transpose} t${tempo}:`, err instanceof Error ? err.message : err);
      throw new HttpError(502, 'variant_failed', 'Could not prepare the music in that key. Try again in a moment.');
    }
  });

  app.put('/api/songs/:id', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.status === 'generating') throw new HttpError(409, 'song_generating', 'The song is being generated. Edit it when the job has finished.');
    const patch = await body(c, UpdateSongBodySchema);
    if (song.source === 'catalog' && (patch.lines || patch.bpm !== undefined || patch.isDuet !== undefined)) {
      throw new HttpError(409, 'catalog_song', 'The lyrics and timing of an existing song cannot be edited.');
    }
    const { lines, ...fields } = patch;
    let next: Song = { ...song, ...fields };
    const lyricsChanged =
      lines !== undefined &&
      (lines.length !== song.lines.length || lines.some((l, i) => l.text !== song.lines[i].text || l.part !== song.lines[i].part || l.section !== song.lines[i].section));
    const bpmChanged = patch.bpm !== undefined && patch.bpm !== song.bpm;
    // Unchanged lines keep their times: a generated song's are fitted to its singing (music/timing.ts).
    if (lines && lyricsChanged) next = { ...next, lines: lines.map((l, i) => ({ ...l, id: `${song.id}-l${i}`, startMs: 0, endMs: 0, notes: [] })) };
    // Audio no longer matches new lyrics/tempo/parts: back to the planned times and to draft, so the client regenerates.
    const outdated = lyricsChanged || bpmChanged || (patch.isDuet !== undefined && patch.isDuet !== song.isDuet);
    if (outdated) next = relayoutSong(next);
    if (song.status === 'ready' && outdated) {
      next = { ...next, status: 'draft' };
      delete next.audio;
    }
    return c.json(await repo.saveSong(uid(c), next));
  });

  app.post('/api/songs/:id/regenerate-section', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.status === 'generating') throw new HttpError(409, 'song_generating', 'The song is being generated. Try again when the job has finished.');
    const { section, instruction } = await body(c, RegenerateSectionBodySchema);
    const block = firstBlock(song.lines, section);
    if (!block.length) throw new HttpError(400, 'section_not_found', `This song has no ${section} section.`);
    const fresh = await ai.rewriteSection(song, section, instruction);
    const start = song.lines.indexOf(block[0]);
    const raw = song.lines.map(({ section: s, text, part }) => ({ section: s, text, part }));
    raw.splice(start, block.length, ...fresh.map((l) => ({ ...l, section })));
    const next: Song = { ...song, lines: buildLines(song.id, raw, song.bpm), status: 'draft' };
    delete next.audio;
    return c.json(await repo.saveSong(uid(c), relayoutSong(next)));
  });

  app.post('/api/songs/:id/generate', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    if (!song.lines.length) throw new HttpError(400, 'no_lyrics', 'Add some lyrics before generating music.');
    if (deps.musicReady === false) {
      throw new HttpError(503, 'music_not_configured', 'Music making is not set up on this server yet. Your lyrics are saved, so you can create the music later.');
    }
    const { job, existing } = await jobs.startGeneration(uid(c), song);
    return c.json({ jobId: job.id, status: job.status, existing }, 202);
  });

  // ---------- ideas (what people write on the Create screen) ----------

  // All guests share one account, so a guest's ideas would be everybody's: they stay on the device.
  app.use('/api/ideas/*', async (c, next) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to save your ideas to your account.');
    return next();
  });

  app.get('/api/ideas', async (c) => c.json(await repo.listIdeas(uid(c))));

  // Saves the whole idea, unless it changed since the version the client started from.
  app.put('/api/ideas/:id', async (c) => {
    const id = IdeaIdSchema.parse(c.req.param('id'));
    const { baseUpdatedAt, ...b } = await body(c, SaveIdeaBodySchema);
    if (Buffer.byteLength(JSON.stringify(b.form)) > MAX_IDEA_BYTES) throw new HttpError(413, 'idea_too_large', `An idea can be at most ${MAX_IDEA_BYTES / 1024} KB.`);
    const result = await repo.saveIdea(uid(c), { id, ...b }, baseUpdatedAt);
    if (result.status === 'conflict') {
      throw new HttpError(409, 'idea_changed', result.current ? 'This idea was changed somewhere else.' : 'This idea was deleted somewhere else.', { current: result.current });
    }
    return c.json(result.idea);
  });

  // Also 204 when it is already gone, so a retry is safe.
  app.delete('/api/ideas/:id', async (c) => {
    await repo.deleteIdea(uid(c), IdeaIdSchema.parse(c.req.param('id')));
    return c.body(null, 204);
  });

  // ---------- catalog (existing songs for karaoke; YouTube, private testing only) ----------

  const catalogOr503 = () => {
    if (!deps.catalog) throw new HttpError(503, 'catalog_unavailable', 'Song search is not available on this server.');
    return deps.catalog;
  };

  app.get('/api/catalog/search', async (c) => {
    const { q } = CatalogSearchQuerySchema.parse({ q: c.req.query('q') ?? '' });
    return c.json(await catalogOr503().search(q));
  });

  app.post('/api/catalog/songs', async (c) => {
    const { videoId } = await body(c, CatalogImportBodySchema);
    return c.json(await catalogOr503().importSong(uid(c), videoId), 201);
  });

  app.get('/api/jobs/:id', async (c) => {
    const id = c.req.param('id');
    const view = await jobs.view(uid(c), id);
    if (!view) throw notFound('Job', id);
    return c.json(view);
  });

  // Mock audio (MUSIC_PROVIDER=mock): small synthesized WAVs so players have something real to load.
  app.get('/api/audio/mock/:songId/:file', async (c) => {
    const m = /^(instrumental|full|male|female)\.wav$/.exec(c.req.param('file'));
    if (!m) throw notFound('Track', c.req.param('file'));
    // Unscoped on purpose: audio players fetch these URLs without the bearer token.
    const song = await repo.getSongById(c.req.param('songId'));
    if (!song) throw notFound('Song', c.req.param('songId'));
    const num = (name: string, fallback: number, min: number, max: number) => {
      const raw = c.req.query(name);
      if (raw === undefined) return fallback;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'validation_error', `"${name}" must be a whole number from ${min} to ${max}.`);
      return n;
    };
    const transpose = num('k', 0, -TRANSPOSE_RANGE, TRANSPOSE_RANGE);
    const tempo = num('t', 100, TEMPO_MIN * 100, TEMPO_MAX * 100) / 100;
    const wav = renderMockTrack(song, m[1] as MockTrack, transpose, tempo);
    // iPhone Safari only plays audio from servers that answer byte ranges.
    const size = wav.byteLength;
    const headers = { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
    const range = parseRange(c.req.header('Range'), size);
    if (range === 'invalid') return c.body(null, 416, { ...headers, 'Content-Range': `bytes */${size}` });
    if (range) {
      const part = wav.subarray(range.start, range.end + 1);
      return c.body(part, 206, { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(part.byteLength) });
    }
    return c.body(wav, 200, { ...headers, 'Content-Length': String(size) });
  });

  // Stored uploads (take audio under takes/, voice-test consent recordings under consent/). Unscoped like the
  // mock audio: players fetch without the bearer token, and keys contain the take's random id or the user's id.
  // Supports a single byte range so <audio> can seek.
  app.get(`${MEDIA_ROUTE_PREFIX}*`, async (c) => {
    let key: string;
    try {
      key = decodeURIComponent(c.req.path.slice(MEDIA_ROUTE_PREFIX.length));
    } catch {
      throw notFound('File', c.req.path);
    }
    if (!isValidKey(key)) throw notFound('File', key);
    const head = c.req.header('Range') && storage.getPart ? await storage.head?.(key) : undefined;
    const obj = head ? undefined : await storage.get(key);
    const info = head ?? (obj && { size: obj.bytes.byteLength, contentType: obj.contentType });
    if (!info) throw notFound('File', key);
    const size = info.size;
    const headers: Record<string, string> = {
      'Content-Type': info.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    };
    const range = parseRange(c.req.header('Range'), size);
    if (range === 'invalid') return c.body(null, 416, { ...headers, 'Content-Range': `bytes */${size}` });
    if (range) {
      const part = (obj ? obj.bytes.subarray(range.start, range.end + 1) : await storage.getPart?.(key, range.start, range.end)) as Uint8Array<ArrayBuffer> | undefined;
      if (!part) throw notFound('File', key); // deleted meanwhile
      return c.body(part, 206, { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(part.byteLength) });
    }
    const all = (obj ?? (await storage.get(key)))?.bytes as Uint8Array<ArrayBuffer> | undefined;
    if (!all) throw notFound('File', key);
    return c.body(all, 200, { ...headers, 'Content-Length': String(all.byteLength) });
  });

  // Short sung clips to listen to while choosing a style; only the ones that exist.
  app.get('/api/style-samples', async (c) => c.json({ samples: await listSamples(storage) }));

  // ---------- voice ----------

  app.post('/api/voice/analyze', async (c) => {
    const { samples } = await body(c, VoiceAnalyzeBodySchema);
    const a = analyzeVoice(samples);
    const profile: VoiceProfile = {
      userId: uid(c),
      lowestMidi: a.lowestMidi,
      highestMidi: a.highestMidi,
      comfortLowMidi: a.comfortLowMidi,
      comfortHighMidi: a.comfortHighMidi,
      voiceType: a.voiceType,
      stability: a.stability,
      accuracy: 0,
      consentVerified: false,
      updatedAt: new Date().toISOString(),
    };
    return c.json({ ...a, profile });
  });

  // ---------- takes ----------

  app.post('/api/takes', async (c) => {
    const b = await body(c, CreateTakeBodySchema);
    const song = await getSongOr404(c, b.songId);
    if (deps.maxPerUser && (await repo.countTakes(uid(c))) >= deps.maxPerUser.takes) {
      throw new HttpError(409, 'too_many_takes', `You have ${deps.maxPerUser.takes} takes, the most we can keep. Delete a song you no longer need to make room.`);
    }
    const voiceProfile = b.voiceProfile ?? (await repo.getVoiceProfile(uid(c)));
    const score = scoreTake(song.lines, b.samples, b.choice, b.transpose);
    try {
      const tips = await ai.takeTips(song, { choice: b.choice, transpose: b.transpose }, score, voiceProfile);
      if (tips) score.tips = tips;
    } catch (err) {
      // Coaching text is a bonus: keep the rule-based tips rather than losing the take.
      console.warn('[takes] AI tips failed, keeping rule-based tips:', err instanceof Error ? err.message : err);
    }
    const lastT = b.samples.reduce((m, s) => Math.max(m, s.tMs), 0);
    const take: StoredTake = {
      id: `take-${randomUUID()}`,
      songId: song.id,
      choice: b.choice,
      createdAt: new Date().toISOString(),
      durationMs: b.durationMs ?? Math.round(lastT),
      score,
      transpose: b.transpose,
      ...(b.audioUrl ? { audioUrl: b.audioUrl } : {}),
    };
    const saved = await repo.saveTake(uid(c), take);
    if (voiceProfile) {
      // Keep the profile's accuracy as a rolling average of recent pitch scores.
      const recent = (await repo.listTakes(uid(c), { limit: 10 })).flatMap((t) => (t.score ? [t.score.pitch] : []));
      if (recent.length) {
        // A client-sent profile doesn't carry the stored consent recording; don't drop it.
        const consentAudioUrl = b.voiceProfile ? (await repo.getVoiceProfile(uid(c)))?.consentAudioUrl : voiceProfile.consentAudioUrl;
        const accuracy = Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
        await repo.saveVoiceProfile(uid(c), { ...voiceProfile, accuracy, consentAudioUrl });
      }
    }
    return c.json(saved, 201);
  });

  app.get('/api/takes', async (c) => {
    const songId = c.req.query('songId') || undefined;
    return c.json(await repo.listTakes(uid(c), { songId }));
  });

  app.get('/api/takes/:id', async (c) => {
    const take = await repo.getTake(uid(c), c.req.param('id'));
    if (!take) throw notFound('Take', c.req.param('id'));
    return c.json(take);
  });

  // Upload (or replace) a take's recording: raw body with an audio/* Content-Type, or multipart/form-data
  // with the file in an `audio` (or `file`) field. Stores it and sets the take's audioUrl.
  const uploadTakeAudio = async (c: Context<Env>) => {
    const take = await repo.getTake(uid(c), c.req.param('id')!);
    if (!take) throw notFound('Take', c.req.param('id')!);
    const { bytes, type, ext } = await readAudioUpload(c);
    // A fresh key per upload, so replaced audio never hits a stale cache.
    const old = isOwnTakeAudio(take.id, take.audioUrl) ? storage.keyForUrl(take.audioUrl) : undefined;
    const url = await storeAudio(`takes/${take.id}-${Date.now().toString(36)}.${ext}`, bytes, type, { userId: uid(c), replaces: old });
    // Re-read: the song (and this take) may have been deleted during the upload.
    const current = await repo.getTake(uid(c), take.id);
    if (!current) {
      await deleteStoredAudio([url]);
      throw notFound('Take', take.id);
    }
    const saved = await repo.saveTake(uid(c), { ...current, audioUrl: url }).catch(async (err) => {
      await deleteStoredAudio([url]);
      throw err;
    });
    if (current.audioUrl !== url && isOwnTakeAudio(take.id, current.audioUrl)) await deleteStoredAudio([current.audioUrl]);
    return c.json(saved);
  };
  app.put('/api/takes/:id/audio', uploadTakeAudio);
  app.post('/api/takes/:id/audio', uploadTakeAudio);

  // ---------- studio tools ----------

  app.route(
    '/api/tools',
    toolRoutes(
      deps.tools,
      (c) => readAudioUpload(c, maxToolBytes),
      async () => ({ voices: await listVoices(storage, (key) => `${MEDIA_ROUTE_PREFIX}${key}`), fourStems: (await deps.canSplitFour?.()) ?? false }),
    ),
  );

  // ---------- coach ----------

  app.post('/api/coach/plan', async (c) => {
    const { profile, recentTakes } = await body(c, CoachPlanBodySchema);
    const songs = new Map<string, Song>();
    for (const id of new Set(recentTakes.map((t) => t.songId))) {
      const s = await repo.getSong(uid(c), id);
      if (s) songs.set(id, s);
    }
    const spots = collectTrickySpots(recentTakes, songs);
    return c.json(await ai.dailyPlan(profile, recentTakes, spots, songs));
  });

  // Today's stored plan, built from the stored voice profile and recent takes on first request
  // (or when ?refresh=1). Exercises get server-unique ids so they can be marked done.
  app.get('/api/coach/plan', async (c) => {
    const userId = uid(c);
    const date = today();
    if (c.req.query('refresh') !== '1') {
      const existing = await repo.listExercises(userId, date);
      if (existing.length) return c.json(existing);
    }
    const profile = await repo.getVoiceProfile(userId);
    if (!profile) throw noVoiceProfile();
    const recentTakes = await repo.listTakes(userId, { limit: 20 });
    const songs = new Map<string, Song>();
    for (const id of new Set(recentTakes.map((t) => t.songId))) {
      const s = await repo.getSong(userId, id);
      if (s) songs.set(id, s);
    }
    const plan: Exercise[] = await ai.dailyPlan(profile, recentTakes, collectTrickySpots(recentTakes, songs), songs);
    return c.json(await repo.replaceExercises(userId, date, plan.map((e) => ({ ...e, id: `ex-${randomUUID()}`, done: false }))));
  });

  app.patch('/api/exercises/:id', async (c) => {
    const { done } = await body(c, ExercisePatchBodySchema);
    const ex = await repo.setExerciseDone(uid(c), c.req.param('id'), done);
    if (!ex) throw notFound('Exercise', c.req.param('id'));
    return c.json(ex);
  });

  return app;
}
