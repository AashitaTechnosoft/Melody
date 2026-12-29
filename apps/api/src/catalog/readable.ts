/**
 * Puts the times of Urdu-script lyrics on the same song's words in Latin script. Old Hindi songs are often
 * timed only in Urdu script, which most who sing them here can't read, while the Latin words have no times.
 * Lines are matched by their consonants. No Node here: the web app uses it.
 */

const URDU_SOUNDS: Record<string, string> = {
  ب: 'b', پ: 'p', ت: 't', ٹ: 't', ث: 's', ج: 'j', چ: 'c', ح: 'h', خ: 'kh', د: 'd', ڈ: 'd', ذ: 'j', ر: 'r', ڑ: 'r', ز: 'j', ژ: 'j',
  س: 's', ش: 's', ص: 's', ض: 'j', ط: 't', ظ: 'j', غ: 'g', ف: 'f', ق: 'k', ک: 'k', ك: 'k', گ: 'g', ل: 'l', م: 'm', ن: 'n', ں: 'n',
  ہ: 'h', ھ: 'h', ۂ: 'h', ۃ: 't',
};

/** The consonants of a line, the same for both scripts. Vowels, and the letters that are often one, are left out. */
export function consonants(line: string): string {
  if (/\p{Script=Arabic}/u.test(line)) return [...line].map((c) => URDU_SOUNDS[c] ?? '').join('');
  return line
    .toLowerCase()
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/[^bcdfghjklmnprst]/g, '');
}

/** 0 to 1: the share of the longer one's sounds that both have, in order. */
function alike(a: string, b: string): number {
  if (!a || !b) return 0;
  let row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = x === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
    row = next;
  }
  return row[b.length]! / Math.max(a.length, b.length);
}

/** A line is taken as the same from here up. */
const SAME = 0.6;

/**
 * `timed` with each line's words replaced by the line of `plain` that sounds the same. Undefined unless at
 * least four lines in five have one, as `plain` is then of another version of the song.
 */
export function inLatin<T extends { text: string }>(timed: T[], plain: string[]): T[] | undefined {
  const sounds = plain.map((text) => ({ text, c: consonants(text) }));
  let sung = 0;
  let found = 0;
  const lines = timed.map((line) => {
    if (!line.text.trim()) return line;
    sung++;
    const want = consonants(line.text);
    let best = { text: line.text, score: 0 };
    for (const p of sounds) {
      const score = alike(want, p.c);
      if (score > best.score) best = { text: p.text, score };
    }
    if (best.score < SAME) return line;
    found++;
    return { ...line, text: best.text };
  });
  return sung > 0 && found * 5 >= sung * 4 ? lines : undefined;
}
