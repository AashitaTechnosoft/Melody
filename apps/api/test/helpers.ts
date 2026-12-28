import { createApp } from '../src/app.ts';
import { MemoryRepo } from '../src/repo.ts';
import { JobRunner } from '../src/jobs.ts';
import { MockAi } from './mock-ai.ts';
import type { AiService } from '../src/ai/service.ts';
import type { Transcriber } from '../src/ai/transcribe.ts';
import { MockMusicProvider } from '../src/music/mock.ts';
import type { MusicProvider } from '../src/music/provider.ts';
import type { Song } from '../src/shared.ts';
import { MemoryStorage } from '../src/storage/storage.ts';
import { StemVariants } from '../src/music/variants.ts';
import type { AudioShifter } from '../src/music/variants.ts';
import type { Notifier } from '../src/notify.ts';
import { PhotoVideoMaker } from '../src/photos/videos.ts';
import type { Ffmpeg } from '../src/tools/audio.ts';
import { DedicationMixer } from '../src/dedications/mix.ts';
import type { Reciter } from '../src/dedications/recite.ts';

export const BASE = 'http://test.local';

export function makeApp(
  opts: { ai?: AiService; transcribe?: Transcriber; provider?: MusicProvider; songs?: Song[]; maxAudioBytes?: number; now?: () => Date; shifter?: AudioShifter; privateGuests?: Parameters<typeof createApp>[0]['privateGuests']; maxPerUser?: { songs: number; takes: number }; push?: Notifier; google?: Parameters<typeof createApp>[0]['google']; passkeyOrigins?: string[]; ffmpeg?: Ffmpeg; reciter?: Reciter; painter?: Parameters<typeof createApp>[0]['painter']; mailer?: Parameters<typeof createApp>[0]['mailer']; clientIp?: Parameters<typeof createApp>[0]['clientIp']; musicReady?: boolean; storyTranslate?: Parameters<typeof createApp>[0]['storyTranslate']; storyWarm?: boolean; appTranslate?: Parameters<typeof createApp>[0]['appTranslate']; appWarm?: boolean; social?: Parameters<typeof createApp>[0]['social']; sms?: Parameters<typeof createApp>[0]['sms'] } = {},
) {
  const repo = new MemoryRepo({ songs: opts.songs ?? [] }, opts.now);
  const provider = opts.provider ?? new MockMusicProvider(BASE, 120);
  const jobs = new JobRunner(repo, provider, undefined, undefined, opts.push);
  const ai = opts.ai ?? new MockAi();
  const storage = new MemoryStorage(`${BASE}/api/media`);
  const stemVariants = opts.shifter ? new StemVariants(storage, opts.shifter) : undefined;
  // Photo videos only with an ffmpeg (a fake one in most tests); without one POST /api/photo-videos is a 503.
  const photoVideos = opts.ffmpeg ? new PhotoVideoMaker({ repo, storage, ffmpeg: opts.ffmpeg, dedications: new DedicationMixer({ repo, storage, ffmpeg: opts.ffmpeg }) }) : undefined;
  const app = createApp({ repo, ai, transcribe: opts.transcribe, jobs, config: { aiMode: ai.mode === 'live' ? 'live' : 'off', musicProvider: 'mock' }, storage, maxAudioBytes: opts.maxAudioBytes, now: opts.now, stemVariants, privateGuests: opts.privateGuests, maxPerUser: opts.maxPerUser, push: opts.push, google: opts.google, passkeyOrigins: opts.passkeyOrigins, photoVideos, reciter: opts.reciter, painter: opts.painter, mailer: opts.mailer, clientIp: opts.clientIp, musicReady: opts.musicReady, storyTranslate: opts.storyTranslate, storyWarm: opts.storyWarm, appTranslate: opts.appTranslate, appWarm: opts.appWarm, social: opts.social, sms: opts.sms });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, json };
  };
  return { app, repo, storage, call, photoVideos };
}

/** A guest of its own (POST /api/auth/guest), as current clients use: `call` and `headers` act as it. */
export async function deviceGuest(ctx: Pick<ReturnType<typeof makeApp>, 'call'>) {
  const r = await ctx.call('POST', '/api/auth/guest');
  if (r.status !== 201) throw new Error(`no guest: ${r.status}`);
  const headers = { Authorization: `Bearer ${r.json.token}` };
  const call = (method: string, path: string, body?: unknown, more: Record<string, string> = {}) => ctx.call(method, path, body, { ...headers, ...more });
  return { id: r.json.user.id as string, headers, call };
}

export const draftInput = {
  thoughts: 'Late night drives with you, city lights and the songs we shared',
  mood: 'romantic',
  genre: 'pop',
  language: 'english',
  isDuet: true,
  tempo: 'medium',
} as const;

export const profile = {
  userId: 'u1',
  lowestMidi: 45,
  highestMidi: 69,
  comfortLowMidi: 47,
  comfortHighMidi: 66,
  voiceType: 'baritone',
  stability: 62,
  accuracy: 70,
  consentVerified: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
} as const;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
