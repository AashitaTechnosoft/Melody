import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { STYLE_FAMILIES, styleLora, type StyleFamily, type StyleLoras } from './music/style-lora.ts';

/** off: no AI key, so lyric endpoints answer 503 `ai_not_configured`. */
export type AiMode = 'off' | 'live';
export type AiProviderName = 'anthropic' | 'openai';
export type MusicProviderName = 'mock' | 'elevenlabs' | 'acestep';

export type StorageConfig =
  | { kind: 'local'; dir: string }
  | { kind: 's3'; endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; publicBaseUrl?: string };

/** apps/api/data/uploads (gitignored). */
export const DEFAULT_STORAGE_DIR = join(import.meta.dirname ?? '.', '..', 'data', 'uploads');

export interface Config {
  port: number;
  publicBaseUrl: string;
  aiMode: AiMode;
  /** Which LLM serves live mode (AI_PROVIDER). */
  aiProvider: AiProviderName;
  openAiApiKey?: string;
  openAiModel?: string;
  /** The model for quick calls such as reading a thought (OPENAI_FAST_MODEL; default in openai.ts). */
  openAiFastModel?: string;
  /** Speech-to-text model for POST /api/transcribe (OPENAI_TRANSCRIBE_MODEL). */
  openAiTranscribeModel?: string;
  musicProvider: MusicProviderName;
  elevenLabsApiKey?: string;
  /** Self-hosted ACE-Step API server (MUSIC_PROVIDER=acestep), e.g. http://gpu-box:8001. */
  aceStepUrl?: string;
  /** Bearer key when the ACE-Step server runs with ACESTEP_API_KEY. */
  aceStepApiKey?: string;
  /** The style LoRA of each genre family that has one (ACESTEP_STYLE_LORAS). Empty: no LoRAs. */
  aceStepStyleLoras: StyleLoras;
  /** Stem-split service (apps/stem-split) next to ACE-Step, e.g. http://gpu-box:8002. Required for acestep. */
  stemSplitUrl?: string;
  stemSplitApiKey?: string;
  /** Gemini API key (GEMINI_API_KEY): songs are made with Lyria while the GPU box is off. */
  geminiApiKey?: string;
  /** The Lyria model (LYRIA_MODEL, default lyria-3.5). */
  lyriaModel?: string;
  /** The Gemini speech model that recites a dedication's shayari (RECITE_MODEL, default gemini-3.8-flash-tts). */
  reciteModel?: string;
  /** The OpenAI speech model used when Gemini fails for a line (RECITE_OPENAI_MODEL, default gpt-4o-mini-tts). */
  reciteOpenAiModel?: string;
  /**
   * A stem-split service on this server's CPU (LOCAL_SPLIT_URL, e.g. http://127.0.0.1:8702, run with
   * SPLIT_OVERLAP=0.1): splits Lyria's songs and renders key/tempo variants while the GPU box is off.
   */
  localSplitUrl?: string;
  localSplitApiKey?: string;
  /**
   * Owners told by web push when the GPU box is off or Gemini's credits are used up (ALERT_EMAILS,
   * comma separated: accounts on this server, with notifications on in their browsers).
   */
  alertEmails: string[];
  /** How often a problem that lasts is repeated (ALERT_REMIND_HOURS, default 6). */
  alertRemindHours: number;
  /** Postgres connection string; without it the API keeps data in memory. */
  databaseUrl?: string;
  seedDemoData: boolean;
  /** Where uploaded take audio goes (STORAGE=local|s3). */
  storage: StorageConfig;
  /** Upload limit for take audio (MAX_AUDIO_MB, default 20). */
  maxAudioBytes: number;
  /** Enforce song credits (BILLING_ENABLED=1). Off by default: everything is free. */
  billingEnabled: boolean;
  /** Catalog songs from YouTube (CATALOG_ENABLED=0 turns them off). Keep off on public servers. */
  catalogEnabled: boolean;
  /**
   * PUBLIC_SERVER=1: the server faces the internet behind a proxy that sets X-Real-IP. Each visitor
   * gets a private guest account, sign-ins and guests are limited per address, and songs/takes per user.
   */
  publicServer: boolean;
  /** "Sign in with Google": the OAuth client id from Google Cloud (GOOGLE_CLIENT_ID). Unset: no Google button. */
  googleClientId?: string;
  /** Website addresses passkeys may be used from (PASSKEY_ORIGINS, comma-separated). Unset: the request's own address. */
  passkeyOrigins?: string[];
}

/** A comma-separated list; undefined when empty. */
function listEnv(v: string | undefined): string[] | undefined {
  const list = (v ?? '').split(',').map((x) => x.trim().replace(/\/+$/, '')).filter(Boolean);
  return list.length ? list : undefined;
}

/** True when the Anthropic SDK has something to authenticate with. */
function hasAnthropicCredentials(env: NodeJS.ProcessEnv): boolean {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return true;
  if (env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID) return true;
  // `ant auth login` stores a profile here, which the SDK reads automatically.
  return existsSync(join(homedir(), '.config', 'anthropic'));
}

function loadStorage(env: NodeJS.ProcessEnv): StorageConfig {
  const local: StorageConfig = { kind: 'local', dir: env.STORAGE_DIR ? resolve(env.STORAGE_DIR) : DEFAULT_STORAGE_DIR };
  if (env.STORAGE && env.STORAGE !== 's3' && env.STORAGE !== 'local') console.warn(`[config] Unknown STORAGE=${env.STORAGE}; using local.`);
  if (env.STORAGE !== 's3') return local;
  const missing = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !env[k]);
  if (missing.length) {
    console.warn(`[config] STORAGE=s3 but ${missing.join(', ')} not set; falling back to local storage.`);
    return local;
  }
  const endpoint = env.S3_ENDPOINT?.replace(/\/+$/, '') || undefined;
  return {
    kind: 's3',
    endpoint,
    // R2 signs with region "auto"; plain AWS defaults to us-east-1.
    region: env.S3_REGION || (endpoint ? 'auto' : 'us-east-1'),
    bucket: env.S3_BUCKET!,
    accessKeyId: env.S3_ACCESS_KEY_ID!,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
    publicBaseUrl: env.S3_PUBLIC_BASE_URL?.replace(/\/+$/, '') || undefined,
  };
}

function loadMusicProvider(env: NodeJS.ProcessEnv): MusicProviderName {
  const name = env.MUSIC_PROVIDER || 'mock';
  if (name === 'elevenlabs') return name;
  if (name === 'acestep') {
    const missing = ['ACESTEP_URL', 'STEM_SPLIT_URL'].filter((k) => !env[k]);
    if (!missing.length) return name;
    console.warn(`[config] MUSIC_PROVIDER=acestep but ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set; using mock.`);
    return 'mock';
  }
  if (name !== 'mock') console.warn(`[config] Unknown MUSIC_PROVIDER=${name}; using mock.`);
  return 'mock';
}

/** A LoRA strength: the server takes 0..1. */
function loraScale(raw: string, what: string): number | undefined {
  const n = Number(raw);
  if (raw.trim() && Number.isFinite(n) && n >= 0 && n <= 1) return n;
  console.warn(`[config] ${what}=${raw} is not a number from 0 to 1; using 1.`);
  return undefined;
}

/** "D:songmate-style..." is what systemd makes of an unquoted D:\songmate-style\...: a drive with no slash after it. */
const lostBackslashes = (path: string) => /^[A-Za-z]:[^\\/]/.test(path);

/**
 * ACESTEP_STYLE_LORAS="rock=/data/loras/rock/final,punjabi=punjabi@0.8": family=path on the GPU box,
 * optionally @scale. A path without a slash is a folder in ACESTEP_STYLE_LORA_DIR. ACESTEP_STYLE_LORA_SCALE
 * (0..1, default 1) is the scale of those without their own. Write Windows paths with forward slashes
 * (D:/songmate-style/loras/rock): systemd's EnvironmentFile drops an unquoted backslash.
 */
export function loadStyleLoras(env: NodeJS.ProcessEnv): StyleLoras {
  const out: StyleLoras = {};
  const scale = env.ACESTEP_STYLE_LORA_SCALE ? (loraScale(env.ACESTEP_STYLE_LORA_SCALE, 'ACESTEP_STYLE_LORA_SCALE') ?? 1) : 1;
  const dir = env.ACESTEP_STYLE_LORA_DIR?.trim().replace(/[\\/]+$/, '');
  for (const item of (env.ACESTEP_STYLE_LORAS ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\w+)\s*=\s*(.+?)(?:@([^@\\/]*))?$/.exec(item);
    const family = m?.[1] as StyleFamily | undefined;
    if (!m || !family || !STYLE_FAMILIES.includes(family)) {
      console.warn(`[config] ACESTEP_STYLE_LORAS: ignoring "${item}" (families: ${STYLE_FAMILIES.join(', ')}).`);
      continue;
    }
    let path = m[2].trim();
    if (dir && !/[\\/]/.test(path)) path = `${dir}${dir.includes('\\') ? '\\' : '/'}${path}`;
    if (lostBackslashes(path)) {
      console.warn(`[config] ACESTEP_STYLE_LORAS ${family}=${path} looks like a Windows path that lost its backslashes (systemd drops them); write it with forward slashes, e.g. D:/songmate-style/loras/${family}.`);
    }
    const own = m[3] !== undefined ? loraScale(m[3], `ACESTEP_STYLE_LORAS ${family}`) : undefined;
    out[family] = styleLora(family, path, own ?? scale);
  }
  return out;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8787);
  let aiMode: AiMode = env.AI_MODE === 'live' ? 'live' : 'off';
  const aiProvider: AiProviderName = env.AI_PROVIDER === 'openai' ? 'openai' : 'anthropic';
  if (env.AI_PROVIDER && env.AI_PROVIDER !== aiProvider) console.warn(`[config] Unknown AI_PROVIDER=${env.AI_PROVIDER}; using anthropic.`);
  const hasCredentials = aiProvider === 'openai' ? Boolean(env.OPENAI_API_KEY) : hasAnthropicCredentials(env);
  if (aiMode === 'live' && !hasCredentials) {
    console.warn(`[config] AI_MODE=live but no ${aiProvider === 'openai' ? 'OPENAI_API_KEY' : 'Anthropic credentials'} found; lyric writing is off until it is set.`);
    aiMode = 'off';
  }
  return {
    port,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, ''),
    aiMode,
    aiProvider,
    openAiApiKey: env.OPENAI_API_KEY || undefined,
    openAiModel: env.OPENAI_MODEL || undefined,
    openAiFastModel: env.OPENAI_FAST_MODEL?.trim() || undefined,
    openAiTranscribeModel: env.OPENAI_TRANSCRIBE_MODEL || undefined,
    musicProvider: loadMusicProvider(env),
    elevenLabsApiKey: env.ELEVENLABS_API_KEY || undefined,
    aceStepUrl: env.ACESTEP_URL?.replace(/\/+$/, '') || undefined,
    aceStepApiKey: env.ACESTEP_API_KEY || undefined,
    aceStepStyleLoras: loadStyleLoras(env),
    stemSplitUrl: env.STEM_SPLIT_URL?.replace(/\/+$/, '') || undefined,
    stemSplitApiKey: env.STEM_SPLIT_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || undefined,
    lyriaModel: env.LYRIA_MODEL?.trim() || undefined,
    reciteModel: env.RECITE_MODEL?.trim() || 'gemini-3.8-flash-tts',
    reciteOpenAiModel: env.RECITE_OPENAI_MODEL?.trim() || 'gpt-4o-mini-tts',
    localSplitUrl: env.LOCAL_SPLIT_URL?.trim().replace(/\/+$/, '') || undefined,
    localSplitApiKey: env.LOCAL_SPLIT_API_KEY || undefined,
    alertEmails: (listEnv(env.ALERT_EMAILS) ?? []).map((e) => e.toLowerCase()),
    alertRemindHours: Number(env.ALERT_REMIND_HOURS) > 0 ? Number(env.ALERT_REMIND_HOURS) : 6,
    databaseUrl: env.DATABASE_URL || undefined,
    seedDemoData: env.SEED_DEMO_DATA !== '0',
    storage: loadStorage(env),
    maxAudioBytes: Math.round((Number(env.MAX_AUDIO_MB) > 0 ? Number(env.MAX_AUDIO_MB) : 20) * 1024 * 1024),
    catalogEnabled: env.CATALOG_ENABLED !== '0',
    billingEnabled: env.BILLING_ENABLED === '1' || env.BILLING_ENABLED === 'true',
    publicServer: env.PUBLIC_SERVER === '1' || env.PUBLIC_SERVER === 'true',
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || undefined,
    passkeyOrigins: listEnv(env.PASSKEY_ORIGINS),
  };
}

// own voice
/** ffmpeg used to prepare own-voice references and gate converted duet vocals (FFMPEG_PATH; default: `ffmpeg` on PATH). */
export function ffmpegPath(env: Record<string, string | undefined> = process.env): string {
  return env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

// line timing
export interface TimingConfig {
  /** Python with whisper_align.py's packages (WHISPER_ALIGN_PYTHON, default apps/lyrics-align/.venv-whisper); undefined when not set up. */
  python?: string;
  script: string;
  /** The model that aligns the lines (WHISPER_MODEL, default large-v3: it places them best). */
  model: string;
  /** The model that writes down what is sung (WHISPER_LISTEN_MODEL, default large-v3-turbo: four times faster, as good for this). */
  listenModel: string;
  /** cpu, mps, cuda or auto (WHISPER_DEVICE, default auto: Apple's GPU on a Mac, else the CPU). */
  device: string;
}

/** Generated songs get their line times from the singing when this is set up (music/timing.ts). */
export function loadTimingConfig(env: NodeJS.ProcessEnv = process.env): TimingConfig {
  const dir = join(import.meta.dirname, '..', '..', 'lyrics-align');
  const venvPython = join(dir, '.venv-whisper', 'bin', 'python');
  return {
    python: env.WHISPER_ALIGN_PYTHON || (existsSync(venvPython) ? venvPython : undefined),
    script: join(dir, 'whisper_align.py'),
    model: env.WHISPER_MODEL || 'large-v3',
    listenModel: env.WHISPER_LISTEN_MODEL || 'large-v3-turbo',
    device: env.WHISPER_DEVICE || 'auto',
  };
}

// catalog
// Catalog songs (PRIVATE TESTING ONLY, see catalog/service.ts). On when STEM_SPLIT_URL is set.

export interface CatalogConfig {
  /** yt-dlp binary (YTDLP_PATH, default `yt-dlp` on the PATH). */
  ytDlpPath: string;
  /**
   * Where video lookups and downloads run (CATALOG_DOWNLOAD): `local` (yt-dlp here) or `split` (the
   * stem-split service on the GPU box, for a server whose address YouTube blocks). Search is always local.
   */
  download: 'local' | 'split';
  /** ffmpeg binary (FFMPEG_PATH, default `ffmpeg` on the PATH). */
  ffmpegPath: string;
  /** Get the song from JioSaavn when YouTube will not give it (CATALOG_SAAVN=0 turns this off). */
  saavn: boolean;
  /** LRCLIB base URL (LRCLIB_URL, default https://lrclib.net). */
  lrclibUrl: string;
  /** Python with apps/lyrics-align's packages (LYRICS_ALIGN_PYTHON, default its .venv); undefined when not set up. */
  alignPython?: string;
  alignScript: string;
}

export function loadCatalogConfig(env: NodeJS.ProcessEnv = process.env): CatalogConfig {
  const alignDir = join(import.meta.dirname ?? '.', '..', '..', 'lyrics-align');
  const venvPython = join(alignDir, '.venv', 'bin', 'python');
  return {
    ytDlpPath: env.YTDLP_PATH || 'yt-dlp',
    download: env.CATALOG_DOWNLOAD === 'split' ? 'split' : 'local',
    ffmpegPath: ffmpegPath(env),
    saavn: env.CATALOG_SAAVN !== '0',
    lrclibUrl: (env.LRCLIB_URL || 'https://lrclib.net').replace(/\/+$/, ''),
    alignPython: env.LYRICS_ALIGN_PYTHON || (existsSync(venvPython) ? venvPython : undefined),
    alignScript: join(alignDir, 'align.py'),
  };
}
