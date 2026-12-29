import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { bestTranspose, buildLines, cleanBlendGenres, fitLyrics, HISTORY_PAGE_SIZE, lyricsPlainText, newSong, relayoutSong, sameWords, scoreTake, SHAYARI_LIMITS, songBpm, splitInstructions, tidyLyrics, tooLongText, transposeKey } from './shared.ts';
import type { CreateSongInput, Exercise, Generation, GenerationKind, Photo, ProgressPoint, ReadThoughtResult, Song, SongPhotos, VoiceKind, VoiceProfile } from './shared.ts';
import { PHOTO_LIMITS, photoRef } from './shared.ts';
import type { Config } from './config.ts';
import { EmailTakenError, GUEST_USER_ID, sessionExpiry } from './repo.ts';
import type { Identity, NewAccount, Repo, StoredTake, User } from './repo.ts';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, AuthenticatorTransport, RegistrationResponseJSON } from '@simplewebauthn/server';
import { InvalidGoogleTokenError, type GoogleVerifier } from './google.ts';
import { InvalidTokenError } from './id-token.ts';
import { SignInFailedError, type SocialIdentity, type SocialSignIn } from './social.ts';
import { CODES_PER_PHONE_PER_HOUR, type SmsSender } from './sms.ts';
import { CODE_MINUTES, CODE_TRIES, codeEmail, CODES_PER_EMAIL_PER_HOUR, emailCodeHash, newEmailCode, type Mailer } from './email-code.ts';
import { GUEST_SESSION_DAYS, hashPassword, hashToken, newSessionToken, NO_PASSWORD_HASH, SESSION_DAYS, verifyPassword } from './auth.ts';
import { Accounts } from './accounts.ts';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { JobRunner } from './jobs.ts';
import { messages } from './notify.ts';
import type { Notifier } from './notify.ts';
import type { AiService, LyricsDraft } from './ai/service.ts';
import { isSpeechScript, type Transcriber } from './ai/transcribe.ts';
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
import { fixLineTimes, LineTimesError } from './line-times.ts';
import { MAX_PHOTOS_PER_USER, photoRoutes } from './photos/routes.ts';
import { dedicationRoutes } from './dedications/routes.ts';
import type { Reciter } from './dedications/recite.ts';
import { storyI18nRoutes, storyTranslations } from './story-i18n.ts';
import type { StoryTranslator } from './story-i18n.ts';
import { appI18nRoutes } from './app-i18n.ts';
import type { AppTranslator } from './app-i18n.ts';
import { makePictures, type Painter } from './photos/pictures.ts';
import type { PhotoVideoMaker } from './photos/videos.ts';
import {
  AppleSignInBodySchema,
  ArchiveBodySchema,
  ArchivedQuerySchema,
  AudioVariantBodySchema,
  CatalogImportBodySchema,
  CatalogSearchQuerySchema,
  CoachPlanBodySchema,
  CreateTakeBodySchema,
  DraftSongBodySchema,
  EmailCodeStartBodySchema,
  EmailCodeVerifyBodySchema,
  PinBodySchema,
  PinLoginBodySchema,
  ExercisePatchBodySchema,
  GenerationIdSchema,
  HistoryQuerySchema,
  IdeaIdSchema,
  LineTimesBodySchema,
  LoginBodySchema,
  PushEndpointBodySchema,
  PushSubscriptionBodySchema,
  RegenerateSectionBodySchema,
  SaveIdeaBodySchema,
  SaveShayariBodySchema,
  ShayariIdSchema,
  SuggestShayariBodySchema,
  SaveVoiceProfileBodySchema,
  SignupBodySchema,
  GoogleSignInBodySchema,
  OAuthSignInBodySchema,
  PhoneStartBodySchema,
  PhoneVerifyBodySchema,
  PasskeyRegisterOptionsBodySchema,
  PasskeyVerifyBodySchema,
  SongPartsBodySchema,
  SongPhotosBodySchema,
  AddSongPhotosBodySchema,
  SongPicturesBodySchema,
  SongPictureBodySchema,
  ReadThoughtBodySchema,
  GenerateSongBodySchema,
  SuggestLyricsBodySchema,
  TidyLyricsBodySchema,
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
  /** Push notifications (push.ts). Unset: the push routes answer 503. */
  push?: Notifier;
  /** "Sign in with Google" (GOOGLE_CLIENT_ID). Unset: no Google button. */
  google?: GoogleVerifier;
  /** "Continue with Apple / Discord / Facebook / Microsoft" (social.ts loadSocialSignIn). Those left out answer 503. */
  social?: SocialSignIn;
  /** Sends sign-in codes by SMS (sms.ts loadSmsSender). Unset: no phone sign-in, and its routes answer 404. */
  sms?: SmsSender;
  /**
   * Website addresses passkeys may be used from (PASSKEY_ORIGINS), e.g. https://melody.aashita.ai.
   * Unset: the address the request came in on (the website and API share it behind nginx), and localhost.
   */
  passkeyOrigins?: string[];
  /** Slideshow videos from photos (ffmpeg). Unset: POST /api/photo-videos answers 503. */
  photoVideos?: PhotoVideoMaker;
  /** Speaks a dedication's shayari (dedications/recite.ts). Unset: POST /api/dedications/:id/recite answers 503. */
  reciter?: Reciter;
  /** Paints the pictures made from a song's lyrics (an image model). Unset: they are drawn from the AI's design. */
  painter?: Painter;
  /** Sends sign-in codes by email (email-code.ts loadMailer). Unset: no email codes, and their routes answer 404. */
  mailer?: Mailer;
  /** The landing page's words in the languages not written by hand (the language packs). Unset: GET /api/i18n/story answers 503 for them. */
  storyTranslate?: StoryTranslator;
  /** Translate every language missing for the current words as soon as the app starts (a long-running server), so no visitor waits for one. */
  storyWarm?: boolean;
  /** The web app's words (APP_AREAS) in the languages not written by hand (the language packs). Unset: GET /api/i18n/app answers 503 for them. */
  appTranslate?: AppTranslator;
  /** Like storyWarm, for the app's words. */
  appWarm?: boolean;
}

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
/** Reachable without a token on private-guest servers: signing in, and audio that players load by its unguessable URL. */
const OPEN_PATH = /^\/api\/(auth\/(signup|login|logout|guest|google|apple|oauth|email\/(start|verify|method)|phone\/(start|verify)|pin\/login|passkey\/(register|login)\/(options|verify))\/?$|auth-options\/?$|i18n\/(story|app)\/?$|audio\/mock\/|media\/)/;
/** Signing in or making an account: a session that ended must not get in the way. */
const SIGNUP_PATH = /^\/api\/auth\/(signup|google|apple|oauth|email\/(start|verify)|phone\/(start|verify)|pin\/login|passkey\/(register|login)\/(options|verify))\/?$/;
/** How long a passkey prompt may stay open. */
const PASSKEY_CHALLENGE_MS = 5 * 60_000;
/** The name a passkey is saved under on the device when its new account has no email and no name. */
const PASSKEY_DEFAULT_LABEL = 'Melody singer';
/** The display name of an account made with no name or email to go by (a passkey, a phone number). */
const PASSKEY_DEFAULT_NAME = 'Singer';
const MAX_BODY_BYTES = 5 * 1024 * 1024;
/** The largest saved Create form: far more than one idea needs, with all its lyrics. */
const MAX_IDEA_BYTES = 256 * 1024;
/** A song picture's design draft, as JSON (photos stay on the device). */
const MAX_SONG_PICTURE_BYTES = 16 * 1024;
/** Times one person can have pictures made from lyrics in an hour (each makes up to PHOTO_LIMITS.picturesMax). */
const PICTURES_PER_HOUR = 10;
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
/** POST /api/photos: one photo, at most PHOTO_LIMITS.maxBytes. */
const PHOTO_UPLOAD_PATH = /^\/api\/photos\/?$/;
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

/** New guests per address in GUEST_WINDOW_MS (a school or office shares one address). */
const GUESTS_PER_WINDOW = 30;
/** Wrong MPINs in a row that lock it until a new one is set (after an email code). */
export const PIN_TRIES = 5;
/** How long after an email-code sign-in that session may set an MPIN. */
export const PIN_SETUP_MINUTES = 30;
/** Keypad shapes and well-known numbers that the patterns in isWeakPin miss. */
const COMMON_PINS = new Set([
  '147258', '258369', '147369', '369258', '963852', '852741', '741852', '159753', '159357', '357159', '753951', '951753',
  '789456', '456789', '654987', '987456', '456123', '321654', '147852', '369852', '102030', '112358', '314159', '271828',
]);
/**
 * Not 6 digits, or easy to guess within five tries: a run up or down (890123 too), a block of 1, 2
 * or 3 digits repeated (121212, 123123), pairs (112233), the same both ways (123321), or a common one.
 */
export function isWeakPin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const step = (d[1]! - d[0]! + 10) % 10;
  const run = (step === 1 || step === 9) && d.every((x, i) => i === 0 || (x - d[i - 1]! + 10) % 10 === step);
  return (
    run ||
    /^(\d)\1{5}$|^(\d\d)\2{2}$|^(\d{3})\3$|^(\d)\4(\d)\5(\d)\6$/.test(pin) ||
    pin === [...pin].reverse().join('') ||
    COMMON_PINS.has(pin)
  );
}
const GUEST_WINDOW_MS = 60 * 60_000;

/** The caller's address: the first X-Forwarded-For hop behind a proxy, else the socket's. */
function clientIp(c: Context<Env>): string {
  const forwarded = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown'; // no socket (app.request in tests)
  }
}

export function createApp(deps: AppDeps) {
  const { repo, ai, jobs } = deps;
  const storage: AudioStorage = deps.storage ?? new MemoryStorage(`http://localhost${MEDIA_ROUTE_PREFIX.replace(/\/$/, '')}`);
  const maxAudioBytes = deps.maxAudioBytes ?? DEFAULT_MAX_AUDIO_BYTES;
  const audioMb = Math.round((maxAudioBytes / 1024 / 1024) * 10) / 10;
  const maxToolBytes = deps.maxToolBytes ?? DEFAULT_MAX_TOOL_BYTES;
  const now = deps.now ?? (() => new Date());
  jobs.tunes.storage = storage;
  const accounts = new Accounts({ repo, storage, stemVariants: deps.stemVariants, tools: deps.tools });
  const app = new Hono<Env>();

  app.use(
    '*',
    cors({
      // Browsers on localhost (web dev server). Requests with no Origin aren't affected by CORS.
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
  const photoLimit = bodyLimit({
    maxSize: PHOTO_LIMITS.maxBytes,
    onError: () => {
      throw new HttpError(413, 'too_large', `The photo is larger than ${PHOTO_LIMITS.maxBytes / 1024 / 1024} MB.`);
    },
  });
  app.use('/api/*', (c, next) =>
    (TOOL_UPLOAD_PATH.test(c.req.path)
      ? toolLimit
      : isAudioUploadPath(c.req.path)
        ? audioLimit
        : COACH_PLAN_PATH.test(c.req.path)
          ? planLimit
          : PHOTO_UPLOAD_PATH.test(c.req.path) && c.req.method === 'POST'
            ? photoLimit
            : jsonLimit)(c, next),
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

  // When each user was last noted as seen (at most once a minute each, so most requests write nothing).
  const lastTouch = new Map<string, number>();
  const seen = (userId: string) => {
    const t = Date.now();
    if (t - (lastTouch.get(userId) ?? 0) < 60_000) return;
    if (lastTouch.size > 10_000) lastTouch.clear();
    lastTouch.set(userId, t);
    void repo.touchUser(userId).catch((err) => console.warn('[auth] could not note a visit:', err instanceof Error ? err.message : err));
  };

  // Who is calling: a valid bearer token → its user; no token → the shared guest user (older app
  // versions; current clients get a guest of their own from POST /api/auth/guest).
  // A token that is unknown or expired is a 401 so clients drop it instead of silently becoming the guest.
  app.use('/api/*', async (c, next) => {
    const token = bearer(c);
    if (!token) {
      if (deps.privateGuests && !OPEN_PATH.test(c.req.path)) throw new HttpError(401, 'sign_in_required', 'Please sign in.');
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
    seen(userId);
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

  // Everyone without a token shares GUEST_USER_ID, so a voice recording there would be anyone's to use.
  const sharedGuestVoice = () => new HttpError(403, 'sign_in_required', 'Update the app or sign in to sing songs in your own voice.');

  const noVoiceProfile = () => new HttpError(409, 'no_voice_profile', 'Take the voice test first so your coach knows your range.');

  /** The user as clients see it: credits after today's top-up, no internal fields. */
  const publicUser = (user: User) => {
    const { creditsDay: _, ...rest } = user;
    return { ...rest, songCredits: effectiveCredits(user, billingDay(now())) };
  };

  const startSession = async (user: User) => {
    const { token, tokenHash } = newSessionToken();
    // A guest can't sign in again, so its session lasts until the guest is cleaned up for disuse.
    const days = user.isGuest ? GUEST_SESSION_DAYS : SESSION_DAYS;
    await repo.createSession(tokenHash, user.id, new Date(Date.now() + days * 86_400_000));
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

  // A guest of the caller's own (one per device): its songs, takes and voice are nobody else's.
  // Signing up with its token turns it into the account; signing in elsewhere leaves it as it is.
  const guestsMade = new Map<string, { count: number; until: number }>();
  app.post('/api/auth/guest', async (c) => {
    const ip = clientIp(c);
    const t = Date.now();
    let w = guestsMade.get(ip);
    if (!w || w.until <= t) {
      if (guestsMade.size > 10_000) guestsMade.clear();
      w = { count: 0, until: t + GUEST_WINDOW_MS };
      guestsMade.set(ip, w);
    }
    if (++w.count > GUESTS_PER_WINDOW) {
      const wait = Math.ceil((w.until - t) / 1000);
      throw new HttpError(429, 'too_many_guests', 'Too many new guests from this network. Try again later, or sign in.', undefined, { 'Retry-After': String(wait) });
    }
    await limitPerAddress(c, 'guest', 60);
    await repo.deleteExpiredGuests().catch((err) => console.warn('[guests] cleanup failed:', err instanceof Error ? err.message : err));
    const user = await repo.createGuest();
    // Public servers: a copy of the demo songs to start with.
    for (const demo of deps.privateGuests?.demoSongs ?? []) {
      const id = `song-${randomUUID()}`;
      const song: Song = { ...demo, id, lines: demo.lines.map((l, i) => ({ ...l, id: `${id}-l${i}` })) };
      await repo.saveSong(user.id, { ...song, audio: deps.privateGuests!.audioFor(song) });
    }
    return c.json(await startSession(user), 201);
  });

  app.post('/api/auth/signup', async (c) => {
    const b = await body(c, SignupBodySchema);
    await limitPerAddress(c, 'signup', 30);
    const account = { email: b.email, passwordHash: await hashPassword(b.password), displayName: b.displayName ?? b.email.split('@')[0] };
    try {
      // Signing up as a device guest keeps what the guest made: the guest becomes the account
      // (and its guest sessions end).
      const caller = uid(c);
      const upgraded = caller !== GUEST_USER_ID ? await repo.upgradeGuest(caller, account) : undefined;
      if (upgraded) return c.json(await startSession(upgraded), 201);
      if (caller !== GUEST_USER_ID) throw new HttpError(409, 'signed_in', 'Sign out before creating another account.');
      const user = await repo.createUser(account);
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

  app.post('/api/auth/logout', async (c) => {
    const tokenHash = c.get('tokenHash');
    if (tokenHash) await repo.deleteSession(tokenHash);
    return c.body(null, 204);
  });

  // What the sign-in page can offer: each of Apple, Discord, Facebook, Microsoft and phone only when it is set up.
  app.get('/api/auth-options', (c) =>
    c.json({
      google: deps.google ? { clientId: deps.google.clientId } : null,
      passkeys: true,
      emailCode: !!deps.mailer,
      ...Object.fromEntries(Object.entries(deps.social ?? {}).map(([name, provider]) => [name, { clientId: provider.clientId }])),
      ...(deps.sms ? { phone: true } : {}),
    }),
  );

  /**
   * Signs in as `existing`, or makes the account: from the caller's device guest (which keeps what it
   * made) when there is one, else new. `guestKept` tells the website the guest is the account now.
   */
  const signInOrCreate = async (c: Context<Env>, existing: User | undefined, account: NewAccount) => {
    if (existing) return { ...(await startSession(existing)), guestKept: false, created: false };
    try {
      const caller = uid(c);
      const upgraded = caller !== GUEST_USER_ID ? await repo.upgradeGuest(caller, account) : undefined;
      const user = upgraded ?? (await repo.createUser(account));
      return { ...(await startSession(user)), guestKept: !!upgraded, created: true };
    } catch (err) {
      if (err instanceof EmailTakenError) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in instead.');
      throw err;
    }
  };

  // "Sign in with Google": the ID token from Google's button. Finds the account by Google id, then by
  // email (Google has checked the email is theirs, so that account gets linked), else makes one.
  // Linking an account that still has a password ends that password and every session, as an email
  // code does: nobody checked the email when the password was set.
  app.post('/api/auth/google', async (c) => {
    if (!deps.google) throw new HttpError(503, 'google_off', 'Signing in with Google is not set up yet.');
    const b = await body(c, GoogleSignInBodySchema);
    await limitPerAddress(c, 'login', 60);
    let who;
    try {
      who = await deps.google.verify(b.credential);
    } catch (err) {
      if (err instanceof InvalidGoogleTokenError) throw new HttpError(401, 'invalid_google_token', `${err.message} Please try again.`);
      throw err;
    }
    let user = await repo.getUserByGoogleSub(who.sub);
    if (!user) {
      const byEmail = await repo.getUserByEmail(who.email);
      if (byEmail && !byEmail.isGuest) {
        await repo.linkGoogle(byEmail.id, who.sub);
        const { passwordHash, ...u } = byEmail;
        if (passwordHash) await repo.dropPassword(u.id);
        user = u;
      }
    }
    const r = await signInOrCreate(c, user, { email: who.email, passwordHash: null, displayName: who.name ?? who.email.split('@')[0], googleSub: who.sub });
    return c.json(r, r.created ? 201 : 200);
  });

  // ----- Apple, Discord, Facebook, Microsoft and phone -----

  /**
   * Finds the account by the provider's id for the person; else, only when the provider has checked
   * the email is theirs, by email (linking it, as with Google); else makes one. An email nobody
   * checked is never saved on an account: whoever really owns it must not land in this person's
   * account when they sign in with it, and this person must not get into theirs.
   */
  const signInWith = async (c: Context<Env>, provider: string, who: SocialIdentity) => {
    const identity: Identity = { provider, subject: who.sub };
    const email = who.emailVerified ? who.email : undefined;
    let user = await repo.getUserByIdentity(identity);
    if (!user && who.email) {
      const byEmail = await repo.getUserByEmail(who.email);
      if (byEmail && !byEmail.isGuest) {
        if (!email) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in with a code sent to that email instead.');
        await repo.linkIdentity(byEmail.id, identity);
        const { passwordHash, ...u } = byEmail;
        if (passwordHash) await repo.dropPassword(u.id);
        user = u;
      }
    }
    const displayName = who.name ?? email?.split('@')[0] ?? PASSKEY_DEFAULT_NAME;
    const r = await signInOrCreate(c, user, { email: email ?? null, passwordHash: null, displayName, identity });
    return c.json(r, r.created ? 201 : 200);
  };

  const providerOff = (name: string) => new HttpError(503, 'provider_off', `Signing in with ${name} is not set up yet.`);
  const signInFailed = (err: unknown) =>
    err instanceof InvalidTokenError || err instanceof SignInFailedError ? new HttpError(401, 'sign_in_failed', `${err.message} Please try again.`) : err;

  // "Sign in with Apple": the ID token from Apple's popup.
  app.post('/api/auth/apple', async (c) => {
    const apple = deps.social?.apple;
    if (!apple) throw providerOff('Apple');
    const b = await body(c, AppleSignInBodySchema);
    await limitPerAddress(c, 'login', 60);
    const who = await apple.verify(b.idToken).catch((err) => {
      throw signInFailed(err);
    });
    return signInWith(c, 'apple', { ...who, name: who.name ?? (b.name || undefined) });
  });

  // Discord, Facebook and Microsoft: the code they sent the person back to the website with.
  app.post('/api/auth/oauth', async (c) => {
    const b = await body(c, OAuthSignInBodySchema);
    const provider = deps.social?.[b.provider];
    if (!provider) throw providerOff(b.provider[0].toUpperCase() + b.provider.slice(1));
    await limitPerAddress(c, 'login', 60);
    const who = await provider.identify(b).catch((err) => {
      throw signInFailed(err);
    });
    return signInWith(c, b.provider, who);
  });

  const phoneOff = () => new HttpError(404, 'phone_off', 'Signing in with a phone number is not set up on this server.');
  /** Phone codes are kept where email codes are, under this. It is not an email address, so the two never meet. */
  const phoneKey = (phone: string) => `tel:${phone}`;

  app.post('/api/auth/phone/start', async (c) => {
    const sms = deps.sms;
    if (!sms) throw phoneOff();
    const { phone } = await body(c, PhoneStartBodySchema);
    await limitPerAddress(c, 'sms-code', 10);
    if ((await repo.countUse(`sms-code:${createHash('sha256').update(phone).digest('hex')}`, 3_600_000)) > CODES_PER_PHONE_PER_HOUR) {
      throw new HttpError(429, 'too_many_requests', 'Too many codes for this number. Please try again in an hour.');
    }
    if ((await repo.countUse('sms-total', 3_600_000)) > sms.perHour) {
      console.warn(`[sms] the limit of ${sms.perHour} codes an hour is reached`);
      throw new HttpError(429, 'too_many_requests', 'Phone sign-in is busy just now. Please sign in another way, or try again later.');
    }
    const code = newEmailCode();
    await repo.saveEmailCode(phoneKey(phone), emailCodeHash(phoneKey(phone), code), new Date(now().getTime() + CODE_MINUTES * 60_000));
    try {
      await sms.send({ to: phone, code, minutes: CODE_MINUTES });
    } catch (err) {
      console.warn('[sms] sign-in code not sent:', err instanceof Error ? err.message : err);
      throw new HttpError(502, 'sms_not_sent', 'We couldn’t send the SMS just now. Please try again, or sign in another way.');
    }
    return c.json({ sentTo: phone, expiresInMinutes: CODE_MINUTES });
  });

  app.post('/api/auth/phone/verify', async (c) => {
    if (!deps.sms) throw phoneOff();
    const b = await body(c, PhoneVerifyBodySchema);
    await limitPerAddress(c, 'login', 60);
    const key = phoneKey(b.phone);
    const right = /^\d{6}$/.test(b.code) && (await repo.useEmailCode(key, emailCodeHash(key, b.code), CODE_TRIES));
    if (!right) throw new HttpError(401, 'code_invalid', 'That code is wrong or has expired. Check the message, or send a new code.');
    return signInWith(c, 'phone', { sub: b.phone, emailVerified: false, ...(b.displayName ? { name: b.displayName } : {}) });
  });

  // ----- a 6-digit code sent by email -----

  const emailCodeOff = () => new HttpError(404, 'email_code_off', 'Signing in with an email code is not set up on this server.');

  // Sends a new code (replacing any earlier one). The same answer whether or not the email has an
  // account, so accounts can't be probed.
  app.post('/api/auth/email/start', async (c) => {
    const mailer = deps.mailer;
    if (!mailer) throw emailCodeOff();
    const { email } = await body(c, EmailCodeStartBodySchema);
    await limitPerAddress(c, 'email-code', 20);
    if ((await repo.countUse(`email-code:${createHash('sha256').update(email).digest('hex')}`, 3_600_000)) > CODES_PER_EMAIL_PER_HOUR) {
      throw new HttpError(429, 'too_many_requests', 'Too many codes for this email. Please try again in an hour.');
    }
    const code = newEmailCode();
    await repo.saveEmailCode(email, emailCodeHash(email, code), new Date(now().getTime() + CODE_MINUTES * 60_000));
    try {
      await mailer.send(codeEmail(email, code));
    } catch (err) {
      console.warn('[mail] sign-in code not sent:', err instanceof Error ? err.message : err);
      throw new HttpError(502, 'email_not_sent', 'We couldn’t send the email just now. Please try again, or sign in another way.');
    }
    return c.json({ sentTo: email, expiresInMinutes: CODE_MINUTES });
  });

  // The code from the email: signs in to the account with that email (however it was made), or makes
  // one (from the caller's device guest, keeping its songs, when there is one).
  app.post('/api/auth/email/verify', async (c) => {
    if (!deps.mailer) throw emailCodeOff();
    const b = await body(c, EmailCodeVerifyBodySchema);
    await limitPerAddress(c, 'login', 60);
    // Something that isn't 6 digits can't be the code: refused without using up a try.
    const right = /^\d{6}$/.test(b.code) && (await repo.useEmailCode(b.email, emailCodeHash(b.email, b.code), CODE_TRIES));
    if (!right) throw new HttpError(401, 'code_invalid', 'That code is wrong or has expired. Check the email, or send a new code.');
    const found = await repo.getUserByEmail(b.email);
    let existing: User | undefined;
    if (found && !found.isGuest) {
      const { passwordHash, ...u } = found;
      existing = u;
      // Nobody checked the email when the password was set: someone else may have made the account
      // with it. The code proves the email is this person's, so the password and every session go
      // (and with them anyone else's way in). Codes sign them in from now on.
      if (passwordHash) await repo.dropPassword(u.id);
    }
    const r = await signInOrCreate(c, existing, { email: b.email, passwordHash: null, displayName: b.displayName ?? b.email.split('@')[0] });
    // The email is proven: this session may set an MPIN for a while. A locked MPIN stays locked
    // (the wrong tries are not reset) until a new one is set.
    await repo.allowPinSetup(hashToken(r.token), new Date(now().getTime() + PIN_SETUP_MINUTES * 60_000));
    return c.json({ ...r, setPin: true }, r.created ? 201 : 200);
  });

  // ----- MPIN: 6 digits set after an email code, then used instead of one -----

  /** The account (not a guest) with this email, and its MPIN when it has one. */
  const pinAccount = async (email: string) => {
    const found = await repo.getUserByEmail(email);
    if (!found || found.isGuest) return undefined;
    const { passwordHash: _, ...user } = found;
    return { user, pin: await repo.getPin(user.id) };
  };

  // Whether the sign-in page asks for the MPIN or sends a code. This tells anyone whether an email
  // has an account with an MPIN (the owner's choice, for one fewer step).
  app.post('/api/auth/email/method', async (c) => {
    const { email } = await body(c, EmailCodeStartBodySchema);
    await limitPerAddress(c, 'email-method', 60);
    const a = await pinAccount(email);
    return c.json({ method: a?.pin && a.pin.failures < PIN_TRIES ? 'pin' : 'code' });
  });

  app.post('/api/auth/pin/login', async (c) => {
    const b = await body(c, PinLoginBodySchema);
    await limitPerAddress(c, 'login', 60);
    const a = await pinAccount(b.email);
    const locked = () => new HttpError(423, 'pin_locked', 'Too many wrong tries. Sign in with a code from your email.');
    if (!a?.pin) {
      // Checked against a stand-in hash, so no MPIN takes as long as a wrong one.
      await verifyPassword(b.pin, NO_PASSWORD_HASH);
      throw new HttpError(401, 'pin_invalid', 'That email and MPIN don’t match.');
    }
    // The try is counted before the check, so guesses sent at once get five in all. A lock is not
    // a guess counter: once five are used, even the right MPIN is not checked.
    const tried = await repo.takePinTry(a.user.id, PIN_TRIES);
    if (!tried) throw locked();
    if (!(await verifyPassword(b.pin, tried.hash))) {
      const left = PIN_TRIES - tried.failures;
      if (left <= 0) throw locked();
      throw new HttpError(401, 'pin_invalid', `That MPIN isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, { triesLeft: left });
    }
    await repo.resetPinFailures(a.user.id);
    return c.json(await startSession(a.user));
  });

  // Sets (or replaces) the MPIN: only from a session an email code started in the last 30 minutes.
  app.post('/api/auth/pin', async (c) => {
    const b = await body(c, PinBodySchema);
    const account = await accountOf(c);
    const tokenHash = c.get('tokenHash');
    if (!account || !tokenHash) throw new HttpError(401, 'sign_in_required', 'Please sign in.');
    const until = await repo.pinSetupUntil(tokenHash);
    if (!until || until <= now()) throw new HttpError(403, 'pin_setup_expired', 'Sign in with a code from your email to set your MPIN.');
    if (isWeakPin(b.pin)) throw new HttpError(400, 'pin_weak', 'Pick 6 digits that aren’t easy to guess, like not 123456.');
    await repo.setPin(account.id, await hashPassword(b.pin));
    return c.body(null, 204);
  });

  // ----- passkeys (WebAuthn): fingerprint, face or the device's PIN -----

  /** The website address the passkey prompt ran on, and the domain passkeys belong to. */
  const passkeySite = (c: Context<Env>) => {
    const origin = c.req.header('Origin');
    let url: URL | undefined;
    try {
      url = origin ? new URL(origin) : undefined;
    } catch {
      url = undefined;
    }
    if (!origin || !url) throw new HttpError(400, 'no_origin', 'Passkeys work from the website.');
    const host = c.req.header('X-Forwarded-Host') ?? c.req.header('Host');
    const allowed = deps.passkeyOrigins?.length
      ? deps.passkeyOrigins.includes(origin) || LOCAL_ORIGIN.test(origin)
      : LOCAL_ORIGIN.test(origin) || (url.protocol === 'https:' && url.host === host);
    if (!allowed) throw new HttpError(403, 'origin_not_allowed', 'Passkeys can’t be used from this address.');
    return { origin, rpID: url.hostname };
  };

  const newChallengeId = () => randomBytes(18).toString('base64url');

  /** The caller's account when signed in to one (not a guest). */
  const accountOf = async (c: Context<Env>) => {
    if (uid(c) === GUEST_USER_ID) return undefined;
    const user = await repo.getUser(uid(c));
    return user && !user.isGuest ? user : undefined;
  };

  // Start adding a passkey: to the signed-in account, or for a new account (with an email or without
  // one: then the passkey is the only way into the account).
  app.post('/api/auth/passkey/register/options', async (c) => {
    const b = await body(c, PasskeyRegisterOptionsBodySchema);
    await limitPerAddress(c, 'passkey', 120);
    const { rpID } = passkeySite(c);
    const account = await accountOf(c);
    if (!account && b.email) {
      const taken = await repo.getUserByEmail(b.email);
      if (taken && !taken.isGuest) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in instead.');
    }
    const existing = account ? await repo.listPasskeys(account.id) : [];
    // What the device shows the passkey as.
    const userName = account ? (account.email ?? account.displayName) : (b.email ?? b.displayName ?? PASSKEY_DEFAULT_LABEL);
    const options = await generateRegistrationOptions({
      rpName: 'Melody',
      rpID,
      userName,
      userDisplayName: account?.displayName ?? b.displayName ?? userName,
      // A new account's id isn't known yet: the library makes a random user handle. Sign-in finds the
      // account by the credential id, not by this handle.
      ...(account ? { userID: new TextEncoder().encode(account.id) } : {}),
      attestationType: 'none',
      excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    const challengeId = newChallengeId();
    await repo.saveChallenge({
      id: challengeId,
      challenge: options.challenge,
      purpose: 'register',
      ...(account ? { userId: account.id } : { ...(b.email ? { email: b.email } : {}), ...(b.displayName ? { displayName: b.displayName } : {}) }),
      expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_MS),
    });
    return c.json({ challengeId, options });
  });

  // Finish adding a passkey. For a new account this also makes the account and signs in.
  app.post('/api/auth/passkey/register/verify', async (c) => {
    const b = await body(c, PasskeyVerifyBodySchema);
    await limitPerAddress(c, 'passkey', 120);
    const { origin, rpID } = passkeySite(c);
    const ch = await repo.takeChallenge(b.challengeId);
    if (!ch || ch.purpose !== 'register') throw new HttpError(400, 'passkey_expired', 'That took too long. Please try again.');
    if (ch.userId && ch.userId !== uid(c)) throw new HttpError(403, 'forbidden', 'Sign in again to add a passkey.');
    let info;
    try {
      const v = await verifyRegistrationResponse({
        response: b.response as unknown as RegistrationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: false,
      });
      if (!v.verified) throw new Error('not verified');
      info = v.registrationInfo;
    } catch {
      throw new HttpError(400, 'passkey_failed', 'Your device could not make a passkey. Please try again.');
    }
    if (await repo.getPasskey(info.credential.id)) throw new HttpError(409, 'passkey_exists', 'This passkey is already saved.');
    const passkey = (userId: string) => ({
      id: info.credential.id,
      userId,
      publicKey: info.credential.publicKey,
      counter: info.credential.counter,
      transports: info.credential.transports ?? [],
    });
    if (ch.userId) {
      await repo.savePasskey(passkey(ch.userId));
      return c.json({ added: true }, 201);
    }
    // No email: the account signs in with this passkey only (email and password both null).
    const displayName = ch.displayName ?? ch.email?.split('@')[0] ?? PASSKEY_DEFAULT_NAME;
    const r = await signInOrCreate(c, undefined, { email: ch.email ?? null, passwordHash: null, displayName });
    await repo.savePasskey(passkey(r.user.id));
    return c.json(r, 201);
  });

  // Start signing in with a passkey: the device offers the passkeys it has for this site.
  app.post('/api/auth/passkey/login/options', async (c) => {
    await limitPerAddress(c, 'passkey', 120);
    const { rpID } = passkeySite(c);
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred' });
    const challengeId = newChallengeId();
    await repo.saveChallenge({ id: challengeId, challenge: options.challenge, purpose: 'login', expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_MS) });
    return c.json({ challengeId, options });
  });

  app.post('/api/auth/passkey/login/verify', async (c) => {
    const b = await body(c, PasskeyVerifyBodySchema);
    await limitPerAddress(c, 'login', 60);
    const { origin, rpID } = passkeySite(c);
    const ch = await repo.takeChallenge(b.challengeId);
    if (!ch || ch.purpose !== 'login') throw new HttpError(400, 'passkey_expired', 'That took too long. Please try again.');
    const pk = await repo.getPasskey(b.response.id);
    if (!pk) throw new HttpError(401, 'unknown_passkey', 'This passkey isn’t linked to a Melody account. Sign in another way, then add it in Settings.');
    let newCounter;
    try {
      const v = await verifyAuthenticationResponse({
        response: b.response as unknown as AuthenticationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: { id: pk.id, publicKey: new Uint8Array(pk.publicKey), counter: pk.counter, transports: pk.transports as AuthenticatorTransport[] },
        requireUserVerification: false,
      });
      if (!v.verified) throw new Error('not verified');
      newCounter = v.authenticationInfo.newCounter;
    } catch {
      throw new HttpError(401, 'passkey_failed', 'That passkey didn’t work. Please try again.');
    }
    await repo.usedPasskey(pk.id, newCounter);
    const user = await repo.getUser(pk.userId);
    if (!user) throw new HttpError(401, 'unknown_passkey', 'This passkey isn’t linked to a Melody account.');
    return c.json(await startSession(user));
  });

  // The signed-in account's passkeys, to see and remove them in Settings.
  app.get('/api/profile/passkeys', async (c) => {
    const account = await accountOf(c);
    const list = account ? await repo.listPasskeys(account.id) : [];
    return c.json(list.map((p) => ({ id: p.id, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })));
  });

  app.delete('/api/profile/passkeys/:id', async (c) => {
    const account = await accountOf(c);
    const id = c.req.param('id');
    // An account with no email has no password or Google either: unless it signs in with a phone or
    // another provider, its last passkey is the only way in.
    if (account && !account.email && !(await repo.hasIdentity(account.id))) {
      const keys = await repo.listPasskeys(account.id);
      if (keys.length === 1 && keys[0].id === id) {
        throw new HttpError(409, 'last_passkey', 'This passkey is the only way into your account, because it has no email. Add another passkey before removing this one.');
      }
    }
    if (!account || !(await repo.deletePasskey(account.id, id))) throw notFound('Passkey', id);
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
    if (uid(c) === GUEST_USER_ID) throw sharedGuestVoice();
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

  /** The caller's photos with these ids, in the order given; deleted ones (and the shared guest's) are left out. */
  const ideaPhotos = async (c: Context<Env>, ids: string[] | undefined): Promise<Photo[]> =>
    ids?.length && uid(c) !== GUEST_USER_ID ? repo.getPhotos(uid(c), ids) : [];
  /** What the AI saw in the photos (the person may have edited or cleared it), for the lyric and shayari prompts. */
  const photoNotes = (photos: Photo[]) => photos.map((p) => p.description).filter(Boolean);
  /** The photos as a song keeps them; the background only when it is one of them. */
  const keptPhotos = (photos: Photo[], background: string | null | undefined): SongPhotos | undefined =>
    photos.length
      ? { list: photos.map(photoRef), background: background && photos.some((p) => p.id === background) ? background : null }
      : undefined;

  // Creating a song is what costs a credit (billing.ts). Send an `Idempotency-Key` header to make retries
  // safe: a repeat with the same key returns the first song (200) without writing or paying again.
  app.post('/api/songs/draft', async (c) => {
    const { voiceProfile, generationId, ...input } = await body(c, DraftSongBodySchema);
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
    if (input.ownVoice && uid(c) === GUEST_USER_ID) throw sharedGuestVoice();
    if (input.ownVoice && !(await repo.getVoiceProfile(uid(c)))?.consentAudioUrl) {
      throw new HttpError(409, 'no_voice_recording', 'Take the voice test first so the song can be sung in your voice.');
    }
    const photos = await ideaPhotos(c, input.photoIds);
    // Lyrics the user picked, edited or typed are used as they are; otherwise the AI writes them.
    const draft: LyricsDraft = input.lyrics
      ? { title: input.lyrics.title, key: null, lines: input.lyrics.lines }
      : await ai.writeSong({ ...input, photoNotes: photoNotes(photos) }, profile);
    const song = songFromDraft(input, draft, profile);
    const songPhotos = keptPhotos(photos, input.backgroundPhotoId);
    if (songPhotos) song.photos = songPhotos;
    try {
      const result = await repo.createDraftSong(uid(c), song, { day: billingDay(now()), idempotencyKey: key });
      if (result.status === 'created' && generationId && uid(c) !== GUEST_USER_ID) {
        // History is a nicety: a failed link never fails the song.
        await repo.linkGenerationSong(uid(c), generationId, result.song.id).catch((err) => console.error(`[history] link ${generationId}: ${(err as Error).message}`));
      }
      return result.status === 'created' ? c.json(result.song, 201) : replay(result.songId);
    } catch (err) {
      // Another request spent the last credit while the AI was writing.
      if (err instanceof OutOfCreditsError) throw outOfCreditsError(billingInfo(await currentUser(c), now()));
      throw err;
    }
  });

  // What the AI wrote goes into the person's history (GET /api/history). Not for the old shared guest
  // account, whose history would be everybody's. A failure here never fails the suggestion: null.
  const recordGeneration = async (c: Context<Env>, kind: GenerationKind, prompt: Record<string, unknown>, output: unknown, songId: string | null) => {
    if (uid(c) === GUEST_USER_ID) return null;
    const generation: Generation = { id: randomUUID(), kind, prompt, output, songId, archived: false, createdAt: now().toISOString() };
    try {
      await repo.addGeneration(uid(c), generation);
      return generation.id;
    } catch (err) {
      console.warn(`[history] could not record a ${kind} generation:`, err instanceof Error ? err.message : err);
      return null;
    }
  };

  // What a thought is about and the mood, style and tempo that suit it, before anything is written: the
  // Create and Shayari screens pick their style from it, and send it back with the suggest request. Free, and
  // not kept in the history: nothing was written yet.
  app.post('/api/thought/read', async (c) => {
    const { thoughts, uiLanguage } = await body(c, ReadThoughtBodySchema);
    return c.json({ reading: await ai.readThought(thoughts, uiLanguage) } satisfies ReadThoughtResult);
  });

  // Lyrics for a thought: one at a time from the app, up to 5. Free: only creating the song costs a credit.
  app.post('/api/songs/suggest', async (c) => {
    const input = await body(c, SuggestLyricsBodySchema);
    const { songId, ...ask } = input;
    const output = { suggestions: await ai.suggestLyrics({ ...ask, photoNotes: photoNotes(await ideaPhotos(c, ask.photoIds)) }) };
    const generationId = await recordGeneration(c, 'lyrics', input, output, songId ?? null);
    return c.json({ ...output, generationId });
  });

  // The person's own lyrics in lines and sections, their words kept exactly. The rules do it; the AI only
  // when the rules can't find the song's shape (one paragraph, run-on lines), and its answer is used only if
  // it sings the very same words in the same order. Lyrics longer than one song are refused, never cut.
  // Free, and not kept in the history: nothing new was written. Instructions for the song written in with
  // the lyrics ("[COMPOSITION & VOICE INSTRUCTIONS] …") come back in `instructions`: never sung, never sent
  // to the AI with the lyrics.
  app.post('/api/lyrics/tidy', async (c) => {
    const { text, isDuet } = await body(c, TidyLyricsBodySchema);
    const rules = tidyLyrics(text, isDuet);
    if (rules.report.cut) throw new HttpError(422, 'lyrics_too_long', tooLongText(rules.report.cut));
    if (!rules.lyrics.lines.length) throw new HttpError(422, 'no_lyrics', 'We found no lyric lines in that text.');
    const instructions = rules.instructions ? { instructions: rules.instructions } : {};
    const byRules = { lyrics: rules.lyrics, report: rules.report, by: 'rules' as const, ...instructions };
    if (!rules.messy || ai.mode === 'off') return c.json(byRules);
    try {
      const out = await ai.tidyLyrics({ text: rules.instructions ? splitInstructions(text).lyrics : text, isDuet });
      const { lines, cut } = fitLyrics(out.lines.map((l) => ({ ...l, part: isDuet ? l.part : ('both' as const) })));
      // A title the person gave is kept as they wrote it; the AI only names a song that came without one.
      const lyrics = { title: (!rules.titleGiven && out.title.trim()) || rules.lyrics.title, lines };
      if (!cut && sameWords(rules.lyrics, lyrics)) return c.json({ lyrics, report: { ...rules.report, split: 0 }, by: 'ai' as const, ...instructions });
      console.warn('[tidy] the AI changed, left out or added words; the rules tidied them instead');
    } catch (err) {
      console.warn('[tidy] AI:', err instanceof Error ? err.message : err);
    }
    return c.json(byRules);
  });

  // Speaking an idea instead of typing it. The recording is not stored.
  app.post('/api/transcribe', async (c) => {
    if (!deps.transcribe) throw new HttpError(503, 'transcribe_not_configured', 'Speaking your idea is not set up on this server yet. Please type it instead.');
    // ?script=devanagari|urdu|auto: how spoken Hindi / Urdu is written (default Devanagari).
    const script = c.req.query('script');
    const text = await deps.transcribe({ ...(await readAudioUpload(c)), script: isSpeechScript(script) ? script : undefined });
    if (!text) throw new HttpError(422, 'no_speech', "We didn't hear any words. Please try again.");
    return c.json({ text });
  });

  // A song left `generating` by a server that stopped is put back as it is read (jobs.settle).
  // Archived songs are left out unless ?archived=include (all) or ?archived=only.
  app.get('/api/songs', async (c) => {
    const archived = ArchivedQuerySchema.parse(c.req.query('archived'));
    return c.json(await Promise.all((await repo.listSongs(uid(c), archived)).map((s) => jobs.settle(uid(c), s))));
  });

  app.get('/api/songs/:id', async (c) => c.json(await jobs.settle(uid(c), await getSongOr404(c, c.req.param('id')))));

  /** A deleted song's photo files that nothing else shows: the photo was deleted and no other song has it. */
  const deleteSongPhotoFiles = async (c: Context<Env>, song: Song) => {
    const list = song.photos?.list ?? [];
    const kept = new Set((await repo.getPhotos(uid(c), list.map((p) => p.id))).map((p) => p.id));
    for (const p of list) {
      const key = storage.keyForUrl(p.url);
      if (kept.has(p.id) || !key?.startsWith('photos/') || (await repo.photoInSong(uid(c), p.id))) continue;
      await storage.delete(key).catch((err) => console.warn(`[photos] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
  };

  app.delete('/api/songs/:id', async (c) => {
    const song = await repo.getSong(uid(c), c.req.param('id'));
    const takes = await repo.listTakes(uid(c), { songId: c.req.param('id') });
    const tunes = await repo.listTunes(uid(c), c.req.param('id'));
    if (!song || !(await repo.deleteSong(uid(c), c.req.param('id')))) throw notFound('Song', c.req.param('id'));
    await accounts.deleteSongFiles(song, takes, tunes);
    await deleteSongPhotoFiles(c, song);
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
    // A new main style that was mixed in stops being mixed in.
    if (next.blendGenres?.length) {
      const blend = cleanBlendGenres(next.genre, next.blendGenres);
      next = blend.length ? { ...next, blendGenres: blend } : (({ blendGenres: _, ...rest }) => rest)(next);
    }
    // A new tempo or genre keeps the song inside the genre's tempo range (catalog songs keep their own).
    // Only on a real change: clients send the whole song back, and an older song saved out of range
    // must not lose its audio to a rename.
    if ((patch.bpm !== undefined && patch.bpm !== song.bpm) || (patch.genre !== undefined && patch.genre !== song.genre)) next = { ...next, bpm: songBpm(next) };
    const lyricsChanged =
      lines !== undefined &&
      (lines.length !== song.lines.length || lines.some((l, i) => l.text !== song.lines[i].text || l.part !== song.lines[i].part || l.section !== song.lines[i].section));
    const bpmChanged = next.bpm !== song.bpm;
    // Unchanged lines keep their times: a generated song's are fitted to its singing (music/timing.ts).
    if (lines && lyricsChanged) next = { ...next, lines: lines.map((l, i) => ({ ...l, id: `${song.id}-l${i}`, startMs: 0, endMs: 0, notes: [] })) };
    // Audio no longer matches new lyrics/tempo/parts: back to the planned times and to draft, so the client regenerates.
    const outdated = lyricsChanged || bpmChanged || (patch.isDuet !== undefined && patch.isDuet !== song.isDuet);
    if (outdated) next = relayoutSong(next);
    if (song.status === 'ready' && outdated) {
      await jobs.tunes.keep(uid(c), song);
      next = { ...next, status: 'draft' };
      delete next.audio;
    }
    return c.json(await repo.saveSong(uid(c), next));
  });

  // Who sings each line of a song from search. The import guesses it from the pitch, which film
  // singers often defeat (men sing nearly as high as women), so the user can correct it. Only the parts
  // change: times, notes and audio stay, since players turn the one vocal down line by line.
  app.put('/api/songs/:id/parts', async (c) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to set who sings which line.');
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.source !== 'catalog') throw new HttpError(409, 'not_catalog', "Only songs from search have parts to set. Edit a created song's lyrics instead.");
    if (song.status !== 'ready') throw new HttpError(409, 'song_not_ready', 'Set the parts once the song is ready.');
    const { parts } = await body(c, SongPartsBodySchema);
    if (parts.length !== song.lines.length) throw new HttpError(400, 'parts_mismatch', `Give one part per line (${song.lines.length}).`);
    const lines = song.lines.map((l, i) => ({ ...l, part: parts[i] }));
    const isDuet = parts.includes('male') && parts.includes('female');
    // The user's word settles who sings it: verified. Every line "both" keeps the solo singer as it was.
    const was = song.catalog?.voices;
    const vocalSinger = song.audio?.femaleVocal && !song.audio.maleVocal ? 'female' : 'male';
    const kind: VoiceKind = isDuet ? 'duet' : parts.includes('male') ? 'male' : parts.includes('female') ? 'female' : was && was.kind !== 'duet' ? was.kind : vocalSinger;
    const catalog = song.catalog && { ...song.catalog, voices: { kind, singers: was?.singers ?? [], verified: true } };
    return c.json(await repo.saveSong(uid(c), { ...song, lines, isDuet, catalog }));
  });

  // When lines are sung, fixed by hand in the studio: alignment can be a line or a second or two off.
  // Only the given lines' times and words change, and which of them the notes nearby belong to (line-times.ts).
  app.put('/api/songs/:id/line-times', async (c) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to fix the timing of the lyrics.');
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.status !== 'ready') throw new HttpError(409, 'song_not_ready', 'Fix the timing once the song is ready.');
    const { lines } = await body(c, LineTimesBodySchema);
    let changed;
    try {
      changed = fixLineTimes(song, lines).changed;
    } catch (err) {
      if (err instanceof LineTimesError) throw new HttpError(400, err.code, err.message);
      throw err;
    }
    if (!changed.length) return c.json(song);
    const saved = await repo.setLineTimes(uid(c), song.id, changed);
    if (!saved) throw notFound('Song', song.id);
    return c.json(saved);
  });

  // The shared guest account's songs are everybody's: archiving them or changing their picture would be too.
  const sharedGuestSongs = (c: Context<Env>) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to archive songs or save their pictures.');
  };

  app.put('/api/songs/:id/archive', async (c) => {
    sharedGuestSongs(c);
    const { archived } = await body(c, ArchiveBodySchema);
    const song = await repo.setSongArchived(uid(c), c.req.param('id'), archived);
    if (!song) throw notFound('Song', c.req.param('id'));
    return c.json(await jobs.settle(uid(c), song));
  });

  // The song picture's design draft (the client's own shape), or null to clear it.
  app.put('/api/songs/:id/picture', async (c) => {
    sharedGuestSongs(c);
    const { picture } = await body(c, SongPictureBodySchema);
    if (picture && Buffer.byteLength(JSON.stringify(picture)) > MAX_SONG_PICTURE_BYTES) {
      throw new HttpError(413, 'picture_too_large', `The song picture's design can be at most ${MAX_SONG_PICTURE_BYTES / 1024} KB. Photos stay on the device and are not sent.`);
    }
    const song = await repo.setSongPicture(uid(c), c.req.param('id'), picture);
    if (!song) throw notFound('Song', c.req.param('id'));
    return c.json(await jobs.settle(uid(c), song));
  });

  // Which of the song's photos sits behind the lyrics, or none.
  app.put('/api/songs/:id/photos', async (c) => {
    sharedGuestSongs(c);
    const { background } = await body(c, SongPhotosBodySchema);
    const song = await getSongOr404(c, c.req.param('id'));
    if (!song.photos) throw new HttpError(409, 'no_photos', 'This song was made without photos.');
    if (background && !song.photos.list.some((p) => p.id === background)) throw new HttpError(400, 'validation_error', 'Choose one of the photos the song was made with.', [{ path: 'background', message: 'Not one of the song\'s photos' }]);
    const saved = await repo.setSongPhotos(uid(c), song.id, { ...song.photos, background });
    if (!saved) throw notFound('Song', song.id);
    return c.json(await jobs.settle(uid(c), saved));
  });

  // Photos added to a song after it was made, for its video: the person's own, at the end of the list.
  app.post('/api/songs/:id/photos', async (c) => {
    sharedGuestSongs(c);
    const { photoIds } = await body(c, AddSongPhotosBodySchema);
    const song = await getSongOr404(c, c.req.param('id'));
    const list = song.photos?.list ?? [];
    const fresh = photoIds.filter((id) => !list.some((p) => p.id === id));
    const found = await repo.getPhotos(uid(c), fresh);
    if (found.length !== fresh.length) throw new HttpError(404, 'not_found', 'One of these photos was deleted. Add it again.');
    if (list.length + found.length > PHOTO_LIMITS.videoMax) {
      throw new HttpError(409, 'too_many_photos', `A song keeps at most ${PHOTO_LIMITS.videoMax} photos. Remove some first.`);
    }
    const added = fresh.map((id) => photoRef(found.find((p) => p.id === id)!));
    const saved = await repo.setSongPhotos(uid(c), song.id, { list: [...list, ...added], background: song.photos?.background ?? null });
    if (!saved) throw notFound('Song', song.id);
    return c.json(await jobs.settle(uid(c), saved));
  });

  // A photo taken off the song (and from behind its lyrics). The photo itself stays among the person's photos.
  app.delete('/api/songs/:id/photos/:photoId', async (c) => {
    sharedGuestSongs(c);
    const song = await getSongOr404(c, c.req.param('id'));
    const photoId = c.req.param('photoId');
    const list = song.photos?.list ?? [];
    if (!list.some((p) => p.id === photoId)) throw notFound('Photo', photoId);
    const background = song.photos?.background === photoId ? null : (song.photos?.background ?? null);
    const saved = await repo.setSongPhotos(uid(c), song.id, { list: list.filter((p) => p.id !== photoId), background });
    if (!saved) throw notFound('Song', song.id);
    return c.json(await jobs.settle(uid(c), saved));
  });

  // Pictures made from the song's lyrics (pictures.ts), added to its photos: for a video of a song made without any.
  app.post('/api/songs/:id/pictures', async (c) => {
    sharedGuestSongs(c);
    const { count } = await body(c, SongPicturesBodySchema);
    const song = await getSongOr404(c, c.req.param('id'));
    if (!song.lines.some((l) => l.text.trim())) throw new HttpError(409, 'no_lyrics', 'This song has no lyrics to make pictures from.');
    const room = PHOTO_LIMITS.videoMax - (song.photos?.list.length ?? 0);
    if (room <= 0) throw new HttpError(409, 'too_many_photos', `A song keeps at most ${PHOTO_LIMITS.videoMax} photos. Remove some first.`);
    const n = Math.min(count ?? 3, PHOTO_LIMITS.picturesMax, room);
    if ((await repo.countPhotos(uid(c))) + n > MAX_PHOTOS_PER_USER) {
      throw new HttpError(409, 'too_many_photos', `You have ${MAX_PHOTOS_PER_USER} photos, the most we keep. Delete some you no longer need.`);
    }
    const used = await repo.countUse(`pictures:${createHash('sha256').update(uid(c)).digest('hex')}`, 3_600_000);
    if (used > PICTURES_PER_HOUR) throw new HttpError(429, 'too_many_requests', 'You made a lot of pictures in the last hour. Please try again a little later.');

    const made = await makePictures({ ai, painter: deps.painter, store: storeAudio, savePhoto: (u, p) => repo.savePhoto(u, p) }, uid(c), song, n);
    // Read again: the song may have changed while the pictures were made.
    const now = (await repo.getSong(uid(c), song.id)) ?? song;
    const list = [...(now.photos?.list ?? []), ...made.added].slice(0, PHOTO_LIMITS.videoMax);
    const saved = await repo.setSongPhotos(uid(c), song.id, { list, background: now.photos?.background ?? null });
    if (!saved) throw notFound('Song', song.id);
    return c.json({ song: await jobs.settle(uid(c), saved), added: made.added, painted: made.painted });
  });

  app.post('/api/songs/:id/regenerate-section', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.status === 'generating') throw new HttpError(409, 'song_generating', 'The song is being generated. Try again when the job has finished.');
    const { section, instruction } = await body(c, RegenerateSectionBodySchema);
    if (song.lyricsLocked) throw new HttpError(409, 'lyrics_locked', 'These are your own words, kept exactly as you wrote them. Unlock them to let the AI rewrite a section.');
    const block = firstBlock(song.lines, section);
    if (!block.length) throw new HttpError(400, 'section_not_found', `This song has no ${section} section.`);
    const fresh = await ai.rewriteSection(song, section, instruction);
    const start = song.lines.indexOf(block[0]);
    const raw = song.lines.map(({ section: s, text, part }) => ({ section: s, text, part }));
    raw.splice(start, block.length, ...fresh.map((l) => ({ ...l, section })));
    const next: Song = { ...song, lines: buildLines(song.id, raw, song.bpm), status: 'draft' };
    await jobs.tunes.keep(uid(c), song);
    delete next.audio;
    return c.json(await repo.saveSong(uid(c), relayoutSong(next)));
  });

  app.post('/api/songs/:id/generate', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    if (song.source === 'catalog') {
      // A found song is imported, never composed: only its running import can be followed here.
      const running = await repo.activeJobForSong(song.id);
      if (!running) throw new HttpError(400, 'catalog_song', 'This song was found, not made here. Open it from Search to get it again.');
      return c.json({ jobId: running.id, status: running.status, existing: true }, 202);
    }
    if (!song.lines.length) throw new HttpError(400, 'no_lyrics', 'Add some lyrics before generating music.');
    if (deps.musicReady === false) {
      throw new HttpError(503, 'music_not_configured', 'Music making is not set up on this server yet. Your lyrics are saved, so you can create the music later.');
    }
    // The body is optional: older clients send none.
    const { alternative } = GenerateSongBodySchema.parse((await c.req.json().catch(() => null)) ?? {});
    const { job, existing } = await jobs.startGeneration(uid(c), song, { alternative });
    return c.json({ jobId: job.id, status: job.status, existing }, 202);
  });

  // Other tunes of a song: an alternative made in the background, and the music it played before.
  app.get('/api/songs/:id/tunes', async (c) => c.json({ tunes: await jobs.tunes.list(uid(c), await getSongOr404(c, c.req.param('id'))) }));

  // The song plays that tune from now on; the one it played is kept among the others.
  app.post('/api/songs/:id/tunes/:tuneId/use', async (c) => {
    const song = await getSongOr404(c, c.req.param('id'));
    // A draft has newer words than its tunes: they would be lost.
    if (song.status !== 'ready' || song.source === 'catalog') throw new HttpError(409, 'song_not_ready', 'You can switch the tune once the song is ready.');
    const saved = await jobs.tunes.use(uid(c), song, c.req.param('tuneId'));
    if (!saved) throw notFound('Tune', c.req.param('tuneId'));
    return c.json(saved);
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

  // ---------- shayari ----------

  // A few takes on a thought. Free, like lyric suggestions.
  app.post('/api/shayari/suggest', async (c) => {
    const input = await body(c, SuggestShayariBodySchema);
    const output = { suggestions: await ai.suggestShayari({ ...input, photoNotes: photoNotes(await ideaPhotos(c, input.photoIds)) }) };
    const generationId = await recordGeneration(c, 'shayari', input, output, null);
    return c.json({ ...output, generationId });
  });

  // The old shared guest account would show everybody's shayari to everybody. (Suggest answered above.)
  app.use('/api/shayari/*', async (c, next) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to save your shayari.');
    return next();
  });

  // Archived ones are left out unless ?archived=include (all) or ?archived=only.
  app.get('/api/shayari', async (c) => c.json(await repo.listShayari(uid(c), ArchivedQuerySchema.parse(c.req.query('archived')))));

  app.get('/api/shayari/:id', async (c) => {
    const id = ShayariIdSchema.parse(c.req.param('id'));
    const found = await repo.getShayari(uid(c), id);
    if (!found) throw notFound('Shayari', id);
    return c.json(found);
  });

  // Creates or replaces the whole shayari.
  app.put('/api/shayari/:id', async (c) => {
    const id = ShayariIdSchema.parse(c.req.param('id'));
    const input = await body(c, SaveShayariBodySchema);
    if (Buffer.byteLength(JSON.stringify(input.design)) > SHAYARI_LIMITS.designBytesMax) {
      throw new HttpError(413, 'design_too_large', `The card design can be at most ${SHAYARI_LIMITS.designBytesMax / 1024} KB.`);
    }
    const at = now().toISOString();
    // Left out, status and archived keep what is stored (a new one is final and not archived).
    const stored = input.status === undefined || input.archived === undefined ? await repo.getShayari(uid(c), id) : undefined;
    const saved = await repo.saveShayari(uid(c), {
      ...input,
      status: input.status ?? stored?.status ?? 'final',
      archived: input.archived ?? stored?.archived ?? false,
      id,
      createdAt: at,
      updatedAt: at,
    });
    return c.json(saved);
  });

  app.put('/api/shayari/:id/archive', async (c) => {
    const id = ShayariIdSchema.parse(c.req.param('id'));
    const { archived } = await body(c, ArchiveBodySchema);
    const saved = await repo.setShayariArchived(uid(c), id, archived);
    if (!saved) throw notFound('Shayari', id);
    return c.json(saved);
  });

  // Also 204 when it is already gone, so a retry is safe.
  app.delete('/api/shayari/:id', async (c) => {
    await repo.deleteShayari(uid(c), ShayariIdSchema.parse(c.req.param('id')));
    return c.body(null, 204);
  });

  // ---------- history (what the AI wrote: POST /api/songs/suggest and /api/shayari/suggest) ----------

  // The old shared guest account keeps no history (see recordGeneration); device guests do.
  app.use('/api/history/*', async (c, next) => {
    if (uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to keep what the AI wrote for you.');
    return next();
  });

  // Newest first, HISTORY_PAGE_SIZE at most; the next page: ?before=<createdAt of the last one>.
  app.get('/api/history', async (c) => {
    const q = HistoryQuerySchema.parse({ kind: c.req.query('kind'), archived: c.req.query('archived'), before: c.req.query('before') });
    return c.json({ generations: await repo.listGenerations(uid(c), { ...q, limit: HISTORY_PAGE_SIZE }) });
  });

  app.put('/api/history/:id/archive', async (c) => {
    const id = GenerationIdSchema.parse(c.req.param('id'));
    const { archived } = await body(c, ArchiveBodySchema);
    const generation = await repo.setGenerationArchived(uid(c), id, archived);
    if (!generation) throw notFound('Generation', id);
    return c.json(generation);
  });

  // ---------- push notifications ----------

  const pushOr503 = () => {
    if (!deps.push) throw new HttpError(503, 'push_unavailable', 'Notifications are not available on this server.');
    return deps.push;
  };

  app.get('/api/push/key', (c) => c.json({ publicKey: pushOr503().publicKey }));

  // The shared guest is everybody without a token: a message for it would go to all of them.
  app.use('/api/push/*', async (c, next) => {
    if (c.req.method !== 'GET' && uid(c) === GUEST_USER_ID) throw new HttpError(403, 'sign_in_required', 'Sign in to get notifications.');
    return next();
  });

  // Saves this browser for the caller's notifications; a browser someone else used moves to the caller.
  app.post('/api/push/subscriptions', async (c) => {
    pushOr503();
    const { endpoint, keys } = await body(c, PushSubscriptionBodySchema);
    await repo.savePushSubscription(uid(c), { endpoint, p256dh: keys.p256dh, auth: keys.auth });
    return c.body(null, 204);
  });

  // Also 204 when it is already gone, so a retry is safe.
  app.delete('/api/push/subscriptions', async (c) => {
    const { endpoint } = await body(c, PushEndpointBodySchema);
    await repo.deletePushSubscription(endpoint, uid(c));
    return c.body(null, 204);
  });

  // Sends a message to all of the caller's browsers; `sent` is how many took it.
  app.post('/api/push/test', async (c) => {
    const push = pushOr503();
    if ((await repo.countUse(`push-test:${uid(c)}`, 3_600_000)) > 10) throw new HttpError(429, 'too_many_requests', 'That’s a lot of test messages. Try again in an hour.');
    return c.json({ sent: await push.send(uid(c), messages.test()) });
  });

  // ---------- catalog (existing songs for karaoke; YouTube, private testing only) ----------

  const catalogOr503 = () => {
    if (!deps.catalog) throw new HttpError(503, 'catalog_unavailable', 'Song search is not available on this server.');
    return deps.catalog;
  };

  /** Whether this server can search existing songs, so the Sing page knows before anyone types. */
  app.get('/api/catalog', (c) => c.json({ search: Boolean(deps.catalog) }));

  app.get('/api/catalog/search', async (c) => {
    const { q } = CatalogSearchQuerySchema.parse({ q: c.req.query('q') ?? '' });
    return c.json(await catalogOr503().search(q));
  });

  app.post('/api/catalog/songs', async (c) => {
    const { videoId } = await body(c, CatalogImportBodySchema);
    return c.json(await catalogOr503().importSong(uid(c), videoId), 201);
  });

  // Fetches a ready catalog song of the caller's again in place (fresh lyrics, times, words and
  // audio; same id, so links and takes stay), e.g. when its lyrics are out of sync. The song keeps
  // its lines and audio until the new ones are saved. 202 with the job; 409 while a job runs.
  app.post('/api/catalog/songs/:id/reimport', async (c) => c.json(await catalogOr503().reimportSong(uid(c), c.req.param('id')), 202));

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
    // A song that is still being prepared has no notes to sing against: its take is kept without a
    // score, rather than with a zero that would drag down the singer's accuracy.
    const score = song.lines.some((l) => l.notes.length) ? scoreTake(song.lines, b.samples, b.choice, b.transpose) : undefined;
    try {
      const tips = score && (await ai.takeTips(song, { choice: b.choice, transpose: b.transpose }, score, voiceProfile));
      if (score && tips) score.tips = tips;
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

  // ---------- photos ----------

  const photoApi = photoRoutes({ repo, ai, storage, videos: deps.photoVideos, store: storeAudio });
  app.route('/api/photos', photoApi.photos);
  app.route('/api/photo-videos', photoApi.videos);
  app.route('/api/dedications', dedicationRoutes({ repo, ai, storage, reciter: deps.reciter, videos: deps.photoVideos, now }));

  // ---------- the app's words in every language (landing page: /story; everything: /app) ----------

  const story = storyTranslations({ repo, translate: deps.storyTranslate, warm: deps.storyWarm });
  app.route('/api/i18n', storyI18nRoutes(story));
  app.route('/api/i18n', appI18nRoutes({ repo, translate: deps.appTranslate, warm: deps.appWarm, story }));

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
