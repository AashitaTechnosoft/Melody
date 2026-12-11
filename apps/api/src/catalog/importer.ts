/**
 * The `import_catalog` job's work for one song:
 *   LRCLIB lyrics (fail fast when there are none) → yt-dlp bestaudio → ffmpeg FLAC 44.1 kHz
 *   stereo → stem-split /split-audio?f0=1 (full, instrumental, vocals + vocal pitch) → line and word
 *   times by aligning the words to the vocal (align.ts; the LRC's own times when that isn't set up
 *   or can't be trusted, and then each line and word timed from the singing by Whisper, sync.ts) → lines,
 *   parts and notes from the pitch (analysis.ts), checked against who the song's details say sings
 *   (`voices`, the AI) → MP3s into AudioStorage under songs/<id>/, named like the ACE-Step provider's so key / tempo
 *   variants and song delete work the same.
 *
 * PRIVATE TESTING ONLY: downloading from YouTube breaks its terms and the songs' copyright.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Part, Song } from '../shared.ts';
import type { DuetLinesInput, SongVoicesGuess } from '../ai/service.ts';
import type { AudioStorage } from '../storage/storage.ts';
import type { GeneratedAudio, GenerationProgress } from '../music/provider.ts';
import type { SplitAudioResult, SplitTrack, StemSplitClient } from '../music/split.ts';
import { ACESTEP_LANGUAGE, songAudioPrefix } from '../music/acestep.ts';
import type { ImportOutcome } from '../jobs.ts';
import type { Hear } from '../music/timing.ts';
import { PitchTrack, analyseCatalogSong, checkVoices, latinShare, withGuessedParts } from './analysis.ts';
import { syncCatalogLines, wrongLyrics } from './sync.ts';
import { MIN_ALIGN_SCORE, entriesFromAlignment, judgeAlignment } from './align.ts';
import type { AlignResult, LyricsAligner } from './align.ts';
import { parseLrc } from './lrclib.ts';
import type { LrcEntry, LyricsSource, PlainCandidate } from './lrclib.ts';
import { singersIn } from './youtube.ts';
import type { WantedSong } from './saavn.ts';

/** What the importer needs from yt-dlp + ffmpeg (YtDlp / toFlac in youtube.ts; fakes in tests). */
export interface AudioFetcher {
  /**
   * Downloads the video's audio into `dir`; returns the file path. `onProgress` gets 0..1. `song`
   * names the song, so a source other than YouTube can find the same recording.
   */
  downloadAudio(videoId: string, dir: string, onProgress?: (fraction: number) => void, song?: WantedSong): Promise<string>;
  /** Converts `src` to 44.1 kHz stereo FLAC at `dst`. */
  toFlac(src: string, dst: string): Promise<void>;
}

export interface CatalogImporterDeps {
  fetcher: AudioFetcher;
  splitter: Pick<StemSplitClient, 'splitAudio' | 'gate' | 'download'>;
  lyrics: LyricsSource;
  /** Times the words against the vocal; without it songs keep their LRC times and only synced lyrics can be imported. */
  aligner?: LyricsAligner;
  storage: AudioStorage;
  /** Where temp download folders go. Default: the OS temp dir. */
  tmpRoot?: string;
  /** Expected split time for the progress bar (default 60 s for a 4-minute song). */
  expectedSplitMs?: (songMs: number) => number;
  /** Who the song's details say sings it (the verification layer); null when unknown. Must not throw. Without it songs stay unverified. */
  voices?: (song: Song) => Promise<SongVoicesGuess | null>;
  /** How long to wait for `voices` once the pitch is known (default VOICES_WAIT_MS). */
  voicesWaitMs?: number;
  /** Whose each line of a duet is, asked only when the details say duet and the pitch heard one voice (AiService.duetLines). */
  duetLines?: (input: DuetLinesInput) => Promise<Part[] | null>;
  /** How long to wait for `duetLines` (default DUET_LINES_WAIT_MS). */
  duetLinesWaitMs?: number;
  /**
   * Whisper on the separated vocal (music/timing.ts): times every line and word from the singing
   * (sync.ts). Without it the lines keep the LRC's times.
   */
  hear?: Hear;
}

type Progress = (p: GenerationProgress) => Promise<void>;

/** About how long lyrics take to sing, per letter (measured 90 to 200 ms, with the breaths between lines). */
const SUNG_MS_PER_LETTER = 120;
const lettersIn = (lines: string[]) => lines.join('').replace(/[^\p{L}]/gu, '').length;

/**
 * How long the import waits for who sings it once the pitch is known. The question was asked before the
 * download, so it has usually long been answered; a stuck AI call (the SDK waits minutes and retries)
 * must not hold the song up: without an answer the song stays unverified.
 */
const VOICES_WAIT_MS = 20_000;
/** A line-by-line answer takes longer than whoSings; past this the song keeps its unsplit lines. */
const DUET_LINES_WAIT_MS = 45_000;

/** `p`, or null when it hasn't settled within `ms`. */
async function atMost<T>(p: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

export class CatalogImporter {
  constructor(private deps: CatalogImporterDeps) {}

  /** Imports `song` (source `catalog`, with `catalog` info). Throws an Error with a user-facing message. */
  async run(song: Song, onProgress: Progress): Promise<ImportOutcome> {
    const info = song.catalog;
    if (!info) throw new Error('This song has no catalog source.');
    const artist = info.artist;

    const byArtist = artist && !/^unknown artist$/i.test(artist) ? ` by ${artist}` : '';

    // 1. Lyrics first: without words there is nothing to sing along to, so don't download.
    await onProgress({ step: 'downloading', progress: 2 });
    const candidates = await this.deps.lyrics.find(song.title, artist, song.durationMs);
    const parsed = candidates.map((c) => parseLrc(c.synced).entries).filter((e) => e.filter((x) => x.text).length >= 4);
    let plain: PlainCandidate[] = [];
    if (this.deps.aligner) {
      // With an aligner every text is timed against the vocal, so untimed ones (often of a longer version) count too.
      plain = await (this.deps.lyrics.findPlain?.(song.title, artist, song.durationMs) ?? Promise.resolve([])).catch((err) => {
        if (!parsed.length) throw err;
        console.warn('[catalog] untimed lyrics:', err instanceof Error ? err.message : err);
        return [];
      });
    }
    if (!parsed.length && !plain.length) {
      throw new Error(`No ${this.deps.aligner ? '' : 'synced '}lyrics were found for "${song.title}"${byArtist}, so it can't be sung along to yet. Try another version of the song.`);
    }

    // Who sings it, from the song's details: asked now, needed once the pitch is known.
    const guess = (this.deps.voices?.(song) ?? Promise.resolve(null)).catch(() => null);

    // 2. Audio → FLAC.
    const flac = await this.fetchFlac(info.videoId, onProgress, { title: song.title, artist, originalTitle: info.originalTitle, durationMs: song.durationMs });

    // 3. Stems + vocal pitch on the GPU box.
    await onProgress({ step: 'splitting_parts', progress: 35 });
    const split = await this.withTicker(onProgress, 35, this.deps.aligner ? 60 : 78, (this.deps.expectedSplitMs ?? ((ms) => 20_000 + ms / 6))(song.durationMs), () =>
      this.deps.splitter.splitAudio(flac, 'audio/flac', { f0: true }),
    ).catch((err) => {
      throw new Error(`Could not separate the singing from the music: ${err instanceof Error ? err.message : err}`);
    });
    if (!split.f0?.hz?.length) throw new Error('The stem splitter returned no vocal pitch for this song (is the stem-split service up to date?).');
    const durationMs = split.durationMs > 0 ? Math.round(split.durationMs) : song.durationMs;

    // 4. Lines, parts, notes, key. With an aligner the words are timed against this vocal; the LRC's own times are the fallback.
    let entries = parsed;
    let aligned = false;
    if (this.deps.aligner) {
      const texts = [...parsed.map((e) => e.filter((x) => x.text).map((x) => x.text)), ...plain.map((p) => p.lines)];
      const timed = await this.timeByVocal(song.title, texts, parsed.length, split, durationMs, onProgress);
      if (timed) {
        entries = [timed];
        aligned = true;
      }
    }
    await onProgress({ step: 'splitting_parts', progress: 82 });
    const named = singersIn(`${info.originalTitle} ${artist}`);
    const input = { songId: song.id, candidates: entries, f0: split.f0, durationMs, hint: { genders: named.genders }, aligned };
    let analysis = analyseCatalogSong(input);
    // Lines on the LRC's own times (no alignment trusted): each line and word from the singing instead.
    // The LRC is only roughly right, often for another release.
    const fetched: Partial<Record<SplitTrack, Uint8Array>> = {};
    if (!aligned && this.deps.hear && split.tracks.vocals) {
      const vocals = (fetched.vocals = await this.deps.splitter.download(split.tracks.vocals));
      const sync = { prior: analysis.lines, track: new PitchTrack(split.f0), durationMs, vocals, language: ACESTEP_LANGUAGE[analysis.language], label: `${song.id} "${song.title}"` };
      const synced = await this.withTicker(onProgress, 82, 85, 20_000 + durationMs / 2, () => syncCatalogLines(sync, this.deps.hear));
      // Lyrics found under the wrong name (an actor's, another song's) would be timed onto singing that isn't them.
      if (wrongLyrics(synced)) {
        throw new Error(`The lyrics found for "${song.title}"${byArtist} don't match what is sung in this video. Try another version of the song.`);
      }
      if (synced.lines.length >= 4) analysis = analyseCatalogSong(input, synced.lines);
    }
    await onProgress({ step: 'splitting_parts', progress: 85 });
    const voices = await atMost(guess, this.deps.voicesWaitMs ?? VOICES_WAIT_MS);
    let checked = checkVoices(analysis, voices, named.names);
    // The details say duet but the pitch heard one voice: the AI guesses whose each line is, for the user to check.
    if (checked.voices.expected === 'duet' && voices && this.deps.duetLines) {
      const ask = this.deps.duetLines({ title: song.title, singers: voices.singers, lines: checked.lines.map((l) => l.text) }).catch(() => null);
      const parts = await atMost(ask, this.deps.duetLinesWaitMs ?? DUET_LINES_WAIT_MS);
      if (parts) checked = withGuessedParts(checked, parts);
    }

    // 5. Store the MP3s. Duets keep the whole vocal too, not one track per singer: the parts are a guess
    // from the pitch that the user can correct (PUT /api/songs/:id/parts), so players turn the vocal
    // down line by line for the user's part rather than relying on tracks cut at import.
    const audio = await this.store(song.id, split, checked.singer, onProgress, fetched);
    const keys = Object.values(audio).map((u) => (u ? this.deps.storage.keyForUrl(u) : undefined));
    return {
      patch: {
        lines: checked.lines,
        durationMs,
        isDuet: checked.isDuet,
        catalog: { ...info, voices: checked.voices },
        key: analysis.key,
        bpm: analysis.bpm,
        language: analysis.language,
        mood: analysis.mood,
        audio,
      },
      discard: () => this.deleteKeys(keys.filter((k): k is string => !!k)),
    };
  }

  /**
   * Line and word times from the separated vocal for the text (of `texts`) that fits it best. The
   * first `synced` texts come with LRC times: when no alignment can be trusted (or the aligner
   * fails) this answers undefined and they are used instead; without them it fails the import.
   */
  private async timeByVocal(title: string, texts: string[][], synced: number, split: SplitAudioResult, durationMs: number, onProgress: Progress): Promise<LrcEntry[] | undefined> {
    const vocalsUrl = split.tracks.vocals;
    if (!vocalsUrl) throw new Error('The stem splitter returned no vocals track.');
    const firsts = texts.map((_, i) => i).filter((i) => texts.findIndex((u) => u.join('\n') === texts[i].join('\n')) === i);
    const syncedUnique = firsts.filter((i) => i < synced).length;
    // Some videos sing the song twice (a film version and the audio, a reprise): each text is also tried twice over when that could fit.
    const variants = firsts.flatMap((i, n) => {
      const one = { text: texts[i], n, twice: false };
      return lettersIn(texts[i]) * 2 * SUNG_MS_PER_LETTER <= durationMs ? [one, { text: [...texts[i], ...texts[i]], n, twice: true }] : [one];
    });
    let results: (AlignResult | null)[];
    try {
      const vocals = await this.deps.splitter.download(vocalsUrl);
      results = await this.withTicker(onProgress, 61, 81, 10_000 + durationMs / 7, () => this.deps.aligner!.align(vocals, variants.map((v) => v.text)));
    } catch (err) {
      console.error('[catalog] aligner:', err instanceof Error ? err.message : err);
      if (synced) {
        console.warn(`[catalog] "${title}": using the synced lyrics' own times (the aligner failed)`);
        return undefined;
      }
      throw new Error(`Could not match the words of "${title}" to the singing. Try again in a moment.`);
    }
    const track = new PitchTrack(split.f0!);
    const voiced = (a: number, b: number) => track.voicedFraction(a, b);
    // Best score first; romanised words by a nose, as the app shows them.
    const ranked = variants
      .map((v, i) => ({ ...v, r: results[i], rank: results[i] ? results[i]!.score + 0.03 * latinShare(v.text) : -1 }))
      .filter((x): x is typeof x & { r: AlignResult } => !!x.r)
      .sort((a, b) => b.rank - a.rank);
    for (const { text, n, twice, r } of ranked) {
      const verdict = judgeAlignment(text, r, voiced, durationMs);
      const what = `"${title}" text ${n + 1}/${firsts.length}${n < syncedUnique ? ' (synced)' : ''}${twice ? ' sung twice' : ''}: ${JSON.stringify(verdict.stats)}`;
      if (verdict.ok) {
        console.log(`[catalog] ${what}: timed by the vocal`);
        return entriesFromAlignment(text, r);
      }
      console.log(`[catalog] ${what}: not trusted, ${verdict.reason}`);
    }
    if (synced) {
      console.log(`[catalog] "${title}": no alignment trusted, using the synced lyrics' own times`);
      return undefined;
    }
    // Untimed words only: as before, any text whose words are what is sung will do.
    const best = ranked.find((x) => !x.twice);
    if (!best || best.r.score < MIN_ALIGN_SCORE) {
      throw new Error(`The lyrics found for "${title}" don't match what is sung in this video. Try another version of the song.`);
    }
    return entriesFromAlignment(best.text, best.r);
  }

  private async fetchFlac(videoId: string, onProgress: Progress, want: WantedSong): Promise<Uint8Array> {
    const dir = await mkdtemp(join(this.deps.tmpRoot ?? tmpdir(), 'songmate-catalog-'));
    try {
      await onProgress({ step: 'downloading', progress: 5 });
      let last = 5;
      const src = await this.deps.fetcher.downloadAudio(videoId, dir, (f) => {
        const p = Math.round(5 + 23 * f);
        if (p > last) {
          last = p;
          void onProgress({ step: 'downloading', progress: p }).catch(() => {});
        }
      }, want);
      await onProgress({ step: 'downloading', progress: 29 });
      const dst = join(dir, 'audio.flac');
      await this.deps.fetcher.toFlac(src, dst);
      const bytes = new Uint8Array(await readFile(dst));
      if (!bytes.length) throw new Error('Could not convert the song: the audio was empty.');
      await onProgress({ step: 'downloading', progress: 32 });
      return bytes;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Runs `work` while moving the progress from `from` towards `to` on a time estimate. */
  private async withTicker<T>(onProgress: Progress, from: number, to: number, expectedMs: number, work: () => Promise<T>): Promise<T> {
    const started = Date.now();
    const timer = setInterval(() => {
      const p = from + (to - from) * (1 - Math.exp(-(Date.now() - started) / Math.max(1000, expectedMs)));
      void onProgress({ step: 'splitting_parts', progress: p }).catch(() => {});
    }, 2000);
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  private async store(
    songId: string,
    split: SplitAudioResult,
    singer: 'male' | 'female',
    onProgress: Progress,
    fetched: Partial<Record<SplitTrack, Uint8Array>> = {},
  ): Promise<GeneratedAudio> {
    const wanted: [keyof GeneratedAudio, SplitTrack, string | undefined][] = [
      ['full', 'full', split.tracks.full],
      ['instrumental', 'instrumental', split.tracks.instrumental],
      [singer === 'male' ? 'maleVocal' : 'femaleVocal', 'vocals', split.tracks.vocals],
    ];
    const prefix = songAudioPrefix(songId);
    const stamp = Date.now().toString(36);
    const audio: GeneratedAudio = {};
    const stored: string[] = [];
    try {
      for (const [i, [field, track, url]] of wanted.entries()) {
        if (!url) throw new Error(`The stem splitter returned no ${track} track.`);
        const key = `${prefix}${stamp}-${track}.mp3`;
        const bytes = fetched[track] ?? (await this.deps.splitter.download(url));
        audio[field] = await this.deps.storage.put(key, bytes, 'audio/mpeg');
        stored.push(key);
        await onProgress({ step: 'splitting_parts', progress: 86 + (13 * (i + 1)) / wanted.length });
      }
    } catch (err) {
      await this.deleteKeys(stored);
      throw err;
    }
    return audio;
  }

  private async deleteKeys(keys: string[]) {
    for (const key of keys) {
      await this.deps.storage.delete(key).catch((err) => console.warn(`[catalog] could not delete ${key}:`, err instanceof Error ? err.message : err));
    }
  }
}
