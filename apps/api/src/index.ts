import { serve } from '@hono/node-server';
import Anthropic from '@anthropic-ai/sdk';
import { loadCatalogConfig, loadConfig, loadTimingConfig } from './config.ts';
import { YtCatalogService } from './catalog/index.ts';
import { CatalogImporter } from './catalog/importer.ts';
import { PythonAligner } from './catalog/align.ts';
import { LrcLib } from './catalog/lrclib.ts';
import { RemoteYouTube, YtDlp, toFlac } from './catalog/youtube.ts';
import { FallbackAudio, FallbackInfo } from './catalog/fallback.ts';
import type { AudioSource, VideoLookup } from './catalog/fallback.ts';
import { JioSaavn } from './catalog/saavn.ts';
import { createApp } from './app.ts';
import pg from 'pg';
import { GUEST_USER_ID, MemoryRepo } from './repo.ts';
import type { Repo } from './repo.ts';
import { PgRepo } from './db/pg-repo.ts';
import { migrate } from './db/migrate.ts';
import { JobRunner } from './jobs.ts';
import { PushNotifier } from './push.ts';
import { LiveAi, OffAi } from './ai/service.ts';
import { openAiCaller } from './ai/openai.ts';
import { openAiTranscriber } from './ai/transcribe.ts';
import { openAiPainter } from './photos/pictures.ts';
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
import { Accounts } from './accounts.ts';
import { GoogleVerifier } from './google.ts';
import { loadMailer } from './email-code.ts';
import { PhotoVideoMaker } from './photos/videos.ts';
import { clipMakerFromEnv } from './photos/clips.ts';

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

const aceStep = config.aceStepUrl ? new AceStepClient({ baseUrl: config.aceStepUrl, apiKey: config.aceStepApiKey, styleLoras: config.aceStepStyleLoras }) : undefined;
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
// Pictures from a song's lyrics are painted by OpenAI's image model when there is a key (OPENAI_IMAGE_MODEL,
// default gpt-image-1); without one, or when the key may not use it, they are drawn from the AI's design.
const painter =
  config.aiMode === 'live' && config.openAiApiKey && process.env.OPENAI_IMAGE_MODEL !== 'off'
    ? openAiPainter({ apiKey: config.openAiApiKey, model: process.env.OPENAI_IMAGE_MODEL || undefined })
    : undefined;

// Phones and browsers are told when a song is ready. Keys: VAPID_* env, else made once and kept in the database.
const push = await PushNotifier.open(repo);
const jobs = new JobRunner(repo, provider, undefined, undefined, push);

// Catalog songs (PRIVATE TESTING ONLY: YouTube downloads break its terms and copyright). Needs the
// stem splitter for stems + vocal pitch, and yt-dlp + ffmpeg on this machine.
function makeCatalog() {
  if (!stemSplit || !config.catalogEnabled) return undefined;
  const cc = loadCatalogConfig();
  const ytdlp = new YtDlp({ bin: cc.ytDlpPath });
  const remote = new RemoteYouTube(stemSplit);
  // Audio from wherever answers first: YouTube on the GPU box and here (CATALOG_DOWNLOAD=split puts
  // the GPU box first, for a server whose address YouTube blocks), then the same song on JioSaavn.
  const youtube: AudioSource[] = [
    { name: 'YouTube (GPU box)', download: (s, dir, p) => remote.downloadAudio(s.videoId, dir, p) },
    { name: 'YouTube', download: (s, dir, p) => ytdlp.downloadAudio(s.videoId, dir, p) },
  ];
  if (cc.download !== 'split') youtube.reverse();
  const saavn = new JioSaavn();
  const audio = new FallbackAudio(cc.saavn ? [...youtube, { name: 'JioSaavn', download: (s, dir, p) => saavn.downloadAudio(s, dir, p) }] : youtube);
  const lookups: VideoLookup[] = [
    { name: 'GPU box', info: (id) => remote.info(id) },
    { name: 'here', info: (id) => ytdlp.info(id) },
  ];
  if (cc.download !== 'split') lookups.reverse();
  const videos = new FallbackInfo([...lookups, { name: 'search', info: (id) => ytdlp.infoBySearch(id) }]);
  const importer = new CatalogImporter({
    fetcher: {
      downloadAudio: (videoId, dir, onProgress, song) => audio.downloadAudio({ videoId, title: song?.title ?? '', artist: song?.artist ?? '', ...song }, dir, onProgress),
      toFlac: (src, dst) => toFlac(src, dst, { bin: cc.ffmpegPath }),
    },
    splitter: stemSplit,
    lyrics: new LrcLib({ baseUrl: cc.lrclibUrl }),
    aligner: cc.alignPython ? new PythonAligner({ python: cc.alignPython, script: cc.alignScript, ffmpeg: cc.ffmpegPath }) : undefined,
    storage: audioStorage,
    // The verification layer: who the video's details (and the AI's own knowledge) say sings the song.
    voices: async (song) => {
      const info = song.catalog!;
      const entry = await videos.info(info.videoId).catch(() => null);
      const channel = entry?.channel ?? entry?.uploader ?? info.artist;
      return ai.whoSings({ title: song.title, originalTitle: info.originalTitle, channel, description: entry?.description ?? undefined });
    },
    duetLines: (input) => ai.duetLines(input),
  });
  return new YtCatalogService({ ytdlp: { search: (q) => ytdlp.search(q), info: (id) => videos.info(id) }, repo, jobs, importer, storage: audioStorage, variants: stemVariants });
}
const catalog = makeCatalog();

const tools = new ToolRunner({ repo, storage: audioStorage, ffmpeg: ffmpegTool() }, allTools({ repo, storage: audioStorage, aceStep, splitter: stemSplit, timer: songTimer }));
// Slideshow videos from an idea's photos (POST /api/photo-videos), one ffmpeg at a time. A whole song
// with its words takes minutes, so it gets 15 before it is given up.
// AI clips for videos with motion 'animate' (Gemini Omni Flash, then Veo on Google Cloud, as set up).
const clips = clipMakerFromEnv();
console.log(clips ? `[clips] AI video: ${clips.name}` : '[clips] AI video is off (no GEMINI_API_KEY or VEO_PROJECT); animated pictures zoom instead.');
const clipSeconds = Number(process.env.VIDEO_CLIP_SECONDS) > 0 ? Number(process.env.VIDEO_CLIP_SECONDS) : undefined;
const photoVideos = new PhotoVideoMaker({ repo, storage: audioStorage, ffmpeg: ffmpegTool(undefined, 900_000), clips, clipSeconds });

// Sign-in codes by email: SMTP_URL or RESEND_API_KEY; with neither, a local server prints them to this log.
// A public server (PUBLIC_SERVER=1) or NODE_ENV=production never does: email codes are off there instead.
const mailer = loadMailer(process.env, { production: config.publicServer || process.env.NODE_ENV === 'production' });
console.log(`[mail] sign-in codes by email: ${mailer ? mailer.name : 'off (set SMTP_URL with EMAIL_FROM, or RESEND_API_KEY)'}`);

const app = createApp({
  repo,
  ai,
  transcribe,
  jobs,
  catalog,
  config,
  musicProviderName: provider.name,
  storage: audioStorage,
  maxAudioBytes: config.maxAudioBytes,
  stemVariants,
  tools,
  photoVideos,
  painter,
  canSplitFour: stemSplit ? () => stemSplit.canSplitFour() : undefined,
  push,
  google: config.googleClientId ? new GoogleVerifier(config.googleClientId) : undefined,
  passkeyOrigins: config.passkeyOrigins,
  mailer,
  // Same protections as the serverless app. X-Real-IP comes from the proxy (nginx overwrites it), and the
  // server must listen only where that proxy can reach it.
  ...(config.publicServer && {
    privateGuests: { demoSongs: mockSongs, audioFor: (song) => mockAudioUrls(config.publicBaseUrl, song) },
    clientIp: (headers) => headers.get('x-real-ip') ?? undefined,
    maxPerUser: { songs: 50, takes: 500 },
  }),
});

// Device guests unused for GUEST_KEEP_DAYS are deleted with what they made, a batch every few hours.
const accounts = new Accounts({ repo, storage: audioStorage, stemVariants, tools });
const sweepGuests = () =>
  accounts
    .sweepGuests()
    .then((n) => n > 0 && console.log(`[accounts] deleted ${n} unused guest${n === 1 ? '' : 's'}`))
    .catch((err) => console.warn('[accounts] guest cleanup failed:', err instanceof Error ? err.message : err));
setTimeout(sweepGuests, 60_000).unref();
setInterval(sweepGuests, 6 * 3600_000).unref();

// HOST=127.0.0.1 behind a proxy; unset: all interfaces (phones on the LAN in development).
serve({ fetch: app.fetch, port: config.port, hostname: process.env.HOST || undefined }, (info) => {
  console.log(`SongMate API on http://localhost:${info.port}  (AI: ${ai instanceof LiveAi ? `live/${ai.provider}` : ai.mode}, music: ${provider.name}, storage: ${storage}, audio: ${audioStorage.name}, seed: ${config.seedDemoData}, billing: ${config.billingEnabled ? 'on' : 'off (all free)'}, catalog: ${catalog ? `on (private testing${loadCatalogConfig().download === 'split' ? ', downloads on the GPU box' : ''})` : 'off'})`);
});
