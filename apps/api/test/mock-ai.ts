/** Test double for the AI: ready-made lyrics, no network. Never used by the server (it writes lyrics with the AI or returns an error). */
import { firstBlock } from '../src/ai/service.ts';
import type { AiService, CallImage, LyricsDraft, PhotoLook, PhotoNotes, DesignScenesInput, RawLine, SceneDesign, SongVoicesGuess, WriteFromPhotosAiInput } from '../src/ai/service.ts';
import type { TrickySpotInfo } from '../src/ai/prompts.ts';
import { rulePlan } from '../src/coach.ts';
import { buildLines, newSong, readPersonWords, relayoutSong } from '../src/shared.ts';
import type { CreateSongInput, DedicationPerson, Exercise, Part, PersonReading, SectionKind, ShayariText, Song, SongLyrics, SuggestLyricsInput, SuggestShayariInput, Take, ThoughtReading, Tribute, VoiceProfile } from '../src/shared.ts';
import { SAMPLE_LYRICS } from './sample-lyrics.ts';

const STOP = new Set(['with', 'that', 'this', 'from', 'about', 'when', 'have', 'been', 'after', 'since', 'still', 'they', 'them', 'were', 'what', 'mein', 'hain']);

function titleFrom(thoughts: string): string {
  const words = thoughts
    .replace(/[^\p{L}\s]/gu, '')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w.toLowerCase()))
    .slice(0, 3);
  if (words.length === 0) return 'Untitled Song';
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function draftLines(language: CreateSongInput['language'], topic: string): string[] {
  switch (language) {
    case 'hindi':
      return ['Dil mein chhupi hai ik kahaani', 'Thodi nayi, thodi purani', 'Maine bhi sun li woh ankahi', 'Jo baat hothon pe thi ruki', 'Yeh geet hai apna, gaao zara', 'Dil ko dil se milao zara', 'Jo bhi ho, main yahin rahun', 'Har saal yehi geet kahun'];
    case 'hinglish':
      return ['Dil mein playing hai ek song', 'Tere bina sab lage wrong', 'Feel mujhe bhi hota hai', 'Dil yeh kahan ab sota hai', 'This is our song, gaao zara', 'Heart se heart milao zara', 'Jo bhi ho, I will be here', 'Gaate rahenge year after year'];
    case 'punjabi':
      return ['Dil vich lukki ik kahani', 'Thodi navi, thodi purani', 'Main vi sun layi gall anjaani', 'Bullan te jo si ruk jaani', 'Eh geet hai saada, gaa lo yaar', 'Dil nu dil naal laa lo yaar', 'Jo vi hove, main naal rahaan', 'Har saal eho geet kahaan'];
    default:
      return [`I keep on thinking of ${topic}`, 'Every little moment plays again inside my head', 'I feel it too, the words we never said', 'Holding on to every colour, every thread', 'This is our song, sing it out loud', 'Hearts on the beat above the crowd', 'Whatever comes, I will be here', 'And I will sing it year after year'];
  }
}

/** A draft with ready-made lines. */
export function draftSong(input: CreateSongInput): Song {
  const base = newSong(input);
  const topic = input.thoughts.trim().split(/[.,!?\n]/)[0].slice(0, 48) || 'this feeling';
  const [m, f]: [Part, Part] = input.isDuet ? ['male', 'female'] : ['both', 'both'];
  const parts: Part[] = [m, m, f, f, 'both', 'both', m, f];
  const raw: RawLine[] = draftLines(input.language, topic.toLowerCase()).map((text, i) => ({ section: i < 4 ? 'verse' : 'chorus', part: parts[i], text }));
  return relayoutSong({ ...base, title: titleFrom(input.thoughts), lines: buildLines(base.id, raw, base.bpm) });
}

const SHAYARI_BANK: Record<SuggestShayariInput['language'], { title: string; lines: string[]; gloss: { word: string; meaning: string } }> = {
  hindi: {
    title: 'इंतज़ार',
    lines: ['शाम ढली तो तेरी याद का दिया जला', 'चाय ठंडी हुई और इंतज़ार चला', 'ख़त अधूरा रहा मेज़ पर रात भर', 'चाँद छत पर रुका जैसे तेरी ख़बर'],
    gloss: { word: 'इंतज़ार', meaning: 'राह देखना' },
  },
  urdu: {
    title: 'انتظار',
    lines: ['شام ڈھلی تو تیری یاد کا دیا جلا', 'چائے ٹھنڈی ہوئی اور انتظار چلا', 'خط ادھورا رہا میز پر رات بھر', 'چاند چھت پر رکا جیسے تیری خبر'],
    gloss: { word: 'انتظار', meaning: 'राह देखना' },
  },
  roman: {
    title: 'Intezaar',
    lines: ['Shaam dhali to teri yaad ka diya jala', 'Chai thandi hui aur intezaar chala', 'Khat adhoora raha mez par raat bhar', 'Chaand chhat par ruka jaise teri khabar'],
    gloss: { word: 'intezaar', meaning: 'waiting' },
  },
  english: {
    title: 'Waiting',
    lines: ['The evening fell, your memory lit a lamp', 'The tea went cold, the waiting kept its camp', 'A letter lay unfinished through the night', 'The moon stayed on the roof, as if your light'],
    gloss: { word: 'camp', meaning: 'stay' },
  },
};

export class MockAi implements AiService {
  readonly mode = 'mock' as const;

  /** What whoSings answers (tests set it); null by default, as without an AI. */
  voices: SongVoicesGuess | null = null;

  async whoSings(): Promise<SongVoicesGuess | null> {
    return this.voices;
  }

  /** What duetLines answers (tests set it); null by default. */
  duetParts: Part[] | null = null;

  /** What tidyLyrics answers (tests set it); by default it fails, as without an AI. */
  tidied: SongLyrics | null = null;
  tidyCalls = 0;
  /** The text the last tidyLyrics call was sent. */
  tidyText = '';

  async tidyLyrics(input: { text: string }): Promise<SongLyrics> {
    this.tidyCalls++;
    this.tidyText = input.text;
    if (!this.tidied) throw new Error('no AI in tests');
    return this.tidied;
  }

  async duetLines(): Promise<Part[] | null> {
    return this.duetParts;
  }

  /** As without a model: the words are read by their marks. */
  async readPerson(details: string): Promise<PersonReading> {
    return readPersonWords(details);
  }

  /** What describePhoto answers (tests set them; a null note: it couldn't say), and the pictures it was shown. */
  photoNote: string | null = 'A rainy railway platform at dusk';
  photoYear: number | null = null;
  photosSeen: CallImage[] = [];

  async describePhoto(image: CallImage): Promise<PhotoLook | null> {
    this.photosSeen.push(image);
    return this.photoNote === null ? null : { description: this.photoNote, takenYear: this.photoYear };
  }

  /** What writeFromPhotos answers (tests set it), and what each call was given. */
  photoIdea = 'Rain on the platform, chai going cold, and you waving from the window.';
  ideasAsked: WriteFromPhotosAiInput[] = [];

  async writeFromPhotos(input: WriteFromPhotosAiInput): Promise<string> {
    this.ideasAsked.push(input);
    return this.photoIdea;
  }

  /** The scene requests designScenes was given. */
  scenesAsked: DesignScenesInput[] = [];

  async designScenes(input: DesignScenesInput): Promise<SceneDesign[]> {
    this.scenesAsked.push(input);
    const motifs = ['rain', 'sea', 'city', 'moon'] as const;
    return Array.from({ length: input.count }, (_, i) => ({
      label: `Part ${i + 1}`,
      caption: `Scene ${i + 1} of ${input.title}`,
      imagePrompt: `A quiet street at dusk, scene ${i + 1}`,
      sky: ['#1b2a4a', '#7a4b8c', '#f2a65a'],
      glow: '#ffd27f',
      time: i % 2 ? 'night' : 'dusk',
      motif: motifs[i % motifs.length],
    }));
  }

  /** The photo notes each lyric and shayari request came with, newest last. */
  photoNotes: (string[] | undefined)[] = [];

  async writeSong(input: CreateSongInput & PhotoNotes): Promise<LyricsDraft> {
    this.photoNotes.push(input.photoNotes);
    const base = draftSong(input);
    return { title: base.title, key: null, lines: base.lines.map(({ section, text, part }) => ({ section, text, part })) };
  }

  /** The readings the suggest calls got (SuggestLyricsInput.reading, SuggestShayariInput.reading), in order. */
  readings: (ThoughtReading | undefined)[] = [];

  /** A reading from a few words: a birthday is happy dance, missing someone sad and slow, anything else romantic pop. */
  async readThought(thoughts: string, uiLanguage: 'en' | 'hi'): Promise<ThoughtReading> {
    const t = thoughts.toLowerCase();
    const birthday = /birthday|janamdin|जन्मदिन/.test(t);
    const missing = /yaad|miss|याद/.test(t);
    const base: ThoughtReading = {
      asksFor: /shayari|शायरी/.test(t) ? (/gaana|song|गाना/.test(t) ? 'both' : 'shayari') : 'song',
      occasion: birthday ? 'a birthday' : '',
      speaker: 'the person',
      speakerGender: 'unknown',
      addressee: '',
      feeling: birthday ? 'joy' : missing ? 'missing someone' : 'love',
      heart: thoughts.slice(0, 120),
      meanings: [],
      mood: birthday ? 'happy' : missing ? 'sad' : 'romantic',
      genre: birthday ? 'bollywoodDance' : missing ? 'acoustic' : 'pop',
      blend: [],
      tempo: birthday ? 'fast' : missing ? 'slow' : 'medium',
      theme: birthday ? 'wishes' : missing ? 'missing' : 'love',
      style: 'simple',
      summary: uiLanguage === 'hi' ? (birthday ? 'जन्मदिन की ख़ुशी' : 'दिल की बात') : birthday ? 'Birthday joy' : 'From the heart',
    };
    return base;
  }

  async suggestLyrics(input: SuggestLyricsInput & PhotoNotes & { count: number }): Promise<SongLyrics[]> {
    this.photoNotes.push(input.photoNotes);
    this.readings.push(input.reading);
    const topic = (input.thoughts.trim().split(/[.,!?\n]/)[0].slice(0, 40) || 'this feeling').toLowerCase();
    const base = draftSong({ ...input, tempo: 'medium' }).title;
    const [m, f]: [Part, Part] = input.isDuet ? ['male', 'female'] : ['both', 'both'];
    // One template per angle: own title, own hook, own verses, so the takes read as different songs.
    const had = new Set((input.avoid ?? []).map((a) => a.title));
    return SAMPLE_LYRICS[input.language].takes.filter((t) => !had.has(t.title(base))).slice(0, input.count).map((t) => ({
      title: t.title(base),
      lines: [
        ...t.verse1(topic).map((text, i) => ({ section: 'verse' as const, part: i < 2 ? m : f, text })),
        ...t.chorus.map((text, i) => ({ section: 'chorus' as const, part: i < 2 ? ('both' as const) : i === 2 ? m : f, text })),
        ...t.verse2.map((text, i) => ({ section: 'verse' as const, part: i < 2 ? f : m, text })),
        ...t.chorus.map((text) => ({ section: 'chorus' as const, part: 'both' as const, text })),
      ],
    }));
  }

  async suggestShayari(input: SuggestShayariInput & PhotoNotes & { count: number }): Promise<ShayariText[]> {
    this.photoNotes.push(input.photoNotes);
    this.readings.push(input.reading);
    const bank = SHAYARI_BANK[input.language];
    const had = input.change ? 0 : (input.avoid?.length ?? 0);
    return Array.from({ length: input.count }, (_, n) => {
      const take = n + had;
      const lines = Array.from({ length: input.lines }, (_, i) => bank.lines[(i + take) % bank.lines.length] + (input.penName && i === input.lines - 1 ? ` — ${input.penName}` : ''));
      // The word the take turns on, as written in its lines.
      const special = lines.some((l) => l.includes(bank.gloss.word)) ? bank.gloss.word : lines[0].split(' ').at(-1)!;
      return { title: `${bank.title} ${take + 1}`, lines, glossary: input.style === 'classic' ? [bank.gloss] : [], highlights: [special] };
    });
  }

  /** What matchPhotos answers (tests set it); null, as when the AI can't say, and the photos take turns. */
  matches: number[] | null = null;
  matchesAsked: { photos: string[]; pairs: string[] }[] = [];

  async matchPhotos(input: { photos: string[]; pairs: string[] }): Promise<number[] | null> {
    this.matchesAsked.push(input);
    return this.matches;
  }

  async writeTribute(input: { person: DedicationPerson; count: number } & PhotoNotes): Promise<Tribute[]> {
    this.photoNotes.push(input.photoNotes);
    const name = input.person.name;
    return Array.from({ length: input.count }, (_, take) => ({
      headline: `Happy Birthday ${name}`.slice(0, 40),
      opening: [
        `Some people are known by their style (${take + 1})`,
        'Some faces only shine with time',
        input.person.details.split('\n')[0].slice(0, 70),
        `Today is yours... Happy Birthday, ${name}!`,
      ],
      closing: ['Keep dancing, keep smiling', `Happy Birthday, ${name}!`],
    }));
  }

  async rewriteSection(song: Song, section: SectionKind): Promise<Omit<RawLine, 'section'>[]> {
    const block = firstBlock(song.lines, section);
    const bank = SAMPLE_LYRICS[song.language].bank[section];
    const current = new Set(song.lines.map((l) => l.text));
    // Rotate through the bank, skipping lines already in the song, so repeated calls give new text.
    const fresh = bank.filter((t) => !current.has(t));
    const pool = fresh.length >= block.length ? fresh : bank;
    return block.map((l, i) => ({ part: l.part, text: pool[i % pool.length] }));
  }

  async takeTips(): Promise<string[] | null> {
    return null;
  }

  async dailyPlan(profile: VoiceProfile, takes: Take[], spots: TrickySpotInfo[], songs: Map<string, Song>): Promise<Exercise[]> {
    return rulePlan(profile, takes, spots, songs);
  }
}

