/**
 * The eval songs, and today's ACE-Step request for each exactly as the API builds it
 * (text2musicParams from apps/api/src/music/acestep.ts), for mood "romantic" and "energetic" at
 * bpm 96 (which songBpm moves into the genre's range).
 *
 *   node --experimental-transform-types --no-warnings apps/style-lora/eval/test_songs.ts > baseline.json
 *
 * Prints { songs: [{ id, genre, language, expect, loraFamily, genreBpm, params: { romantic, energetic, app } }] }.
 * `loraFamily` is the style LoRA family the API would load for the genre (style-lora.ts GENRE_FAMILY).
 * `app` is what a user gets who picks the genre with tempo "medium" and the song's natural `mood`
 * (the style LoRA eval renders that, with and without the LoRA).
 */
import { text2musicParams } from '../../api/src/music/acestep.ts';
import { GENRE_FAMILY } from '../../api/src/music/style-lora.ts';
import { genreBpm } from '../../api/src/shared.ts';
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
  /** The mood the song would naturally be made with. */
  mood: Song['mood'];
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
    mood: 'energetic',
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
    mood: 'romantic',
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
    mood: 'energetic',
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
    mood: 'energetic',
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
  {
    // Added for the style LoRA eval (the classical family); not in the prompt A/B plan.
    id: 'urdu-ghazal',
    genre: 'ghazal',
    language: 'urdu',
    expect: 'ghazal',
    genreBpm: 69,
    mood: 'romantic',
    key: 'C minor',
    lines: [
      v('شام ڈھلی تو یاد تمہاری آئی'),
      v('دل کی ویرانی میں روشنی سی چھائی'),
      v('ہم نے چاہا تھا تمہیں خاموشی سے'),
      v('آنکھ بھر آئی جو بات لبوں تک آئی'),
      c('یہ عشق ہے، یہ درد ہے'),
      c('یہ دل کی صدا ہے'),
      c('تم پاس نہیں پھر بھی'),
      c('ہر سانس میں تم ہو'),
    ],
  },
];

/** Today's request: mood as given, bpm 96 (moved into the genre's range), 60 s, solo, auto rhythm, no instruments. */
export function todayParams(t: TestSong, mood: Song['mood'], bpm = 96): Record<string, unknown> {
  const song = {
    id: t.id,
    genre: t.genre,
    language: t.language,
    mood,
    bpm,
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
    loraFamily: GENRE_FAMILY[t.genre] ?? null,
    genreBpm: t.genreBpm,
    params: {
      romantic: todayParams(t, 'romantic' as Song['mood']),
      energetic: todayParams(t, 'energetic' as Song['mood']),
      app: todayParams(t, t.mood, genreBpm(t.genre, 'medium')),
    },
  })),
};
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
