/**
 * JioSaavn as a second place to get a catalog song's audio, for when YouTube will not hand it over
 * (it asks this office's and the server's addresses to "sign in to confirm you're not a bot").
 * Uses JioSaavn's own web API (unofficial, no account): search for the song by name and singer,
 * pick the result that is the same recording, and download its AAC file.
 *
 * PRIVATE TESTING ONLY, like the YouTube import: the songs are copyrighted.
 */
import { createDecipheriv } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { singersIn, stripNoise } from './youtube.ts';

/** What we know about the song we want (from the YouTube search hit). */
export interface WantedSong {
  title: string;
  artist: string;
  /** The video's own title: names the film, the singers and versions like "Lofi". */
  originalTitle?: string;
  /** The video's length; a music video often runs longer or shorter than the song, so only a hint. */
  durationMs?: number;
}

export interface SaavnSong {
  id: string;
  title: string;
  album: string;
  /** Primary, featured and other credited artists. */
  artists: string[];
  durationMs: number;
  /** encrypted_media_url: DES-encrypted link to the 96 kbps file. */
  encryptedUrl: string;
  has320: boolean;
}

export interface JioSaavnOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Per request (search, token). Default 15 s. */
  timeoutMs?: number;
  /** For the audio file. Default 120 s. */
  downloadTimeoutMs?: number;
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
/** The key JioSaavn's web player decrypts media URLs with. */
const MEDIA_KEY = '38346591';
const MIN_AUDIO_BYTES = 100_000;
const MAX_AUDIO_BYTES = 150 << 20;

/**
 * The media URL hidden in `encrypted` (base64 of DES-ECB). Node's OpenSSL 3 has no single DES, but
 * triple DES with the key three times over is the same cipher.
 */
export function decryptMediaUrl(encrypted: string): string {
  const d = createDecipheriv('des-ede3', Buffer.from(MEDIA_KEY.repeat(3)), null);
  return Buffer.concat([d.update(Buffer.from(encrypted, 'base64')), d.final()]).toString('utf8');
}

/** The file's URL at each bitrate worth trying, best first. */
export function bitrateUrls(url: string, has320: boolean): string[] {
  const m = /_(96|160|320|48|12)\.(mp4|m4a)(\?.*)?$/.exec(url);
  if (!m) return [url];
  const at = (b: number) => url.slice(0, m.index) + `_${b}.${m[2]}` + (m[3] ?? '');
  return [...new Set([...(has320 ? [at(320)] : []), at(160), at(96), url])];
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", '#039': "'", '#39': "'", lt: '<', gt: '>', nbsp: ' ' };
const unescapeHtml = (s: string) => s.replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m);

interface RawArtist {
  name?: string;
}
interface RawResult {
  id?: string;
  title?: string;
  type?: string;
  more_info?: {
    album?: string;
    duration?: string | number;
    encrypted_media_url?: string;
    '320kbps'?: string | boolean;
    artistMap?: { primary_artists?: RawArtist[]; featured_artists?: RawArtist[]; artists?: RawArtist[] };
  };
}

export function songFromResult(r: RawResult): SaavnSong | undefined {
  const m = r.more_info;
  if (!r.id || !r.title || !m?.encrypted_media_url || (r.type && r.type !== 'song')) return undefined;
  const map = m.artistMap ?? {};
  const artists = [...new Set([...(map.primary_artists ?? []), ...(map.featured_artists ?? []), ...(map.artists ?? [])].map((a) => unescapeHtml(a.name ?? '').trim()).filter(Boolean))];
  return {
    id: r.id,
    title: unescapeHtml(r.title),
    album: unescapeHtml(m.album ?? ''),
    artists,
    durationMs: Math.round(Number(m.duration ?? 0) * 1000) || 0,
    encryptedUrl: m.encrypted_media_url,
    has320: m['320kbps'] === true || m['320kbps'] === 'true',
  };
}

// ---------- matching ----------

const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v',
  श: 'sh', ष: 'sh', स: 's', ह: 'h', क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f', य़: 'y',
};
const NUKTA: Record<string, string> = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f' };
const VOWELS: Record<string, string> = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
const MATRAS: Record<string, string> = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };

/**
 * Hindi in Devanagari as rough Latin ("पल पल दिल के पास" → "pal pal dil ke paas"), enough to compare
 * a YouTube title written in Hindi with JioSaavn's romanised one. The last inherent "a" of a word
 * is dropped; others stay ("रहती" → "rahatee"), which the letter-pair comparison forgives.
 */
export function romanise(text: string): string {
  if (!/[ऀ-ॿ]/.test(text)) return text;
  const chars = [...text.normalize('NFC')];
  let out = '';
  let word = '';
  let syllables = 0;
  let pendingA = false;
  const endWord = () => {
    if (pendingA && syllables > 1) word = word.slice(0, -1);
    out += word;
    word = '';
    syllables = 0;
    pendingA = false;
  };
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const cons = CONSONANTS[c];
    if (cons !== undefined) {
      const nukta = chars[i + 1] === '़';
      word += nukta ? (NUKTA[c] ?? cons) : cons;
      if (nukta) i++;
      const next = chars[i + 1];
      syllables++;
      pendingA = false;
      if (next !== undefined && MATRAS[next] !== undefined) {
        word += MATRAS[next];
        i++;
      } else if (next === '्') {
        i++; // virama: no vowel
        syllables--;
      } else {
        word += 'a';
        pendingA = true;
      }
      continue;
    }
    if (VOWELS[c] !== undefined) {
      word += VOWELS[c];
      syllables++;
      pendingA = false;
    } else if (c === 'ं' || c === 'ँ') {
      word += 'n';
      pendingA = false;
    } else if (c === 'ः') {
      word += 'h';
      pendingA = false;
    } else if (c === 'ॐ') {
      word += 'om';
      syllables++;
    } else if (c >= '०' && c <= '९') {
      word += String(c.charCodeAt(0) - 0x966);
    } else if (/[ऀ-ॿ]/.test(c)) {
      // danda and other signs: a break
      endWord();
      out += ' ';
    } else {
      endWord();
      out += c;
    }
  }
  endWord();
  return out;
}

/** Lower case, no accents ("Brahmāstra"), Hindi romanised, letters and digits only. */
const norm = (s: string) =>
  romanise(s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** For comparing spellings: one way to write the long vowels ("paas" / "pas", "hee" / "hi") and "jay" / "jai". */
const squash = (s: string) =>
  s
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/w/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/ay\b/g, 'ai');
const words = (s: string) => squash(norm(s)).split(' ').filter(Boolean);
const compact = (s: string) => words(s).join('');
const BRACKETS = /\([^)]*\)|\[[^\]]*\]/g;

/** Words that mark another take on the song than the one in the film. */
const VERSION_RE = /\b(remix|remixed|lofi|lo fi|flip|reprise|unplugged|slowed|reverb|sped up|cover|instrumental|karaoke|acoustic|mashup|mash up|live|reprised|female version|male version|mix|jhankar)\b/;

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
}

/** Dice similarity of letter pairs, 0..1: forgiving of spellings ("Kishore" / "किशोर"). */
export function similarity(a: string, b: string): number {
  const x = compact(a);
  const y = compact(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let both = 0;
  for (const [k, n] of bx) both += Math.min(n, by.get(k) ?? 0);
  return (2 * both) / (x.length - 1 + (y.length - 1));
}

/**
 * Old songs go by their first line on YouTube and by a short name on JioSaavn ("Lag Ja Gale Ki Phir
 * Ye Haseen Raat Ho Na Ho" / "Lag Ja Gale Se Phir"): the share of the short name's words found in
 * the long one, when both start alike.
 */
export function wordCoverage(long: string, short: string): number {
  const w = words(long);
  const c = words(short);
  if (!c.length || (c.length < 2 && c[0].length < 4) || w.length <= c.length) return 0;
  if (w[0] !== c[0]) {
    // The whole short name somewhere inside ("Aashiqui 2 Tum Hi Ho" / "Tum Hi Ho"): a little less sure.
    return ` ${w.join(' ')} `.includes(` ${c.join(' ')} `) ? 0.95 : 0;
  }
  const have = new Set(w);
  return c.filter((x) => have.has(x)).length / c.length;
}

/** `text` without the words of `names` ("295 Sidhu Moose Wala" → "295"). */
function withoutNames(text: string, names: string[]): string {
  let t = ` ${words(text).join(' ')} `;
  for (const n of names) {
    const w = words(n).join(' ');
    if (w.length >= 3) t = t.split(` ${w} `).join(' ');
  }
  return t.trim();
}

/** True when a run of words in `credits` spells `name` (forgiving: "किशोर कुमार" is Kishore Kumar). */
function credited(name: string, credits: string[]): boolean {
  const n = words(name);
  if (!n.length || n.join('').length < 3) return false;
  const want = n.join(' ');
  for (let i = 0; i + n.length <= credits.length; i++) {
    const run = credits.slice(i, i + n.length).join(' ');
    if (run === want || (want.length >= 5 && similarity(run, want) >= 0.8)) return true;
  }
  return false;
}

/**
 * Names the song might go by: the cleaned title first, then the parts of the video's own title
 * ("Ed Sheeran - Shape of You (Lyrics)", "ब्लैकमेल - पल पल दिल के पास - किशोर कुमार"). Rank 0: as
 * likely as the cleaned title (the other side of "Imagine Dragons - Believer", which may be the
 * song); rank 1: another part of the title (often the film or the cast).
 */
export function rankedTitles(want: WantedSong): { text: string; rank: 0 | 1 }[] {
  // Parts that are only names are credits, not titles.
  const names = [...want.artist.split(/\s*,\s*/), ...singersIn(want.originalTitle ?? '').names];
  const out: { text: string; rank: 0 | 1 }[] = [{ text: want.title.trim(), rank: 0 }];
  for (const segment of (want.originalTitle ?? '').replace(BRACKETS, ' ').split(/\s*[|｜•]\s*/)) {
    const parts = segment
      .split(/\s*:\s+|\s+[-–—]\s+/)
      .map((p) => stripNoise(p).trim())
      .filter((p) => p && words(p).length <= 10 && withoutNames(p, names));
    const holdsTitle = parts.some((p) => similarity(p, want.title) >= 0.9);
    for (const text of parts) {
      const rank = holdsTitle ? 0 : 1;
      const seen = out.find((o) => o.text === text);
      if (!seen) out.push({ text, rank });
      else if (rank < seen.rank) seen.rank = rank;
    }
  }
  return out.filter((o) => o.text).slice(0, 6);
}

export const titleOptions = (want: WantedSong) => rankedTitles(want).map((o) => o.text);

export interface ScoredSong {
  song: SaavnSong;
  score: number;
  title: number;
  /** How many of the song's credited artists the video names. */
  artists: number;
  /** Matched by a part of the video's title other than the cleaned title. */
  byOther: boolean;
  /** Marked down as a live album or a short version. */
  doubtful: boolean;
}

/** "(From "Brahmastra")" → "brahmastra"; other film / soundtrack wording dropped. */
const filmName = (s: string) => words(s.replace(/\bfrom\b|original motion picture soundtrack|soundtrack|\bost\b/gi, ' ')).join(' ');

/**
 * How well `song` fits what we want; undefined when it is not the same song. Two different songs
 * often share a name ("Khairiyat" from Chhichhore and from Gadar 2), so the credits, the film and
 * the bracketed extras decide between them; the length only a little (videos run long or short).
 */
export function scoreSong(want: WantedSong, song: SaavnSong): ScoredSong | undefined {
  const wantText = ` ${words(`${want.title} ${want.originalTitle ?? ''}`).join(' ')} `;
  // A remix or lofi take only when the video is that take too.
  for (const m of norm(song.title).matchAll(new RegExp(VERSION_RE.source, 'g'))) {
    if (!wantText.includes(` ${squash(m[1])} `)) return undefined;
  }
  const credits = words(`${want.artist} ${want.originalTitle ?? ''}`);
  const artists = song.artists.filter((a) => credited(a, credits)).length;
  // The artist may be only the uploader; a singer we know by name is a firm credit, and must be on
  // the song itself (JioSaavn also credits the actors and the lyricist).
  const known = singersIn(`${want.artist} ${want.originalTitle ?? ''}`).names;
  if (known.length && !known.some((k) => song.artists.some((a) => credited(a, words(k))))) return undefined;

  // Titles compared without anyone's name in them: "295 Sidhu Moose Wala" is not "Sidhu Moose Wala (Rap Song)".
  const names = [...song.artists, ...known, ...want.artist.split(/\s*,\s*/)];
  const cand = withoutNames(song.title.replace(BRACKETS, ' '), names);
  if (!cand) return undefined;
  let title = 0;
  let byOther = false;
  const film = filmName(song.album);
  for (const [i, { text: option, rank }] of rankedTitles(want).entries()) {
    const t = withoutNames(option, names);
    if (!t) continue;
    // A part of the video's title that is this song's album is the film's name, not the song's.
    if (i > 0 && film && similarity(t, film) >= 0.9) continue;
    // A shorter name inside a longer title ("Lover" in "LOVER Intense") only with a singer to back it.
    const score = Math.max(similarity(t, cand), artists ? 0.95 * wordCoverage(t, cand) : 0);
    // Other parts of the video's title may be the film or the cast: they count only with a singer to back them.
    if (i > 0 && !artists) continue;
    if (score > title || (score === title && byOther && rank === 0)) {
      title = score;
      byOther = rank > 0;
    }
  }
  // Without a singer to check, only a near-exact title will do.
  if (title < (artists ? 0.72 : 0.9)) return undefined;
  let score = title + (artists ? 0.3 + 0.1 * Math.min(artists, 3) : 0);
  let doubtful = false;
  if (want.durationMs && song.durationMs) {
    const off = Math.abs(want.durationMs - song.durationMs);
    score += off <= 15_000 ? 0.2 : off <= 45_000 ? 0.1 : 0;
    // Videos run long (a story before the song) or short (a cut), but a track at half the video's
    // length is a teaser or a short version.
    if (song.durationMs < 0.6 * want.durationMs) {
      score -= 0.3;
      doubtful = true;
    }
  }
  // "Tour Collection: Live", "Lofi Hits": an album of other takes.
  for (const m of norm(song.album).matchAll(new RegExp(VERSION_RE.source, 'g'))) {
    if (!wantText.includes(` ${squash(m[1])} `)) {
      score -= 0.3;
      doubtful = true;
    }
  }
  // The film's name as the album is a good sign.
  if (film.length >= 4 && wantText.includes(` ${film} `)) score += 0.2;
  // Bracketed extras: "(From "Chhichhore")" and "(Bonus Track)" count when the video says so too.
  for (const [extra] of song.title.matchAll(BRACKETS)) {
    const x = filmName(extra);
    if (!x) continue;
    // A film the video doesn't name says nothing; another extra ("Bonus Track") counts against.
    score += wantText.includes(` ${x} `) ? 0.15 : /\bfrom\b/i.test(extra) ? 0 : -0.05;
  }
  return { song, score, title, artists, byOther, doubtful };
}

/**
 * The best fit among `songs`, or undefined when none is the song. A song matched by the cleaned
 * title beats one matched by another part of the video's title (often the film: its title track
 * is another song).
 */
export function pickSong(want: WantedSong, songs: SaavnSong[]): SaavnSong | undefined {
  return bestFit(want, songs)?.song;
}

function bestFit(want: WantedSong, songs: SaavnSong[]): ScoredSong | undefined {
  const scored = songs.map((s) => scoreSong(want, s)).filter((s): s is ScoredSong => !!s);
  scored.sort((a, b) => Number(a.byOther) - Number(b.byOther) || b.score - a.score);
  return scored[0];
}

/** Search texts to try, most specific first (JioSaavn's search reads Hindi script too). */
export function queriesFor(want: WantedSong): string[] {
  // A singer named in the title says more than the uploader (often a label).
  const known = singersIn(`${want.artist} ${want.originalTitle ?? ''}`).names[0];
  const artist = known ?? (want.artist && !/^unknown artist$/i.test(want.artist) ? want.artist.split(/\s*,\s*/)[0] : '');
  const [title, ...others] = titleOptions(want);
  // A long first-line title finds nothing; its first words do.
  const head = title.split(/\s+/).length > 4 ? title.split(/\s+/).slice(0, 3).join(' ') : '';
  const qs = [artist ? `${title} ${artist}` : '', title, head && artist ? `${head} ${artist}` : '', head, ...others.flatMap((o) => [artist ? `${o} ${artist}` : '', o])];
  // No emoji or other symbols: they only confuse the search.
  const clean = (q: string) => q.replace(/[^\p{L}\p{M}\p{N}\s&'.,-]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...new Set(qs.map(clean).filter(Boolean))].slice(0, 8);
}

// ---------- client ----------

export class JioSaavn {
  private baseUrl: string;
  private fetch: typeof fetch;

  constructor(private opts: JioSaavnOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? 'https://www.jiosaavn.com').replace(/\/+$/, '');
    this.fetch = opts.fetch ?? fetch;
  }

  private async api(params: Record<string, string>, what: string): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/api.php`);
    for (const [k, v] of Object.entries({ _format: 'json', _marker: '0', api_version: '4', ctx: 'web6dot0', ...params })) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await this.fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000) });
    } catch (err) {
      throw new Error(`JioSaavn ${what} failed: ${err instanceof Error ? err.message : err}`);
    }
    if (!res.ok) throw new Error(`JioSaavn ${what} failed (HTTP ${res.status}).`);
    try {
      return JSON.parse(await res.text());
    } catch {
      throw new Error(`JioSaavn ${what} returned something unreadable.`);
    }
  }

  async search(q: string): Promise<SaavnSong[]> {
    const body = (await this.api({ __call: 'search.getResults', n: '10', p: '1', q }, 'search')) as { results?: RawResult[] };
    return (body?.results ?? []).map(songFromResult).filter((s): s is SaavnSong => !!s);
  }

  /** The song on JioSaavn that is `want`; throws NoMatchError when there is none. */
  async find(want: WantedSong): Promise<SaavnSong> {
    const seen: SaavnSong[] = [];
    let best: ScoredSong | undefined;
    for (const q of queriesFor(want)) {
      const songs = await this.search(q);
      seen.push(...songs.filter((s) => !seen.some((x) => x.id === s.id)));
      best = bestFit(want, seen);
      // Sung by someone the video names: this recording. A match by name alone may be another
      // singer's version (devotional songs have dozens), so the other searches go first.
      if (best && best.artists > 0 && !best.byOther && !best.doubtful) return best.song;
    }
    if (best) return best.song;
    throw new NoMatchError(`"${want.title}" is not on JioSaavn.`);
  }

  /** JioSaavn's signed link for the file (another way in when the plain one is refused). */
  private async signedUrl(song: SaavnSong, bitrate: number): Promise<string | undefined> {
    const body = (await this.api({ __call: 'song.generateAuthToken', url: song.encryptedUrl, bitrate: String(bitrate) }, 'link').catch(() => undefined)) as
      | { auth_url?: string }
      | undefined;
    return typeof body?.auth_url === 'string' && /^https:\/\//.test(body.auth_url) ? body.auth_url : undefined;
  }

  private async fetchAudio(url: string, onProgress?: (fraction: number) => void): Promise<Uint8Array> {
    const res = await this.fetch(url, {
      headers: { 'User-Agent': UA, Referer: `${this.baseUrl}/` },
      signal: AbortSignal.timeout(this.opts.downloadTimeoutMs ?? 120_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (type && !/audio|video\/mp4|octet-stream/.test(type)) throw new Error(`not audio (${type})`);
    const total = Number(res.headers.get('content-length') ?? 0);
    if (total > MAX_AUDIO_BYTES) throw new Error('the file is too large');
    const chunks: Uint8Array[] = [];
    let got = 0;
    if (res.body) {
      for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
        chunks.push(chunk);
        got += chunk.length;
        if (got > MAX_AUDIO_BYTES) throw new Error('the file is too large');
        if (total) onProgress?.(Math.min(1, got / total));
      }
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.length < MIN_AUDIO_BYTES) throw new Error('the file is empty');
    return bytes;
  }

  /** Same contract as YtDlp.downloadAudio, for the song `want` rather than a video. */
  async downloadAudio(want: WantedSong, dir: string, onProgress?: (fraction: number) => void): Promise<string> {
    const song = await this.find(want);
    let urls: string[];
    try {
      urls = bitrateUrls(decryptMediaUrl(song.encryptedUrl), song.has320);
    } catch {
      urls = [];
    }
    const problems: string[] = [];
    const attempt = async (url: string) => {
      const bytes = await this.fetchAudio(url, onProgress);
      const file = join(dir, 'source.m4a');
      await writeFile(file, bytes);
      onProgress?.(1);
      return file;
    };
    for (const url of urls) {
      try {
        return await attempt(url);
      } catch (err) {
        problems.push(err instanceof Error ? err.message : String(err));
      }
    }
    for (const bitrate of song.has320 ? [320, 160] : [160]) {
      const signed = await this.signedUrl(song, bitrate);
      if (!signed) continue;
      try {
        return await attempt(signed);
      } catch (err) {
        problems.push(err instanceof Error ? err.message : String(err));
      }
    }
    throw new Error(`JioSaavn has "${song.title}" but its file could not be fetched (${[...new Set(problems)].join('; ') || 'no link'}).`);
  }
}

/** The song is not on JioSaavn: trying again will not help. */
export class NoMatchError extends Error {
  readonly permanent = true;
}
