/**
 * YouTube search, metadata and audio download through yt-dlp, plus the title cleanup that turns
 * "Aashiqui 2: Tum Hi Ho 8K Full Song | Aditya Roy Kapur | Arijit Singh" into "Tum Hi Ho" by
 * "Arijit Singh".
 *
 * PRIVATE TESTING ONLY: downloading from YouTube breaks its terms of service and the songs'
 * copyright. Do not ship this to users without licences for the music.
 */
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CatalogHit } from '../shared.ts';
import { lastErrorLine, spawnRunner } from './process.ts';
import type { ProcessRunner } from './process.ts';

/** Videos longer than this are mixes, jukeboxes or films, not songs. */
export const MAX_SONG_MS = 12 * 60_000;
/** Shorter than this: Shorts and teasers. */
export const MIN_SONG_MS = 60_000;

export const watchUrl = (videoId: string) => `https://www.youtube.com/watch?v=${videoId}`;
/** A stable thumbnail URL (the ones yt-dlp lists carry expiring signatures). */
export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

/** The fields of a yt-dlp entry (search result or `-J` of one video) that we use. */
export interface YtEntry {
  id?: string;
  title?: string;
  duration?: number | null;
  uploader?: string | null;
  channel?: string | null;
  /** Only in `-J` of one video. Often names the singers ("Singer: …"). */
  description?: string | null;
  live_status?: string | null;
}

// ---------- singers ----------

/**
 * Well-known film singers, so the artist can be found in a title and duet detection knows which
 * voices to expect. Not exhaustive: unknown singers fall back to the uploader and to pitch alone.
 */
const MALE_SINGERS = [
  'Arijit Singh', 'Atif Aslam', 'Sonu Nigam', 'Kishore Kumar', 'Mohammed Rafi', 'Mohd Rafi', 'Mukesh', 'Udit Narayan',
  'Kumar Sanu', 'Jubin Nautiyal', 'KK', 'Shaan', 'Armaan Malik', 'Darshan Raval', 'Mohit Chauhan', 'Rahat Fateh Ali Khan',
  'Nusrat Fateh Ali Khan', 'Vishal Dadlani', 'Shankar Mahadevan', 'Javed Ali',
  'Sachet Tandon', 'B Praak', 'Diljit Dosanjh', 'Guru Randhawa', 'Mika Singh', 'Kailash Kher', 'Papon', 'Ankit Tiwari',
  'Vishal Mishra', 'Sukhwinder Singh', 'Lucky Ali', 'Jagjit Singh', 'Ghulam Ali', 'Mehdi Hassan',
  'Pankaj Udhas', 'Hariharan', 'Roop Kumar Rathod', 'Abhijeet', 'Abhijeet Bhattacharya', 'Kunal Ganjawala', 'Benny Dayal',
  'Yo Yo Honey Singh', 'Honey Singh', 'Badshah', 'AP Dhillon', 'Anuv Jain', 'Prateek Kuhad',
  'Stebin Ben', 'Raghav Chaitanya', 'Javed Bashir', 'Mohammed Irfan', 'Altamash Faridi',
  'Nakash Aziz', 'Dev Negi', 'Amit Mishra', 'Arman Malik', 'Shafqat Amanat Ali', 'Kamaal Khan', 'Manna Dey', 'Hemant Kumar',
  'Talat Mahmood', 'Suresh Wadkar', 'Sidhu Moose Wala', 'Karan Aujla', 'Ammy Virk', 'Gurdas Maan',
];
const FEMALE_SINGERS = [
  'Shreya Ghoshal', 'Lata Mangeshkar', 'Asha Bhosle', 'Alka Yagnik', 'Sunidhi Chauhan', 'Neha Kakkar', 'Palak Muchhal',
  'Tulsi Kumar', 'Parampara Tandon', 'Parampara Thakur', 'Shilpa Rao', 'Monali Thakur', 'Asees Kaur', 'Dhvani Bhanushali',
  'Jonita Gandhi', 'Nikhita Gandhi', 'Kavita Krishnamurthy', 'Kavita Krishnamurti', 'Anuradha Paudwal', 'Sadhana Sargam',
  'Kanika Kapoor', 'Neeti Mohan', 'Shalmali Kholgade', 'Harshdeep Kaur', 'Antara Mitra', 'Akasa Singh', 'Prakriti Kakar',
  'Sukriti Kakar', 'Jasleen Royal', 'Rekha Bhardwaj', 'Kavita Seth', 'Geeta Dutt', 'Shamshad Begum', 'Suman Kalyanpur',
  'Hema Sardesai', 'Richa Sharma', 'Mahalakshmi Iyer', 'Shweta Mohan', 'Chinmayi', 'Chinmayi Sripaada', 'Madhushree',
  'Sanah Moidutty', 'Arunita Kanjilal', 'Sona Mohapatra', 'Mamta Sharma', 'Nooran Sisters', 'Shashaa Tirupati', 'Zara Khan',
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SINGERS = [
  ...MALE_SINGERS.map((name) => ({ name, gender: 'male' as const })),
  ...FEMALE_SINGERS.map((name) => ({ name, gender: 'female' as const })),
]
  // Longest first, so "Abhijeet Bhattacharya" wins over "Abhijeet".
  .sort((a, b) => b.name.length - a.name.length)
  .map((s) => ({ ...s, re: new RegExp(`(^|[^\\p{L}])${escapeRe(s.name).replace(/\\\.\s*|\s+/g, '[.\\s]*')}(?=$|[^\\p{L}])`, 'iu') }));

export interface SingersFound {
  /** Canonical names in the order they appear. */
  names: string[];
  genders: ('male' | 'female')[];
}

/** Known singers named in `text` (a video title, an artist string). */
export function singersIn(text: string): SingersFound {
  let rest = ` ${text} `;
  const found: { name: string; gender: 'male' | 'female'; at: number }[] = [];
  for (const s of SINGERS) {
    const m = s.re.exec(rest);
    if (!m) continue;
    found.push({ name: s.name, gender: s.gender, at: m.index });
    rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
  }
  found.sort((a, b) => a.at - b.at);
  return { names: found.map((f) => f.name), genders: [...new Set(found.map((f) => f.gender))] };
}

// ---------- title cleanup ----------

/** Music labels and big channels whose name says nothing about the singer. */
const LABELS = [
  'T-Series', 'TSeries', 'T Series', 'Zee Music Company', 'Zee Music', 'Sony Music India', 'SonyMusicIndiaVEVO', 'Sony Music',
  'Tips Official', 'Tips Music', 'Tips Films', 'Saregama Music', 'Saregama', 'YRF', 'Yash Raj Films', 'Eros Now Music', 'Eros Now',
  'Speed Records', 'Times Music', 'Venus', 'Shemaroo', 'Ultra Bollywood', 'Goldmines', 'Junglee Music', 'Desi Music Factory',
  'White Hill Music', 'Universal Music India', 'Dharma Productions', 'Red Chillies Entertainment', 'Aditya Music', 'Lahari Music',
  'VYRL Originals', 'Bollywood Classics', 'Rajshri', 'Ishtar Music',
];
const LABEL_RE = new RegExp(`(^|[^\\p{L}])(${LABELS.map((l) => escapeRe(l).replace(/\s+/g, '\\s*')).join('|')})(?=$|[^\\p{L}])`, 'giu');

/** Words and phrases that describe the video rather than the song. Longest phrases first. */
const NOISE_PHRASES = [
  'official full video song', 'full video song', 'official music video', 'official lyric video', 'official lyrical video',
  'official video song', 'official audio song', 'lyrical video song', 'lyrical video', 'lyric video', 'lyrics video',
  'video lyrics', 'with lyrics', 'full audio song', 'full song', 'full video', 'video song', 'audio song', 'official video',
  'official audio', 'music video', 'slowed and reverb', 'slowed reverb', 'slowed', 'reverb', 'lo-fi', 'lofi', 'lyrical',
  'lyrics', 'lyric', 'official', 'video', 'audio', 'full hd', 'hd', '4k', '8k', '1080p', '720p', 'hq', 'new song', 'latest song',
  'hindi songs', 'hindi song', 'bollywood songs', 'bollywood song', 'romantic song', 'sad song', 'songs', 'song',
  'पूरा वीडियो गाना', 'पूरा गाना', 'बोल के साथ', 'वीडियो गाना', 'एचडी', 'का गाना', 'गाना', 'वीडियो',
];
const NOISE_RE = new RegExp(`(^|[^\\p{L}\\p{N}])(${NOISE_PHRASES.map((p) => escapeRe(p).replace(/\s+/g, '\\s*[+&]?\\s*')).join('|')})(?=$|[^\\p{L}\\p{N}])`, 'giu');

const BRACKETS_RE = /\([^)]*\)|\[[^\]]*\]|\{[^}]*\}|【[^】]*】|「[^」]*」/g;
const EDGE_PUNCT_RE = /^[\s\-–—:|,.;'"“”‘’!_*~/\\]+|[\s\-–—:|,.;'"“”‘’!_*~/\\]+$/g;

/** `s` without brackets, hashtags, label names, video words and years. */
export function stripNoise(s: string): string {
  return s
    .replace(BRACKETS_RE, ' ')
    .replace(/[@#][\p{L}\p{N}_]+/gu, ' ')
    .replace(LABEL_RE, '$1 ')
    .replace(NOISE_RE, '$1 ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(EDGE_PUNCT_RE, '')
    .trim();
}

const titleCase = (s: string) => s.replace(/\p{L}[\p{L}']*/gu, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());

/** True when `s` is only singers' names ("Arijit Singh, Shreya Ghoshal"). */
function isCreditsOnly(s: string): boolean {
  let rest = ` ${s} `;
  for (const singer of SINGERS) rest = rest.replace(new RegExp(singer.re.source, 'giu'), '$1 ');
  return stripNoise(rest.replace(/[,&]|\b(and|ft|feat|featuring)\b\.?/gi, ' ')) === '';
}

/** The song name from a video title, without movie names, credits, labels and video words where they can be told apart. */
export function cleanTitle(raw: string): string {
  // '"Tum Hi Ho" Aashiqui 2 Full Song …': a quoted name up front is the song.
  const quoted = /^\s*["“]([^"“”]{2,80})["”]/.exec(raw);
  if (quoted && stripNoise(quoted[1])) raw = quoted[1];
  const segments = raw
    .replace(BRACKETS_RE, ' ')
    .split(/\s*[|｜•]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  let best = '';
  for (const seg of segments) {
    let s = seg;
    // "Movie: Song" or "Full Song: Song" → the part after the colon; "Song Full Song : Singer" → the part before.
    const colon = s.split(/\s*:\s+|\s*:\s*(?=\p{Lu})/u);
    if (colon.length > 1) {
      const after = stripNoise(colon.slice(1).join(' '));
      if (after && !isCreditsOnly(after)) s = colon.slice(1).join(' ');
      else if (after && stripNoise(colon[0])) s = colon[0];
    }
    // "Singer - Song" → right; "Song - Movie" → left.
    const dash = s.split(/\s+[-–—]\s+/);
    if (dash.length > 1) s = singersIn(dash[0]).names.length && stripNoise(dash.slice(1).join(' ')) ? dash.slice(1).join(' - ') : dash[0];
    // A segment that is only singers' names is credits, not the title.
    const cleaned = stripNoise(s);
    if (!cleaned || isCreditsOnly(cleaned)) continue;
    best = cleaned;
    break;
  }
  if (!best) best = stripNoise(raw) || raw.trim();
  // Emoji are decoration ("Likhe Jo Khat Tujhe 💌").
  best = best.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, ' ').replace(/\s+/g, ' ').trim() || best;
  const letters = best.replace(/[^\p{L}]/gu, '');
  if (letters && /[A-Za-z]/.test(letters) && (letters === letters.toLowerCase() || letters === letters.toUpperCase())) best = titleCase(best);
  return best.slice(0, 120);
}

/** The singer(s) named in the title, else the uploader (labels and "- Topic" suffixes handled). */
export function guessArtist(rawTitle: string, uploader?: string | null): string {
  const singers = singersIn(rawTitle).names;
  if (singers.length) return singers.slice(0, 2).join(', ');
  const up = (uploader ?? '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  const fromUploader = singersIn(up).names;
  if (fromUploader.length) return fromUploader.slice(0, 2).join(', ');
  return up || 'Unknown artist';
}

/** A search entry as a CatalogHit; undefined for live streams, Shorts, long mixes and broken entries. */
export function hitFromEntry(e: YtEntry): CatalogHit | undefined {
  if (!e.id || !/^[A-Za-z0-9_-]{11}$/.test(e.id) || !e.title) return undefined;
  if (e.live_status && e.live_status !== 'not_live' && e.live_status !== 'was_live') return undefined;
  const durationMs = Math.round((e.duration ?? 0) * 1000);
  if (durationMs < MIN_SONG_MS || durationMs > MAX_SONG_MS) return undefined;
  return {
    videoId: e.id,
    title: cleanTitle(e.title),
    artist: guessArtist(e.title, e.uploader ?? e.channel),
    originalTitle: e.title,
    durationMs,
    thumbnailUrl: thumbnailUrl(e.id),
  };
}

/** Biases a search to songs: adds "song" unless the query already says song/lyrics/audio. */
export function searchQuery(q: string): string {
  const t = q.trim().replace(/\s+/g, ' ');
  return /\b(song|songs|lyrics?|lyrical|audio|gaana|gana)\b/i.test(t) ? t : `${t} song`;
}

// ---------- yt-dlp ----------

export interface YtDlpOptions {
  bin?: string;
  runner?: ProcessRunner;
  searchTimeoutMs?: number;
  infoTimeoutMs?: number;
  downloadTimeoutMs?: number;
  /**
   * Player clients to ask for the audio when the default ones meet YouTube's bot check (passed as
   * `--extractor-args youtube:player_client=...`). Default: tv, android_vr, web_safari, mweb. Empty: no second try.
   */
  fallbackClients?: string[];
  /** For the oEmbed lookup in infoBySearch (tests). */
  fetch?: typeof fetch;
}

/** A video's title from YouTube's oEmbed endpoint (no duration; answers where yt-dlp is refused). */
export async function oembedTitle(videoId: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(videoId))}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new Error(`Looking up the video failed: ${err instanceof Error ? err.message : err}`);
  }
  // 401/403: embedding is off, 404: no such video.
  if (res.status === 404 || res.status === 400) throw new Error('Looking up the video failed: Video unavailable.');
  if (!res.ok) throw new Error(`Looking up the video failed (HTTP ${res.status}).`);
  const body = (await res.json().catch(() => ({}))) as { title?: unknown };
  if (typeof body.title !== 'string' || !body.title.trim()) throw new Error('Looking up the video failed: no title.');
  return body.title;
}

export const FALLBACK_CLIENTS = ['tv', 'android_vr', 'web_safari', 'mweb'];
const BOT_CHECK_RE = /not a bot|sign in to confirm/i;

const BASE_ARGS = ['--ignore-config', '--no-warnings', '--no-progress'];

export class YtDlp {
  private bin: string;
  private run: ProcessRunner;

  constructor(private opts: YtDlpOptions = {}) {
    this.bin = opts.bin ?? 'yt-dlp';
    this.run = opts.runner ?? spawnRunner;
  }

  private async json(args: string[], timeoutMs: number, what: string): Promise<unknown> {
    let res;
    try {
      res = await this.run(this.bin, args, { timeoutMs });
    } catch (err) {
      throw new Error(`${what} could not start yt-dlp: ${err instanceof Error ? err.message : err}`);
    }
    if (res.timedOut) throw new Error(`${what} took too long.`);
    if (res.code !== 0) throw new Error(`${what} failed: ${lastErrorLine(res.stderr) || `yt-dlp exited with ${res.code}`}`);
    try {
      return JSON.parse(res.stdout);
    } catch {
      throw new Error(`${what} returned something unreadable.`);
    }
  }

  /** Up to 10 song-length results for `q`. */
  async search(q: string): Promise<CatalogHit[]> {
    const body = (await this.json([...BASE_ARGS, '--flat-playlist', '-J', '--', `ytsearch10:${searchQuery(q)}`], this.opts.searchTimeoutMs ?? 20_000, 'Song search')) as {
      entries?: YtEntry[];
    };
    const hits: CatalogHit[] = [];
    for (const e of body?.entries ?? []) {
      const hit = hitFromEntry(e);
      if (hit && !hits.some((h) => h.videoId === hit.videoId)) hits.push(hit);
    }
    return hits.slice(0, 10);
  }

  /** Title, duration and uploader of one video (no download). */
  async info(videoId: string): Promise<YtEntry> {
    return (await this.json([...BASE_ARGS, '--no-playlist', '--skip-download', '-J', '--', watchUrl(videoId)], this.opts.infoTimeoutMs ?? 30_000, 'Looking up the video')) as YtEntry;
  }

  /**
   * The video's search entry (title, duration, uploader), found by searching for its id. YouTube
   * answers searches where it refuses the video page itself, so this still works when info() is blocked.
   */
  async infoBySearch(videoId: string): Promise<YtEntry> {
    const find = async (q: string) => {
      const body = (await this.json([...BASE_ARGS, '--flat-playlist', '-J', '--', `ytsearch10:${q}`], this.opts.searchTimeoutMs ?? 20_000, 'Looking up the video')) as {
        entries?: YtEntry[];
      };
      return (body?.entries ?? []).find((x) => x.id === videoId && x.title);
    };
    const byId = await find(`"${videoId}"`).catch(() => undefined);
    if (byId) return byId;
    // Searching for an id finds only some videos; its title (from oEmbed, which is not blocked) finds the rest.
    const title = await oembedTitle(videoId, this.opts.fetch);
    const byTitle = await find(title);
    if (!byTitle) throw new Error('Looking up the video failed: search did not find it.');
    return byTitle;
  }

  /**
   * Downloads the best audio stream into `dir` and returns its path. `onProgress` gets 0..1.
   * When YouTube asks for a bot check, tries once more as other player clients.
   */
  async downloadAudio(videoId: string, dir: string, onProgress?: (fraction: number) => void): Promise<string> {
    try {
      return await this.downloadWith(videoId, dir, [], onProgress);
    } catch (err) {
      const clients = this.opts.fallbackClients ?? FALLBACK_CLIENTS;
      if (!clients.length || !BOT_CHECK_RE.test(err instanceof Error ? err.message : String(err))) throw err;
      return this.downloadWith(videoId, dir, ['--extractor-args', `youtube:player_client=${clients.join(',')}`], onProgress);
    }
  }

  private async downloadWith(videoId: string, dir: string, extra: string[], onProgress?: (fraction: number) => void): Promise<string> {
    const args = [
      ...extra,
      '--ignore-config',
      '--no-warnings',
      '--no-playlist',
      '--newline',
      '-f',
      'bestaudio/best',
      '--max-filesize',
      '150M',
      '-o',
      join(dir, 'source.%(ext)s'),
      '--',
      watchUrl(videoId),
    ];
    const res = await this.run(this.bin, args, {
      timeoutMs: this.opts.downloadTimeoutMs ?? 300_000,
      onLine: (line) => {
        const m = /^\[download\]\s+([\d.]+)%/.exec(line);
        if (m) onProgress?.(Math.min(1, Number(m[1]) / 100));
      },
    });
    if (res.timedOut) throw new Error('Downloading the song took too long.');
    if (res.code !== 0) throw new Error(`Could not download the song: ${lastErrorLine(res.stderr) || `yt-dlp exited with ${res.code}`}`);
    const file = (await readdir(dir)).find((f) => f.startsWith('source.') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (!file) throw new Error('Could not download the song: yt-dlp wrote no audio file.');
    return join(dir, file);
  }
}

/** What RemoteYouTube needs from the stem-split client (StemSplitClient in music/split.ts). */
export interface RemoteYouTubeClient {
  youtubeInfo(videoId: string): Promise<Record<string, unknown>>;
  youtubeAudio(videoId: string): Promise<{ bytes: Uint8Array; ext: string }>;
}

/**
 * Video lookups and audio downloads done by yt-dlp on the GPU box (CATALOG_DOWNLOAD=split), for a
 * server whose address YouTube blocks. Search stays with the local yt-dlp, which YouTube allows.
 */
export class RemoteYouTube {
  constructor(private client: RemoteYouTubeClient) {}

  async info(videoId: string): Promise<YtEntry> {
    return (await this.client.youtubeInfo(videoId)) as YtEntry;
  }

  /** Same contract as YtDlp.downloadAudio; progress jumps to 1 when the file has arrived. */
  async downloadAudio(videoId: string, dir: string, onProgress?: (fraction: number) => void): Promise<string> {
    let got;
    try {
      got = await this.client.youtubeAudio(videoId);
    } catch (err) {
      throw new Error(`Could not download the song: ${err instanceof Error ? err.message : err}`);
    }
    const file = join(dir, `source.${got.ext}`);
    await writeFile(file, got.bytes);
    onProgress?.(1);
    return file;
  }
}

// ---------- ffmpeg ----------

/** Decodes `src` to 16-bit 44.1 kHz stereo FLAC at `dst` (what the stem splitter takes). */
export async function toFlac(src: string, dst: string, opts: { bin?: string; runner?: ProcessRunner; timeoutMs?: number } = {}): Promise<void> {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vn', '-ac', '2', '-ar', '44100', '-sample_fmt', 's16', '-t', String(MAX_SONG_MS / 1000), '-c:a', 'flac', dst];
  const res = await (opts.runner ?? spawnRunner)(opts.bin ?? 'ffmpeg', args, { timeoutMs: opts.timeoutMs ?? 120_000 });
  if (res.timedOut) throw new Error('Converting the song took too long.');
  if (res.code !== 0) throw new Error(`Could not convert the song: ${lastErrorLine(res.stderr) || `ffmpeg exited with ${res.code}`}`);
}
