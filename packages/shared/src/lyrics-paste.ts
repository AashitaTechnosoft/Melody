/**
 * Lyrics the user pastes or types into the idea box: telling them from a thought, and tidying them into a
 * song (sections, who sings, no chords or timestamps) without changing their words.
 *
 * Length (researched Dec 2026): a long song (5–7 min Bollywood, 4–6 min pop) has about 200–450 words in
 * 40–70 sung lines, counting repeats; a long ghazal or qawwali up to ~90. Every line gets 2 bars
 * (mock.ts buildLines), so 80 lines is ~5.6 min at fast, ~6.8 at medium and ~8.6 at slow tempo, under
 * ACE-Step's 600 s. ACE-Step takes at most 4,096 characters of lyrics with the [Section] tags, so the
 * lines themselves stay under 3,600.
 */
import type { LyricDraftLine, Part, SectionKind, SongLyrics } from './types.ts';

export const PASTE_LIMITS = {
  /**
   * What the idea box takes: pasted lyrics with chords, timestamps, blank lines and song instructions still
   * in them (Pankaj sir's lyrics with their instructions came to 4,844).
   */
  boxMax: 8000,
  /** A thought sent to the AI (CreateSongInputSchema.thoughts). */
  thoughtMax: 2000,
  /** Lines in one song (SongLyricsSchema). */
  linesMax: 80,
  /** Characters of all the lines of one song, so the lyrics with their tags fit ACE-Step's 4,096. */
  charsMax: 3600,
  lineMax: 200,
  titleMax: 120,
} as const;

/** How the idea box reads its text. */
export type PasteKind = 'thought' | 'lyrics';

/** What tidyLyrics changed, for telling the user. */
export interface TidyReport {
  chords: number;
  timestamps: number;
  /** Credit lines (singer, music by…) and site text. */
  credits: number;
  /** Lines added by "x2" marks and empty chorus headers. */
  repeats: number;
  /** Long lines split into singable ones. */
  split: number;
  /** Lines left out to stay within the song's limits. */
  cut: number;
  /** The text had its own section headers. */
  labelled: boolean;
}

export interface TidyResult {
  lyrics: SongLyrics;
  report: TidyReport;
  /**
   * The rules could not find the song's shape (one long paragraph, run-on lines, many lines with no
   * blocks or repeats): the AI should tidy it (POST /api/lyrics/tidy).
   */
  messy: boolean;
  /** Instructions for the song that were written in with the lyrics (splitInstructions); empty when none. */
  instructions: string;
  /** The person gave the title ("Title: …", or one short line above the first section header): keep it as written. */
  titleGiven: boolean;
}

/** POST /api/lyrics/tidy's answer: `by` says whether the rules or the AI tidied them. */
export interface TidyLyricsResult {
  lyrics: SongLyrics;
  report: TidyReport;
  by: 'rules' | 'ai';
  /** Instructions for the song taken out of the text (splitInstructions), for CreateSongInput.instructions. Absent: none. */
  instructions?: string;
}

// ---------- lines ----------

/** Zero-width space and BOM go; ZWJ / ZWNJ stay, they change how Indic letters join. */
const INVISIBLE = /[\u200B\uFEFF\u00AD]/g;
const TIMESTAMP = /^(?:[[(<]?\d{1,2}:\d{2}(?:[.:]\d{1,3})?[\])>]?\s*)+/;
const CHORD = /^[A-G](?:#|b|\u266F|\u266D)?(?:maj|min|m|dim|aug|sus|add)?\d{0,2}(?:sus\d|add\d)?(?:\/[A-G](?:#|b|\u266F|\u266D)?)?$/;
const INLINE_CHORD = /\[([A-G](?:#|b)?(?:maj|min|m|dim|aug|sus|add)?\d{0,2}(?:\/[A-G](?:#|b)?)?)\]/g;
/** "x2", "(x3)", "2x", "×2", "[Repeat]", "(repeat)" at the end of a line. A bare "repeat" is a word of the song. */
const REPEAT_MARK = /\s*(?:[([]\s*(?:[x\u00D7]\s*(\d)|(\d)\s*[x\u00D7]|repeat|rpt)\s*[)\]]|\b[x\u00D7](\d)|\b(\d)[x\u00D7])\s*$/i;
const CREDIT =
  /^(?:singers?|vocals?|music(?:\s+by)?|composer|composed\s+by|lyrics\s+by|lyricist|written\s+by|movie|film|album|label|starring|cast|music\s+label|director|\u0917\u093E\u092F\u0915|\u0917\u093E\u092F\u093F\u0915\u093E|\u0938\u0902\u0917\u0940\u0924|\u0917\u0940\u0924\u0915\u093E\u0930|\u092B\u093C\u093F\u0932\u094D\u092E|\u092B\u093F\u0932\u094D\u092E)\s*[:\-\u2013]/i;
const TITLE_LINE = /^(?:song|title|song\s+name|\u0917\u0940\u0924|\u0917\u093E\u0928\u093E)\s*[:\-\u2013]\s*(.+)$/i;
/** Text lyrics sites add around the words. */
const SITE_TEXT = /^(?:\d*\s*embed|you might also like|\d+\s+contributors?.*|translations?|read more|see .* live|get tickets.*|lyrics?|.* lyrics)$/i;

const SECTION_WORDS: Record<string, SectionKind> = {
  verse: 'verse',
  v: 'verse',
  stanza: 'verse',
  antara: 'verse',
  antra: 'verse',
  '\u0905\u0902\u0924\u0930\u093E': 'verse',
  chorus: 'chorus',
  hook: 'chorus',
  refrain: 'chorus',
  mukhda: 'chorus',
  mukhra: 'chorus',
  '\u092E\u0941\u0916\u0921\u093C\u093E': 'chorus',
  '\u092E\u0941\u0916\u0921\u093E': 'chorus',
  sthayi: 'chorus',
  sthai: 'chorus',
  '\u0938\u094D\u0925\u093E\u092F\u0940': 'chorus',
  prechorus: 'prechorus',
  bridge: 'bridge',
  middle: 'bridge',
  break: 'bridge',
  intro: 'intro',
  alaap: 'intro',
  aalap: 'intro',
  alap: 'intro',
  '\u0906\u0932\u093E\u092A': 'intro',
  outro: 'outro',
  ending: 'outro',
  coda: 'outro',
};
const PART_WORDS: Record<string, Part> = {
  male: 'male',
  m: 'male',
  '\u092A\u0941\u0930\u0941\u0937': 'male',
  female: 'female',
  f: 'female',
  '\u092E\u0939\u093F\u0932\u093E': 'female',
  '\u0938\u094D\u0924\u094D\u0930\u0940': 'female',
  both: 'both',
  all: 'both',
  together: 'both',
  duet: 'both',
  group: 'both',
  '\u0926\u094B\u0928\u094B\u0902': 'both',
};
const STRONG_PART = new Set(['male', 'female', 'both', 'duet', '\u092a\u0941\u0930\u0941\u0937', '\u092e\u0939\u093f\u0932\u093e', '\u0926\u094b\u0928\u094b\u0902']);
/** Words that make a section spoken ("[Spoken Intro]", "Outro (narration)"). */
const SPOKEN_WORDS = new Set(['spoken', 'speech', 'speaking', 'narration', 'narrated', 'narrator', 'recited', 'recitation', 'dialogue', 'monologue', 'voiceover', '\u092C\u094B\u0932\u0915\u0930', '\u0938\u0902\u0935\u093E\u0926']);
/** Words a header may hold besides sections and voices ("Male and Female", "Pre-Chorus"). */
const FILLER = new Set(['and', 'n', 'part', 'section', 'repeat', 'rpt', 'pre', 'post', 'the', 'vocals', 'vocal', 'singer', 'by']);

interface Header {
  section?: SectionKind;
  part?: Part;
  repeat: number;
  /** Said, not sung ("[Spoken Intro]"). */
  spoken?: boolean;
}

/** A line that only names a section and/or who sings: "[Chorus x2]", "Verse 2 (Female):", "अंतरा", "M:", "[Spoken Intro]". */
export function parseHeader(raw: string): Header | null {
  let s = raw.normalize('NFC').trim();
  if (!s || s.length > 60) return null;
  // Framed: in brackets, or ending in a colon ("Verse 2 (Arijit):").
  const framed = /^[[({<].*[\])}>]$/.test(s) || /:\s*$/.test(s);
  s = s.replace(/^[[({<]\s*/, '').replace(/\s*[\])}>]$/, '').replace(/\s*:$/, '').trim().toLowerCase();
  const tokens = s.split(/[\s\-\u2013\u2014:,|/&+.()[\]]+/).filter(Boolean);
  if (!tokens.length) return null;
  let section: SectionKind | undefined;
  const parts = new Set<Part>();
  let repeat = 1;
  let unknown = 0;
  let spoken = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const rep = /^(?:[x\u00D7](\d)|(\d)[x\u00D7])$/.exec(t);
    if (rep) repeat = Number(rep[1] ?? rep[2]);
    else if (SPOKEN_WORDS.has(t) || (t === 'word' && tokens[i - 1] === 'spoken')) spoken = true;
    else if (t === 'pre' && tokens[i + 1] === 'chorus') {
      section = 'prechorus';
      i++;
    } else if (t === 'post' && tokens[i + 1] === 'chorus') {
      section ??= 'chorus';
      i++;
    } else if (t.replace(/\d+$/, '') in SECTION_WORDS && !(t === 'v' && section)) section ??= SECTION_WORDS[t.replace(/\d+$/, '')];
    else if (t in PART_WORDS) parts.add(PART_WORDS[t]);
    else if (/^\d{1,2}$/.test(t) || FILLER.has(t)) continue;
    else unknown++;
  }
  if (!section && !parts.size) return null;
  // Framed headers may name the singers ("[Verse 1: Arijit Singh]"); bare ones may only hold known words.
  if (unknown && !(framed && section)) return null;
  // Only who sings: framed ("M:", "(Female)"), or plain words no lyric line is made of ("Male", "Both").
  if (!section && !framed && !tokens.every((t) => STRONG_PART.has(t) || FILLER.has(t))) return null;
  const part = parts.has('both') || (parts.has('male') && parts.has('female')) ? 'both' : [...parts][0];
  return { section, part, repeat: Math.min(repeat, 4), ...(spoken && { spoken }) };
}

/**
 * A line with section headers inside it, as lyrics pasted in one paragraph come ("…मेरा रेयान। [मुखड़ा] मेरे
 * रेयान…"): cut at each "[header]", the header on its own row. Chords in brackets ("[Am]") stay.
 */
function splitInlineHeaders(row: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of row.matchAll(/\[([^\[\]\n]{1,58})\]/g)) {
    if (CHORD.test(m[1].trim()) || !parseHeader(m[0])) continue;
    const before = row.slice(from, m.index).trim();
    if (before) out.push(before);
    out.push(m[0]);
    from = m.index + m[0].length;
  }
  if (!from) return [row];
  const rest = row.slice(from).trim();
  if (rest) out.push(rest);
  return out;
}

// ---------- song instructions ----------

/** The most characters of song instructions kept with a song (Song.instructions). */
export const INSTRUCTIONS_MAX = 2000;

/** Words that make a header the start of instructions for the song, not lyrics ("[COMPOSITION & VOICE INSTRUCTIONS]", "Notes:"). */
const INSTRUCTION_WORDS = /\b(?:instructions?|notes?|directions?|composition|production|guidelines?|prompt|brief)\b|निर्देश/i;

/** A header's words name instructions for the song and no section of it ("[Chorus notes]" is a section). */
function instructionHeader(inner: string): boolean {
  const words = inner.trim();
  if (!words || words.length > 60 || words.split(/\s+/).length > 6 || !INSTRUCTION_WORDS.test(words)) return false;
  return !parseHeader(`[${words}]`)?.section;
}

/**
 * Where the lyrics go on after an instruction block that starts at `from`: the next lyric section header,
 * in brackets anywhere ("…a joyful ending. [Chorus] …") or alone on its line without a colon ("Chorus"), or
 * the end of the text. A header ending in a colon ("Chorus:") inside the instructions stays theirs.
 */
function instructionsEnd(text: string, from: number): number {
  let end = text.length;
  for (const m of text.slice(from).matchAll(/\[([^[\]\n]{1,58})\]/g)) {
    if (!CHORD.test(m[1].trim()) && parseHeader(m[0])?.section) {
      end = from + m.index;
      break;
    }
  }
  for (const m of text.slice(from, end).matchAll(/^[ \t]*([^\n:]{1,60}?)[ \t]*$/gm)) {
    if (m.index && !/^[[({<]/.test(m[1]) && parseHeader(m[1])?.section) return from + m.index;
  }
  return end;
}

/**
 * Instructions for the song written in with its lyrics, as people paste them ("[COMPOSITION & VOICE
 * INSTRUCTIONS] Create an original… VOICE: …", "Instructions: slow, female voice", "[Notes]"): taken out,
 * so they are never sung, and given back as text. A block runs from its header to the next lyric header
 * or the end; "Notes: …" with words on its own line runs to the next blank line.
 */
export function splitInstructions(text: string): { lyrics: string; instructions: string } {
  const src = text.normalize('NFC').replace(/\r\n?/g, '\n');
  const starts: { at: number; body: number; paragraph: boolean }[] = [];
  for (const m of src.matchAll(/[[(]([^[\]()\n]{1,60})[\])]:?/g)) {
    if (instructionHeader(m[1])) starts.push({ at: m.index, body: m.index + m[0].length, paragraph: false });
  }
  for (const m of src.matchAll(/^[ \t]*([^\n:[\]()]{1,60}?)[ \t]*(?::[ \t]*(.*))?$/gm)) {
    const [, head, after] = m;
    const alone = after === undefined;
    // A header alone on its line is taken only in capitals ("COMPOSITION NOTES"); with a colon in any case.
    if (alone && head !== head.toUpperCase()) continue;
    if (!instructionHeader(head)) continue;
    const body = m.index + m[0].length - (after?.length ?? 0);
    starts.push({ at: m.index, body, paragraph: !!after?.trim() });
  }
  if (!starts.length) return { lyrics: text, instructions: '' };
  starts.sort((a, b) => a.at - b.at);

  const blocks: { at: number; end: number; body: number }[] = [];
  for (const s of starts) {
    if (blocks.length && s.at < blocks[blocks.length - 1].end) continue;
    let end = instructionsEnd(src, s.body);
    if (s.paragraph) {
      const blank = /\n[ \t]*\n/.exec(src.slice(s.body));
      if (blank) end = Math.min(end, s.body + blank.index);
    }
    blocks.push({ at: s.at, end, body: s.body });
  }
  const instructions = blocks
    .map((b) => src.slice(b.body, b.end).trim())
    .filter(Boolean)
    .join('\n\n');
  let lyrics = '';
  let from = 0;
  for (const b of blocks) {
    lyrics += src.slice(from, b.at);
    from = b.end;
  }
  lyrics += src.slice(from);
  return { lyrics: lyrics.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), instructions: cutInstructions(instructions) };
}

/** Instructions within INSTRUCTIONS_MAX, cut between words. */
export function cutInstructions(text: string): string {
  const t = text.trim();
  if (t.length <= INSTRUCTIONS_MAX) return t;
  const cut = t.slice(0, INSTRUCTIONS_MAX);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), INSTRUCTIONS_MAX - 40)).trim();
}

/** "M: words", "Female - words": who sings this line, and its words. */
const PART_PREFIX = /^(male|female|both|all|m|f)\s*[:\-\u2013]\s+(.+)$/i;

function isChordLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter((t) => t && t !== '|' && t !== '-' && t !== '/');
  if (!tokens.length || !tokens.every((t) => CHORD.test(t))) return false;
  // A lone capital letter ("A") could be a word.
  return tokens.length > 1 || tokens[0].length > 1;
}

/** Words of a text, for comparing lyrics. */
export function lyricWords(text: string): string[] {
  // A word starts with a letter or digit: an emoji's variation selector is a mark too, not a word.
  return text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
}

const key = (text: string) => lyricWords(text).join(' ');

// ---------- detection ----------

/** Words that make a text a request or a story about a song rather than the song. */
const ASKING = /\b(?:song (?:about|for|on)|write|make (?:it|a|me)|please|i want|i need|should be|about my|for my)\b|\u0917\u093E\u0928\u093E \u092C\u0928\u093E|\u0932\u093F\u0916\u094B/i;

/**
 * True when the text reads as lyrics rather than a thought: several short lines, especially with
 * section headers, stanza breaks or repeated lines. A one-paragraph text reads as a thought, unless it has
 * two or more section headers inside it ("… [मुखड़ा] … [अंतरा 1] …"): tidyLyrics splits those into lines.
 */
export function looksLikeLyrics(text: string): boolean {
  const asTyped = text.replace(/\r\n?/g, '\n').split('\n').map((r) => r.replace(INVISIBLE, '').trim());
  const sections = (rows: string[]) => rows.filter((r) => r && parseHeader(r)?.section).length;
  const split = asTyped.flatMap(splitInlineHeaders);
  const rows = sections(split) - sections(asTyped) >= 2 ? split : asTyped;
  const filled = rows.filter(Boolean);
  const headers = sections(filled);
  const lines = filled.filter((r) => !parseHeader(r) && !isChordLine(r.replace(TIMESTAMP, '')));
  if (lines.length < 2) return false;
  if (headers && lines.length >= 2) return true;
  if (lines.length < 4) return false;
  const short = lines.filter((l) => lyricWords(l).length <= 14 && l.length <= 100).length / lines.length;
  if (short < 0.75) return false;
  const keys = lines.map(key);
  const repeated = keys.length - new Set(keys).size;
  const stanzas = rows.reduce((n, r, i) => n + (!r && rows[i - 1] ? 1 : 0), 0);
  const asking = ASKING.test(text);
  if (asking && lines.length < 10 && !repeated) return false;
  // Sentences that end in full stops read as prose; lyrics rarely end every line with one.
  const prose = lines.filter((l) => /[.?!]$/.test(l) && lyricWords(l).length > 6).length / lines.length > 0.6;
  if (prose && !repeated && !stanzas) return false;
  return lines.length >= 6 || repeated > 0 || stanzas > 0;
}

// ---------- tidying ----------

interface Row {
  text: string;
  part?: Part;
}
interface Block {
  section?: SectionKind;
  part?: Part;
  repeat: number;
  spoken?: boolean;
  rows: Row[];
  /** A header with no lines under it: sing the last block of that section again. */
  recall?: boolean;
}

/** A line too long to sing in one breath, split at its punctuation, else between words near the middle. */
function splitLong(text: string, max = 90): string[] {
  if (text.length <= max) return [text];
  const pieces = text
    .split(/(?<=[,;\u0964|!?.])\s+|\s+\/\/?\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (pieces.length > 1) {
    // Join pieces back up while they fit, so "a, b, c" doesn't become three tiny lines.
    const out: string[] = [];
    for (const p of pieces) {
      const last = out.at(-1);
      if (last && last.length + p.length + 1 <= 55) out[out.length - 1] = `${last} ${p}`;
      else out.push(p);
    }
    return out.flatMap((p) => splitLong(p, max));
  }
  const words = text.split(/\s+/);
  if (words.length < 2) return [text.slice(0, PASTE_LIMITS.lineMax)];
  const half = Math.ceil(words.length / 2);
  return [...splitLong(words.slice(0, half).join(' '), max), ...splitLong(words.slice(half).join(' '), max)];
}

/** Sections for blocks without a header: what repeats is the chorus, the rest are verses. */
function nameBlocks(blocks: Block[], labelled: boolean): void {
  const keys = blocks.map((b) => b.rows.map((r) => key(r.text)).join('\n'));
  const count = new Map<string, number>();
  for (const k of keys) count.set(k, (count.get(k) ?? 0) + 1);
  const labelOf = new Map<string, SectionKind>();
  blocks.forEach((b, i) => b.section && labelOf.set(keys[i], b.section));
  const lineCount = new Map<string, number>();
  for (const b of blocks) for (const r of b.rows) lineCount.set(key(r.text), (lineCount.get(key(r.text)) ?? 0) + 1);
  blocks.forEach((b, i) => {
    if (b.section) return;
    const same = labelOf.get(keys[i]);
    if (same) return void (b.section = same);
    if (labelled) return void (b.section = 'verse');
    const sharedLines = b.rows.filter((r) => (lineCount.get(key(r.text)) ?? 0) > 1).length;
    if ((count.get(keys[i]) ?? 0) > 1 || (b.rows.length > 1 && sharedLines / b.rows.length >= 0.6)) b.section = 'chorus';
    else if (i === blocks.length - 1 && blocks.length >= 3 && b.rows.length <= 2) b.section = 'outro';
    else b.section = 'verse';
  });
}

/** One block of many lines with no breaks: cut into 4-line blocks so verses and choruses can be told apart. */
function chunk(block: Block): Block[] {
  if (block.rows.length <= 6) return [block];
  const out: Block[] = [];
  for (let i = 0; i < block.rows.length; i += 4) out.push({ ...block, rows: block.rows.slice(i, i + 4) });
  return out;
}

/**
 * Pasted or typed lyrics as a song: timestamps, chords, credits and site text removed, "x2" repeats sung
 * out, long lines split, sections from the text's own headers or from what repeats, and who sings each
 * line in a duet (from "Male:" / "(F)" marks, else verses take turns and choruses are sung together).
 * The words themselves are kept as written. Instructions for the song written in with them are taken out
 * first and given back in `instructions` (splitInstructions).
 */
export function tidyLyrics(text: string, isDuet: boolean): TidyResult {
  const report: TidyReport = { chords: 0, timestamps: 0, credits: 0, repeats: 0, split: 0, cut: 0, labelled: false };
  let title = '';
  let runOn = false;
  const blocks: Block[] = [];
  /** The block lines go into (null after a blank line), and who sings them. */
  const at: { block: Block | null; part?: Part } = { block: null };
  const open = (h?: Header): Block => {
    const b: Block = { section: h?.section, part: h?.part, repeat: h?.repeat ?? 1, rows: [], ...(h?.spoken && { spoken: true }) };
    blocks.push(b);
    at.block = b;
    at.part = h?.part;
    return b;
  };

  const { lyrics: words, instructions } = splitInstructions(text);
  const rows = words.normalize('NFC').replace(/\r\n?/g, '\n').replace(INVISIBLE, '').split('\n').flatMap(splitInlineHeaders);
  // Numbered lines ("1. ", "2) ") lose their numbers only when most lines have them.
  const numbered = rows.filter((r) => /^\s*\d{1,2}[.)]\s+\S/.test(r)).length > rows.filter((r) => r.trim()).length / 2;

  for (const raw of rows) {
    let line = raw.replace(/\t/g, ' ').trim();
    if (TIMESTAMP.test(line)) {
      report.timestamps++;
      line = line.replace(TIMESTAMP, '').trim();
    }
    if (!line) {
      if (at.block?.rows.length) at.block = null;
      continue;
    }
    if (isChordLine(line)) {
      report.chords++;
      continue;
    }
    const unchorded = line.replace(INLINE_CHORD, '');
    if (unchorded !== line) {
      report.chords++;
      line = unchorded.replace(/\s+/g, ' ').trim();
      if (!line) continue;
    }
    const titled = TITLE_LINE.exec(line);
    if (titled && !blocks.some((b) => b.rows.length)) {
      // The song's name, kept as its title: not a credit line removed.
      title ||= titled[1].trim();
      continue;
    }
    if (CREDIT.test(line) || SITE_TEXT.test(line)) {
      report.credits++;
      continue;
    }
    const header = parseHeader(line);
    if (header) {
      if (header.section) {
        report.labelled = true;
        const c = at.block;
        // "(Male)" then "[Chorus]": one header.
        if (c && !c.rows.length && !c.section) {
          c.section = header.section;
          c.part = header.part ?? c.part;
          c.repeat = header.repeat;
          if (header.spoken) c.spoken = true;
          at.part = c.part;
        } else open(header);
      } else {
        // Only who sings: the block goes on with another voice ("[Chorus]" then "(Male)" included).
        const c = at.block ?? open();
        if (!c.rows.length) c.part = header.part;
        at.part = header.part;
      }
      continue;
    }
    if (numbered) line = line.replace(/^\d{1,2}[.)]\s+/, '');
    let rowPart = at.part;
    const prefixed = PART_PREFIX.exec(line);
    if (prefixed) {
      rowPart = PART_WORDS[prefixed[1].toLowerCase()] ?? rowPart;
      line = prefixed[2].trim();
    }
    let times = 1;
    const mark = REPEAT_MARK.exec(line);
    if (mark && line.length > mark[0].length) {
      times = Math.min(Number(mark[1] ?? mark[2] ?? mark[3] ?? mark[4] ?? 2), 4);
      line = line.slice(0, line.length - mark[0].length).trim();
    }
    line = line.replace(/\s+/g, ' ');
    if (line.length > 120) runOn = true;
    const pieces = splitLong(line);
    report.split += pieces.length - 1;
    const block = at.block ?? open();
    for (let t = 0; t < times; t++) for (const p of pieces) block.rows.push({ text: p.slice(0, PASTE_LIMITS.lineMax), part: rowPart });
    report.repeats += (times - 1) * pieces.length;
  }

  // Headers with nothing under them repeat the last block of their section ("[Chorus]" at the end).
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.rows.length || !b.section) continue;
    const earlier = blocks.slice(0, i).reverse().find((x) => x.section === b.section && x.rows.length);
    if (earlier) {
      b.rows = earlier.rows.map((r) => ({ ...r }));
      b.part ??= earlier.part;
      b.recall = true;
      report.repeats += b.rows.length;
    }
  }
  let filled = blocks.filter((b) => b.rows.length);
  // One short line with no header above the first section header is the song's title ("मेरा रेयान, मेरी
  // दुआ ❤️" then "[SPOKEN INTRO]"), as "Title:" would have said.
  const top = filled[0];
  if (!title && report.labelled && top && !top.section && top.rows.length === 1 && filled[1]?.section && lyricWords(top.rows[0].text).length <= 8) {
    title = top.rows[0].text;
    filled = filled.slice(1);
  }
  const titleGiven = !!title;
  const totalLines = filled.reduce((n, b) => n + b.rows.length, 0);
  const unbroken = filled.length === 1 && !report.labelled;
  if (unbroken) filled = chunk(filled[0]);
  nameBlocks(filled, report.labelled);

  // Who sings: marks first; else in a duet the verses take turns and everything else is sung together.
  const lines: LyricDraftLine[] = [];
  let verse = 0;
  for (const b of filled) {
    const fallback: Part = !isDuet ? 'both' : b.section === 'verse' ? (verse++ % 2 === 0 ? 'male' : 'female') : 'both';
    for (let r = 0; r < b.repeat; r++) {
      for (const row of b.rows) lines.push({ section: b.section ?? 'verse', text: row.text, part: isDuet ? (row.part ?? b.part ?? fallback) : 'both', ...(b.spoken && { spoken: true }) });
    }
    report.repeats += (b.repeat - 1) * b.rows.length;
  }

  const { lines: kept, cut } = fitLyrics(lines);
  report.cut = cut;

  if (!title) {
    const hook = kept.find((l) => l.section === 'chorus') ?? kept[0];
    title = hook ? hook.text.replace(/[\s,.;:!?\u0964|'"\u201C\u201D\u2018\u2019-]+$/u, '') : '';
    if (title.length > 40) title = title.split(/\s+/).slice(0, 6).join(' ');
  }

  const messy = runOn || (totalLines > 0 && totalLines < 4 && words.trim().length > 150) || (unbroken && totalLines >= 12 && !filled.some((b) => b.section === 'chorus'));
  return { lyrics: { title: title.slice(0, PASTE_LIMITS.titleMax), lines: kept }, report, messy, instructions, titleGiven };
}

/** Lines within one song's limits (PASTE_LIMITS): whole lines are left out from the end. */
export function fitLyrics(lines: LyricDraftLine[]): { lines: LyricDraftLine[]; cut: number } {
  let chars = 0;
  let keep = 0;
  for (const l of lines) {
    if (keep >= PASTE_LIMITS.linesMax || chars + l.text.length > PASTE_LIMITS.charsMax) break;
    chars += l.text.length;
    keep++;
  }
  return { lines: lines.slice(0, keep), cut: lines.length - keep };
}

/** Characters of all the lines (PASTE_LIMITS.charsMax). */
export const lyricsChars = (lyrics: SongLyrics) => lyrics.lines.reduce((n, l) => n + l.text.trim().length, 0);

/** Lyrics as one text, a line each, a blank line between sections (for the AI and for shayari). */
export function lyricsPlainText(lyrics: SongLyrics): string {
  const out: string[] = [];
  lyrics.lines.forEach((l, i) => {
    if (i && l.section !== lyrics.lines[i - 1].section) out.push('');
    out.push(l.text);
  });
  return out.join('\n');
}

/**
 * Whether tidied lyrics sing exactly the person's words: the same words in the same order, nothing added,
 * left out, repeated or changed. Only case, punctuation, emoji and where the lines break may differ.
 */
export function sameWords(theirs: SongLyrics, tidied: SongLyrics): boolean {
  const a = lyricWords(theirs.lines.map((l) => l.text).join(' '));
  const b = lyricWords(tidied.lines.map((l) => l.text).join(' '));
  return a.length > 0 && a.length === b.length && a.every((w, i) => w === b[i]);
}

/** Why lyrics longer than one song are not taken: the person takes lines out, the app never does. */
export function tooLongText(cut: number): string {
  return `These lyrics are longer than one song holds (about 8 minutes, ${PASTE_LIMITS.linesMax} lines). Take out ${cut} line${cut === 1 ? '' : 's'}: we never cut your words.`;
}
