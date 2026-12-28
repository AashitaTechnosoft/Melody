/**
 * The API as a fetch handler for serverless hosts (the web app's /api route on Vercel).
 *
 * Public demo setup: every visitor gets a private guest account, music is the free samples and AI is off
 * (no paid keys, no GPU), catalog songs (YouTube) are off, and recordings live in Postgres.
 * Migrations run at build time (apps/web `build:vercel`), not here.
 */
import pg from 'pg';
import { createApp } from './app.ts';
import { GoogleVerifier } from './google.ts';
import { loadMailer } from './email-code.ts';
import { loadSocialSignIn } from './social.ts';
import { loadSmsSender } from './sms.ts';
import { OffAi } from './ai/service.ts';
import { JobRunner } from './jobs.ts';
import { MockMusicProvider, mockAudioUrls } from './music/mock.ts';
import { PgRepo } from './db/pg-repo.ts';
import { PgStorage } from './storage/pg.ts';
import { MEDIA_ROUTE_PREFIX } from './storage/storage.ts';
import { mockSongs } from './shared.ts';
import { openAiCaller } from './ai/openai.ts';
import { openAiStoryTranslator } from './story-i18n.ts';
import { openAiAppTranslator } from './app-i18n.ts';

/** Vercel refuses request bodies over 4.5 MB. */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
/** Sample music takes seconds: a job this quiet was stopped with its function. */
const STALE_JOB_MS = 2 * 60 * 1000;

export function createServerlessApp(opts: {
  databaseUrl: string;
  /** Public address of this deployment, no trailing slash. */
  publicBaseUrl: string;
  /** Keeps the function alive until work started by a request finishes. */
  background: (work: Promise<unknown>) => void;
}) {
  const pool = new pg.Pool({ connectionString: opts.databaseUrl, max: 3, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 10_000 });
  // A database that closes an idle connection must not crash the function.
  pool.on('error', (err) => console.warn('[db] idle connection lost:', err.message));
  const repo = new PgRepo(pool);
  const provider = new MockMusicProvider(opts.publicBaseUrl);
  const ai = new OffAi();
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  return createApp({
    repo,
    ai,
    jobs: new JobRunner(repo, provider, opts.background, STALE_JOB_MS),
    config: { aiMode: ai.mode, musicProvider: 'mock' },
    musicProviderName: provider.name,
    storage: new PgStorage(pool, `${opts.publicBaseUrl}${MEDIA_ROUTE_PREFIX.replace(/\/$/, '')}`),
    maxAudioBytes: MAX_AUDIO_BYTES,
    privateGuests: { demoSongs: mockSongs, audioFor: (song) => mockAudioUrls(opts.publicBaseUrl, song) },
    // Set by Vercel itself: visitors can't choose it.
    clientIp: (headers) => headers.get('x-real-ip') ?? undefined,
    maxPerUser: { songs: 50, takes: 500 },
    google: process.env.GOOGLE_CLIENT_ID?.trim() ? new GoogleVerifier(process.env.GOOGLE_CLIENT_ID.trim()) : undefined,
    // A public site: codes only by a real mail service (SMTP_URL or RESEND_API_KEY), never to the log.
    mailer: loadMailer(process.env, { production: true }),
    social: loadSocialSignIn(process.env),
    sms: loadSmsSender(process.env, { production: true }),
    // The landing page in languages other than Hindi and English: only when the deployment has an OpenAI
    // key (each language is translated once and kept); without one those languages answer 503.
    storyTranslate: openAiKey ? openAiStoryTranslator(openAiCaller({ apiKey: openAiKey, model: process.env.OPENAI_MODEL?.trim() || undefined })) : undefined,
    appTranslate: openAiKey ? openAiAppTranslator(openAiCaller({ apiKey: openAiKey, model: process.env.OPENAI_MODEL?.trim() || undefined })) : undefined,
  });
}
