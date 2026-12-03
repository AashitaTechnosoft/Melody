import { serve } from '@hono/node-server';
import Anthropic from '@anthropic-ai/sdk';
import { loadCatalogConfig, loadConfig, loadTimingConfig } from './config.ts';
import { YtCatalogService } from './catalog/index.ts';
import { CatalogImporter } from './catalog/importer.ts';
import { PythonAligner } from './catalog/align.ts';
import { LrcLib } from './catalog/lrclib.ts';
import { YtDlp, toFlac } from './catalog/youtube.ts';
import { createApp } from './app.ts';
import pg from 'pg';
import { GUEST_USER_ID, MemoryRepo } from './repo.ts';
import type { Repo } from './repo.ts';
import { PgRepo } from './db/pg-repo.ts';
import { migrate } from './db/migrate.ts';
import { JobRunner } from './jobs.ts';
import { LiveAi, OffAi } from './ai/service.ts';
import { openAiCaller } from './ai/openai.ts';
import { openAiTranscriber } from './ai/transcribe.ts';
import { MockMusicProvider, mockAudioUrls } from './music/mock.ts';
import { ElevenLabsMusicProvider } from './music/elevenlabs.ts';
import { AceStepClient, AceStepMusicProvider } from './music/acestep.ts';
import { StemSplitClient } from './music/split.ts';
import { StemVariants } from './music/variants.ts';
import { SongTimer, whisperListener } from './music/timing.ts';
import type { MusicProvider } from './music/provider.ts';
import { mockSongs } from './shared.ts';
import { createStorage } from './storage/index.ts';
import { ffmpegTool } from './tools/audio.ts';
import { allTools } from './tools/index.ts';
import { ToolRunner } from './tools/runner.ts';
import { setBillingEnabled } from './billing.ts';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env: use the process environment
}

const config = loadConfig();
setBillingEnabled(config.billingEnabled);

const demoSongs = config.seedDemoData ? mockSongs.map((s) => ({ ...s, audio: mockAudioUrls(config.publicBaseUrl, s) })) : [];

async function openRepo(): Promise<{ repo: Repo; label: string }> {
  if (!config.databaseUrl) return { repo: new MemoryRepo({ songs: demoSongs }), label: 'memory' };
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  await migrate(pool);
  const repo = new PgRepo(pool);
  // Give the guest user the demo songs the first time (or again once they've all been deleted).
  if (demoSongs.length && !(await repo.listSongs(GUEST_USER_ID)).length) {
    for (const s of demoSongs) if (!(await repo.getSongById(s.id))) await repo.saveSong(GUEST_USER_ID, s);
  }
  return { repo, label: 'postgres' };
}

const { repo, label: storage } = await openRepo();

const audioStorage = createStorage(config);

const stemSplit = config.stemSplitUrl ? new StemSplitClient({ baseUrl: config.stemSplitUrl, apiKey: config.stemSplitApiKey }) : undefined;
const stemVariants = stemSplit ? new StemVariants(audioStorage, stemSplit) : undefined;

const aceStep = config.aceStepUrl ? new AceStepClient({ baseUrl: config.aceStepUrl, apiKey: config.aceStepApiKey }) : undefined;
const timing = loadTimingConfig();
const songTimer = timing.python && stemSplit ? new SongTimer(whisperListener(timing.python, timing.script), stemSplit) : undefined;

function makeMusicProvider(): MusicProvider {
  if (config.musicProvider === 'elevenlabs') return new ElevenLabsMusicProvider(config.elevenLabsApiKey);
  if (config.musicProvider === 'acestep') {
    if (!songTimer) console.warn('[timing] Whisper is not set up (apps/lyrics-align/README.md): generated songs keep their planned line times.');
    return new AceStepMusicProvider(aceStep!, stemSplit!, audioStorage, stemVariants, undefined, songTimer);
  }
  return new MockMusicProvider(config.publicBaseUrl);
}
const provider = makeMusicProvider();
// The mock provider makes beeps, for development only: visitors of a public server must never get them as their song.
const musicReady = !config.publicServer || config.musicProvider !== 'mock';
if (!musicReady) console.warn('[config] PUBLIC_SERVER is on without a real MUSIC_PROVIDER: creating music is off until it is set.');

// The Anthropic client is only constructed in live mode, so off mode can never make a paid call.
function makeAi() {
  if (config.aiMode !== 'live') return new OffAi();
  if (config.aiProvider === 'openai') return new LiveAi(openAiCaller({ apiKey: config.openAiApiKey!, model: config.openAiModel }), 'openai');
  return new LiveAi(new Anthropic());
}
const ai = makeAi();
// Speech to text always uses OpenAI (Claude takes no audio), whichever AI writes the lyrics.
const transcribe =
  config.aiMode === 'live' && config.openAiApiKey ? openAiTranscriber({ apiKey: config.openAiApiKey, model: config.openAiTranscribeModel }) : undefined;

const jobs = new JobRunner(repo, provider);

// Catalog songs (PRIVATE TESTING ONLY: YouTube downloads break its terms and copyright). Needs the
// stem splitter for stems + vocal pitch, and yt-dlp + ffmpeg on this machine.
function makeCatalog() {
  if (!stemSplit || !config.catalogEnabled) return undefined;
  const cc = loadCatalogConfig();
  const ytdlp = new YtDlp({ bin: cc.ytDlpPath });
  const importer = new CatalogImporter({
    fetcher: {
      downloadAudio: (videoId, dir, onProgress) => ytdlp.downloadAudio(videoId, dir, onProgress),
      toFlac: (src, dst) => toFlac(src, dst, { bin: cc.ffmpegPath }),
    },
    splitter: stemSplit,
    lyrics: new LrcLib({ baseUrl: cc.lrclibUrl }),
    aligner: cc.alignPython ? new PythonAligner({ python: cc.alignPython, script: cc.alignScript, ffmpeg: cc.ffmpegPath }) : undefined,
    storage: audioStorage,
  });
  return new YtCatalogService({ ytdlp, repo, jobs, importer });
}
const catalog = makeCatalog();

const tools = new ToolRunner({ repo, storage: audioStorage, ffmpeg: ffmpegTool() }, allTools({ repo, storage: audioStorage, aceStep, splitter: stemSplit, timer: songTimer }));

const app = createApp({
  repo,
  ai,
  transcribe,
  jobs,
  catalog,
  config,
  musicProviderName: provider.name,
  musicReady,
  storage: audioStorage,
  maxAudioBytes: config.maxAudioBytes,
  stemVariants,
  tools,
  canSplitFour: stemSplit ? () => stemSplit.canSplitFour() : undefined,
  // Same protections as the serverless app. X-Real-IP comes from the proxy (nginx overwrites it), and the
  // server must listen only where that proxy can reach it.
  ...(config.publicServer && {
    privateGuests: { demoSongs: mockSongs, audioFor: (song) => mockAudioUrls(config.publicBaseUrl, song) },
    clientIp: (headers) => headers.get('x-real-ip') ?? undefined,
    maxPerUser: { songs: 50, takes: 500 },
  }),
});

// HOST=127.0.0.1 behind a proxy; unset: all interfaces (phones on the LAN in development).
serve({ fetch: app.fetch, port: config.port, hostname: process.env.HOST || undefined }, (info) => {
  console.log(`SongMate API on http://localhost:${info.port}  (AI: ${ai instanceof LiveAi ? `live/${ai.provider}` : ai.mode}, music: ${provider.name}, storage: ${storage}, audio: ${audioStorage.name}, seed: ${config.seedDemoData}, billing: ${config.billingEnabled ? 'on' : 'off (all free)'}, catalog: ${catalog ? 'on (private testing)' : 'off'})`);
});
