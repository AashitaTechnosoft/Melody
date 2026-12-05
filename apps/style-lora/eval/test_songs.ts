/**
 * The four eval songs, and today's ACE-Step request for each exactly as the API builds it
 * (text2musicParams from apps/api/src/music/acestep.ts), for mood "romantic" and "energetic" at
 * tempo "medium" (96 bpm, apps/api/src/ai/prompts.ts).
 *
 *   node --experimental-transform-types --no-warnings apps/style-lora/eval/test_songs.ts > baseline.json
 *
 * Prints { songs: [{ id, genre, language, expect, genreBpm, lyrics, params: { romantic, energetic } }] }.
 */
import { text2musicParams } from '../../api/src/music/acestep.ts';
import type { Song } from '../../api/src/shared.ts';

type Section = 'verse' | 'chorus';
interface TestSong {
  id: string;
  genre: Song['genre'];
  language: Song['language'];
  /** The style family (style_eval.py FAMILIES) the song should sound like. */
  expect: string;
  /** A tempo typical of the genre. */
  genreBpm: number;
  key: string;
  lines: [Section, string][];
}

const v = (text: string): [Section, string] => ['verse', text];
const c = (text: string): [Section, string] => ['chorus', text];

export const TEST_SONGS: TestSong[] = [
  {
    id: 'punjabi-rock',
    genre: 'rock',
    language: 'punjabi',
    expect: 'rock',
    genreBpm: 140,
    key: 'E minor',
    lines: [
      v('Raatan lambiyan, sadkan khaali ne'),
      v('Dil vich agg hai, akhan laal ne'),
      v('Tod ke zanjeeran nikle aan'),
      v('Hun na rukna, hun na jhukna'),
      c('Gaa le uchi, rok na koi'),
      c('Saadi awaaz ajj goonje'),
      c('Dil gajda, khoon nachda'),
      c('Ajj di raat saadi hai'),
    ],
  },
  {
    id: 'hindi-ballad',
    genre: 'bollywoodRomantic',
    language: 'hindi',
    expect: 'ballad',
    genreBpm: 72,
    key: 'C major',
    lines: [
      v('तेरी आँखों में खो जाऊँ मैं'),
      v('हर लम्हा तुझको ही पाऊँ मैं'),
      v('चुपके से दिल ने ये कहा'),
      v('तू ही है मेरा आसमाँ'),
      c('तुझसे ही है ये ज़िंदगी'),
      c('तुझसे ही मेरी हर ख़ुशी'),
      c('साँसों में तू, बातों में तू'),
      c('मेरी हर दुआ में बस तू'),
    ],
  },
  {
    id: 'bhangra',
    genre: 'bhangra',
    language: 'punjabi',
    expect: 'bhangra',
    genreBpm: 160,
    key: 'G major',
    lines: [
      v('Pind de mele ch aayi bahaar'),
      v('Gabru nachde, nachdi naar'),
      v('Dhol di thaap te paao bhangra'),
      v('Ajj na rukna yaar'),
      c('Balle balle, shava shava'),
      c('Nach le soniye, chak de pair'),
      c('Balle balle, shava shava'),
      c('Ajj mele ch rang hazaar'),
    ],
  },
  {
    id: 'bollywood-dance',
    genre: 'bollywoodDance',
    language: 'hindi',
    expect: 'dance',
    genreBpm: 124,
    key: 'A minor',
    lines: [
      v('आज की रात है जश्न की रात'),
      v('हाथों में हाथ, दिल में है बात'),
      v('रोशनी में झूमे सारा जहाँ'),
      v('रुकना नहीं, अब जाना कहाँ'),
      c('नाचो रे, गाओ रे, धूम मचाओ रे'),
      c('ताल पे सबको नचाओ रे'),
      c('नाचो रे, गाओ रे, धूम मचाओ रे'),
      c('आज की रात को सजाओ रे'),
    ],
  },
];

/** Today's request: mood as given, tempo medium (96 bpm), 60 s, solo, auto rhythm, no instruments. */
export function todayParams(t: TestSong, mood: Song['mood']): Record<string, unknown> {
  const song = {
    id: t.id,
    genre: t.genre,
    language: t.language,
    mood,
    bpm: 96,
    key: t.key,
    durationMs: 60_000,
    isDuet: false,
    rhythm: 'auto',
    light: false,
    instruments: [],
    lines: t.lines.map(([section, text]) => ({ section, text, part: 'male' })),
  } as unknown as Song;
  return text2musicParams(song);
}

const out = {
  songs: TEST_SONGS.map((t) => ({
    id: t.id,
    genre: t.genre,
    language: t.language,
    expect: t.expect,
    genreBpm: t.genreBpm,
    params: { romantic: todayParams(t, 'romantic' as Song['mood']), energetic: todayParams(t, 'energetic' as Song['mood']) },
  })),
};
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
