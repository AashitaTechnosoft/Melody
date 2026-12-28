import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchTrack } from '../src/catalog/analysis.ts';
import { describeLines, describeWords, heardShare, placeLines, placeWords, SongTimer, squeezedUnsung, sungPhrases, syllablePace, unaligned, withWords, wordsHeardShare, wordsListener, WELL_SUNG_SHARE, type AlignedWord, type HeardLine, type Listener } from '../src/music/timing.ts';
import { consonants, linesLeftOut, matchWords, type HeardWord } from '../src/music/heard-words.ts';
import type { LyricLine } from '../src/shared.ts';

const HOP = 10;
/** A vocal that is sung during `phrases` (ms). */
function track(phrases: [number, number][], durationMs: number) {
  const hz: (number | null)[] = new Array(durationMs / HOP).fill(null);
  for (const [a, b] of phrases) hz.fill(220, a / HOP, b / HOP);
  return { hopMs: HOP, hz };
}
const heard = (rows: [number, number, number][]): HeardLine[] => rows.map(([startMs, endMs, score]) => ({ startMs, endMs, score }));

// What Whisper and the pitch tracker said about two real generated songs.
const PUNJABI = {
  texts: ['Pind diyan galiyan yaad aundiyan', 'Maa diyan gallan dil nu lubhaundiyan', 'Shehar vich aa ke sab kuch milya', 'Par chain na mileya ik vi ghari', 'Mud ke main aana apne pind nu', 'Khetan di khushboo bulaundi menu', 'Mud ke main aana apne pind nu', 'Yaaran di mehfil bulaundi menu'],
  heard: heard([[340, 2660, 0.451], [5460, 9300, 0.523], [9480, 12700, 0.397], [13060, 22940, 0.166], [22940, 25240, 0.037], [25840, 30060, 0.161], [32720, 35540, 0.834], [36620, 40340, 0.411]]),
  f0: track([[350, 3200], [5340, 9710], [10150, 13060], [14400, 19220], [22380, 26610], [27850, 31280], [32700, 36820], [37530, 41150]], 50_000),
};
const HINDI = {
  texts: ['लौट आ ओ मेरे यार', 'तेरा अब भी है इंतज़ार', 'टूटे ना ये अपना प्यार', 'लौट आ ओ मेरे यार', 'बचपन की वो गलियाँ याद आती हैं', 'तेरी बातें दिल को आज रुलाती हैं'],
  heard: heard([[21780, 23940, 0.29], [27180, 27660, 0.38], [27660, 28780, 0.53], [29660, 31660, 0.71], [32160, 35140, 0.75], [35960, 41800, 0.91]]),
  f0: track([[1820, 3410], [3870, 6190], [6620, 18670], [21780, 24480], [27180, 35230], [35900, 41950]], 45_000),
};

test('lines move to the sung phrase they belong to', () => {
  const out = placeLines(PUNJABI.texts, PUNJABI.heard, new PitchTrack(PUNJABI.f0))!;
  assert.deepEqual(out.map((l) => l.startMs), [350, 5340, 10150, 14400, 22380, 27850, 32700, 37530]);
  for (const [i, l] of out.entries()) assert.ok(l.endMs > l.startMs && l.endMs <= (out[i + 1]?.startMs ?? 50_000));
  assert.equal(out[3].endMs, 19420, 'ends with its own phrase, not where Whisper stretched it to');
});

test('a line nobody sings waits in the silence and leaves its neighbours in place', () => {
  const out = placeLines(HINDI.texts, HINDI.heard, new PitchTrack(HINDI.f0))!;
  assert.deepEqual(out.map((l) => l.startMs), [21780, 24680, 27180, 29660, 32160, 35900]);
  assert.ok(out[1].endMs > 26_000 && out[1].endMs <= 27180);
});

// A run Whisper got wrong: humming until 10 s, and two phrases that hold two lines each, split by a breath.
const HINGLISH = {
  texts: ['Subah ki coffee aur teri smile', 'Ruk jaata hai dil for a little while', 'Office ki bheed mein tu hi dikhe', 'Baaki saari duniya feels so far', 'Tu jo paas ho, everything feels right', 'Andheri raat mein you are my light', 'Tu jo paas ho, everything feels right', 'Chal mere saath into the night'],
  heard: heard([[11600, 14440, 0.446], [15060, 18640, 0.36], [18640, 19900, 0.144], [20400, 24620, 0.563], [25220, 29120, 0.029], [29120, 29600, 0.046], [29600, 29600, 0.592], [29600, 32160, 0.036]]),
  f0: track([[430, 2570], [3200, 4890], [5830, 7420], [8350, 10170], [11820, 15300], [16770, 21020], [21420, 25350], [30760, 34880], [34970, 35260], [35530, 37150], [41190, 45400], [45650, 47840]], 50_000),
};
// A duet Whisper hardly heard: one line at 0.40, in the wrong place.
const DUET = {
  heard: heard([[16580, 19780, 0.086], [21080, 21180, 0.133], [21180, 24540, 0.211], [25700, 28060, 0.007], [28060, 28060, 0.007], [28840, 30240, 0.065], [30580, 34020, 0.067], [34300, 39500, 0.404]]),
  f0: track([[620, 3530], [5490, 10780], [12550, 13450], [15970, 17350], [18420, 20330], [21260, 26510], [28830, 34820], [36450, 40060], [41470, 44670], [45340, 48540]], 50_000),
};
// The last part is cut off: a short well-heard line 4, and lines 9 to 12 where hardly anyone sings.
const CUT_OFF = {
  texts: ['लौट आ ओ मेरे यार', 'तेरा अब भी है इंतज़ार', 'टूटे ना ये अपना प्यार', 'लौट आ ओ मेरे यार', 'बचपन की वो गलियाँ याद आती हैं', 'तेरी बातें दिल को आज रुलाती हैं', 'पैंतीस बरस बीते तेरे बिना', 'फिर भी यादें पास बुलाती हैं', 'लौट आ ओ मेरे यार', 'तेरा अब भी है इंतज़ार', 'टूटे ना ये अपना प्यार', 'लौट आ ओ मेरे यार'],
  heard: heard([[9820, 12140, 0.626], [14880, 17700, 0.928], [19920, 22740, 0.934], [23040, 23340, 0.93], [34780, 38160, 0.808], [39840, 43160, 0.937], [44880, 48280, 0.735], [48360, 53940, 0.814], [55900, 59840, 0.198], [61740, 64900, 0.254], [64900, 69560, 0.287], [69560, 70034, 0.061]]),
  f0: track([[9850, 12510], [14900, 18100], [19910, 23990], [34750, 38430], [39810, 43290], [44880, 48640], [49370, 54110], [59500, 59910], [60780, 61200], [63420, 63690], [64170, 64980]], 70_040),
};

test('lines Whisper lost go to the phrases that are left, split at a breath', () => {
  const out = placeLines(HINGLISH.texts, HINGLISH.heard, new PitchTrack(HINGLISH.f0))!;
  assert.deepEqual([out[0].startMs, out[4].startMs, out[6].startMs, out[7].startMs], [11820, 30760, 41190, 45650]);
  assert.ok(out[5].startMs >= 34970 && out[5].startMs <= 35530);
});

test('when Whisper found hardly any line, the phrases decide alone', () => {
  const out = placeLines(PUNJABI.texts, DUET.heard, new PitchTrack(DUET.f0))!;
  assert.deepEqual(out.slice(3).map((l) => l.startMs), [21260, 28830, 36450, 41470, 45340]);
  const other = placeLines(PUNJABI.texts, PUNJABI.heard.map((h) => ({ ...h, score: 0.15 })), new PitchTrack(PUNJABI.f0))!;
  assert.deepEqual(other.map((l) => l.startMs), [350, 5340, 10150, 14400, 22380, 27850, 32700, 37530]);
});

test('a short line with a high score keeps its place; lines after the singing stops do not squeeze the others', () => {
  const t = new PitchTrack(CUT_OFF.f0);
  const out = placeLines(CUT_OFF.texts, CUT_OFF.heard, t)!;
  assert.deepEqual(out.slice(0, 8).map((l) => l.startMs), [9850, 14900, 19910, 23040, 34750, 39810, 44880, 49370]);
  assert.ok(t.voicedFraction(out[3].startMs, out[3].endMs) > 0.5);
  assert.ok(out[8].startMs >= 54_110);
});

test('lines stay in order and never overlap', () => {
  for (const [texts, rows, f0] of [[PUNJABI.texts, PUNJABI.heard, PUNJABI.f0], [PUNJABI.texts, DUET.heard, DUET.f0], [HINGLISH.texts, HINGLISH.heard, HINGLISH.f0], [CUT_OFF.texts, CUT_OFF.heard, CUT_OFF.f0], [HINDI.texts, HINDI.heard, HINDI.f0]] as const) {
    const out = placeLines([...texts], rows, new PitchTrack(f0))!;
    out.forEach((l, i) => assert.ok(l.endMs > l.startMs && l.endMs <= (out[i + 1]?.startMs ?? Infinity), `line ${i + 1}`));
  }
});

test('too little singing, or an answer of the wrong length, places nothing', () => {
  const t = new PitchTrack(PUNJABI.f0);
  assert.equal(placeLines(PUNJABI.texts, PUNJABI.heard.slice(1), t), undefined);
  assert.equal(placeLines(PUNJABI.texts, PUNJABI.heard, new PitchTrack(track([], 50_000))), undefined, 'no singing');
  assert.equal(placeLines(PUNJABI.texts, PUNJABI.heard, new PitchTrack(track([[1000, 3000]], 50_000))), undefined, 'two seconds for eight lines');
  assert.equal(placeLines([], [], t), undefined);
});

test('phrases: short breaths join, noise is dropped', () => {
  const t = new PitchTrack(track([[1000, 2000], [2200, 3000], [5000, 5100], [8000, 9000]], 10_000));
  assert.deepEqual(sungPhrases(t), [{ startMs: 1000, endMs: 3000 }, { startMs: 8000, endMs: 9000 }]);
});

// ---------- what Whisper wrote down ----------

const said = (rows: [string, number, number][]): HeardWord[] => rows.map(([text, startMs, endMs]) => ({ text, startMs, endMs }));

// A duet whose second verse (lines 13 to 16) nobody sings. Told the lines, Whisper put the last chorus on line 9.
const SKIPPED = {
  texts: ["कृतिका, तू दिल के पास,", "तेरी हर अदा लगे कुछ खास।", "प्रोफेशनल सा ये मीठा साथ,", "दिल में बसता तेरा एहसास।", "छोटी सी प्यारी दोस्त मेरी, कृतिका गोविंद नाम।", "नटखट, शरारती, फिर भी मेहनत तेरा काम।", "लगभग एक साल से जुड़ा है अपना ये विश्वास।", "जो भी कह दूँ, मान भी लेती, बढ़ता जाता एहसास।", "कृतिका, तू दिल के पास,", "तेरी हर अदा लगे कुछ खास।", "प्रोफेशनल सा ये मीठा साथ,", "दिल में बसता तेरा एहसास।", "तुमसे नई नई चीज़ें सीखूँ, हर दिन खोलूँ पंख।", "तुम जो काम दो, मन से कर लूँ, भर दूँ उसमें रंग।", "तेरा अपनापन बहुत अनोखा, लगता कितना खास।", "दोस्ती में भी प्यार सा घुलता, बनता मीठा एहसास।", "कृतिका, तू दिल के पास,", "तेरी हर अदा लगे कुछ खास।", "प्रोफेशनल सा ये मीठा साथ,", "दिल में बसता तेरा एहसास।"],
  heard: heard([[11120, 15180, 0.75], [15900, 19460, 0.864], [20960, 28580, 0.756], [29120, 34460, 0.86], [36840, 41660, 0.712], [41760, 46820, 0.723], [47440, 51560, 0.923], [52060, 56800, 0.767], [90320, 94240, 0.665], [95180, 98620, 0.796], [98820, 104220, 0.359], [105460, 109220, 0.863], [109420, 109960, 0.261], [110030, 110030, 0.0], [110030, 110030, 0.0], [110030, 110030, 0.0], [110030, 110030, 0.0], [110030, 110030, 0.0], [110030, 110030, 0.0], [110030, 110030, 0.0]]),
  words: said([["क्रिट्टिका", 10820, 11900], ["तू", 11900, 12980], ["दिल", 12980, 13440], ["के", 13440, 13820], ["पास", 13820, 14480], ["तेरी", 15200, 16380], ["हर", 16380, 16740], ["दाल", 16740, 17660], ["लगे", 17660, 18200], ["कुछ", 18200, 18600], ["खास", 18600, 19600], ["प्रोफेशनल", 20740, 21820], ["सा", 21820, 22360], ["ये", 22360, 22680], ["मिठा", 22680, 23160], ["सा", 23160, 23720], ["प्रोफेशनल", 25380, 26460], ["सा", 26460, 26880], ["ये", 26880, 27420], ["मिठा", 27420, 27920], ["सा", 27920, 28560], ["दिल", 28560, 29280], ["में", 29280, 29820], ["बसता", 29820, 31300], ["तेरा", 31300, 32620], ["एहसास", 32620, 34540], ["पुट्टी", 34540, 37040], ["सी", 37040, 37460], ["प्यारी", 37460, 38180], ["दोस्त", 38180, 38900], ["मेरी", 38900, 39600], ["टिटिका", 39600, 40380], ["गोन्दना", 40380, 41500], ["नटखट", 41500, 42200], ["शरार", 42200, 42920], ["की", 42920, 43420], ["तिर", 43420, 44760], ["भी", 44760, 45080], ["महनत", 45080, 45700], ["तेरा", 45700, 46020], ["काम", 46020, 46540], ["रगभव", 46540, 47620], ["एक", 47620, 47980], ["साल", 47980, 48620], ["से", 48620, 48960], ["जुड़ा", 48960, 49300], ["है", 49300, 49500], ["अपना", 49500, 50480], ["ये", 50480, 50780], ["दिश्वास", 50780, 51520], ["जो", 51520, 52220], ["भी", 52220, 52420], ["कहे", 52420, 52760], ["दुनान", 52760, 53680], ["भी", 53680, 54020], ["लेती", 54020, 54360], ["बरता", 54360, 55000], ["जाता", 55000, 55860], ["एहसास", 55860, 57000], ["दिल", 63660, 64940], ["में", 64940, 65340], ["बस", 65340, 65780], ["ता", 65780, 66320], ["पेरावे", 66320, 67280], ["हिसास", 67280, 68560], ["दिल", 84520, 85800], ["में", 85800, 86440], ["बस", 86440, 87300], ["ता", 87300, 87300], ["पेरावे", 87300, 87720], ["हिसास", 87720, 88340], ["ख्रिक", 88340, 90520], ["का", 90520, 91260], ["तो", 91260, 92240], ["दिल", 92240, 92740], ["के", 92740, 93080], ["पास", 93080, 94180], ["मेरी", 94180, 95640], ["हर", 95640, 96000], ["अदा", 96000, 96680], ["लगे", 96680, 97480], ["पुछ", 97480, 97820], ["खा", 97820, 98540], ["रोफेशनल", 98540, 101120], ["सा", 101120, 101700], ["ये", 101700, 102580], ["मिठा", 102580, 103060], ["सा", 103060, 103960], ["दिल", 103960, 105660], ["में", 105660, 106120], ["बसता", 106120, 107080], ["तेरा", 107080, 107940], ["हिसास", 107940, 108740]]),
  f0: track([[10920, 11050], [11190, 11380], [11470, 13320], [13390, 13630], [13740, 15070], [15520, 15640], [15840, 18400], [18460, 18600], [18770, 18930], [19070, 19490], [19730, 19800], [20180, 20210], [20290, 20490], [20690, 20840], [20980, 21190], [21280, 21480], [21580, 22110], [22220, 23120], [23180, 23430], [23530, 23790], [23870, 23970], [24100, 27860], [27930, 28120], [28200, 28620], [28750, 29050], [29110, 30890], [31060, 33290], [33470, 34580], [35000, 35070], [35160, 35380], [35520, 36160], [36930, 37310], [37370, 37580], [37760, 38370], [38430, 38550], [38640, 38720], [38980, 39970], [40060, 40160], [40240, 41800], [41930, 41970], [42140, 42350], [42610, 43130], [43210, 43580], [43720, 43780], [43870, 43960], [44660, 46240], [46370, 46880], [47090, 47320], [47490, 48230], [48440, 49980], [50060, 51080], [51260, 53900], [53960, 57880], [57960, 58080], [58140, 58300], [64720, 65770], [65830, 68260], [68320, 68470], [68530, 68600], [68660, 69070], [69220, 69270], [69380, 69490], [69620, 69720], [69850, 72420], [72480, 72730], [72830, 72890], [73070, 73850], [73910, 76840], [76900, 79100], [79310, 79540], [79860, 80040], [80180, 80210], [80320, 81740], [81810, 81860], [85680, 85720], [85790, 87160], [87230, 87840], [87920, 88140], [88250, 88710], [90460, 90580], [90740, 90800], [90910, 94400], [94710, 94990], [95170, 95730], [95800, 97920], [98050, 98190], [98600, 98670], [98730, 98980], [100220, 100760], [100890, 101340], [101470, 102070], [102190, 103030], [103110, 103270], [103390, 104340], [104400, 104460], [104520, 104630], [104730, 104780], [105480, 105560], [105670, 108330], [108440, 109050], [109290, 109660]], 110_030),
};

test('words match by sound, in any script and however they are split', () => {
  assert.equal(consonants('फ़िल्सोफा'), consonants('filsofa'));
  assert.equal(consonants('पंजाब'), 'pjb');
  const [a, b] = matchWords(['Lautt aao mere yaar', 'Tera ab bhi hai intezaar'], said([['लोट', 0, 400], ['आओ', 400, 900], ['मेरे', 900, 1500], ['यार', 1500, 2000], ['तेरा', 3000, 3500], ['अब', 3500, 3700], ['भी', 3700, 4000], ['है', 4000, 4200], ['इंतजार', 4200, 5000]]));
  assert.ok(a!.share > 0.7 && b!.share > 0.7);
  assert.equal(a!.endMs, 2000);
  assert.equal(b!.startMs, 3000);
});

test('matching: nothing heard, and a line that is not among the words', () => {
  assert.deepEqual(matchWords(['लौट आओ'], []), [undefined]);
  assert.deepEqual(matchWords(['आओ'], said([['मेरे', 0, 500]])), [undefined], 'a line without consonants');
  const m = matchWords(SKIPPED.texts, SKIPPED.words);
  for (const i of [12, 13, 14, 15]) assert.ok((m[i]?.share ?? 0) < 0.35, `line ${i + 1}`);
  for (const i of [16, 17, 18, 19]) assert.ok(m[i]!.share >= 0.6, `line ${i + 1}`);
});

test('skipped lines take no time and the last chorus is where it is sung', () => {
  const out = placeLines(SKIPPED.texts, withWords(SKIPPED.texts, SKIPPED.heard, SKIPPED.words), new PitchTrack(SKIPPED.f0))!;
  for (const i of [12, 13, 14, 15]) assert.equal(out[i].endMs, out[i].startMs, `line ${i + 1}`);
  const at = (i: number) => out[i].startMs;
  for (const [i, ms] of [[16, 90_500], [17, 95_000], [18, 100_200], [19, 105_500]]) assert.ok(Math.abs(at(i) - ms) <= 500, `line ${i + 1} at ${at(i)}`);
  for (const l of out.slice(16)) assert.ok(l.endMs - l.startMs > 3000);
  out.forEach((l, i) => assert.ok(l.endMs >= l.startMs && l.endMs <= (out[i + 1]?.startMs ?? Infinity), `line ${i + 1}`));
  // A duet's tracks are cut by the lines: all the singing has to belong to one.
  for (const [a, b] of [[64_700, 81_900], [85_700, 88_700]]) assert.ok(out.some((l) => l.startMs <= a + 500 && l.endMs > a) && out.some((l) => l.endMs >= b - 500 && l.startMs < b));
});

test('words that hardly match any line are not used', () => {
  assert.equal(withWords(PUNJABI.texts, DUET.heard, said([['hello', 0, 500], ['world', 500, 900]])), DUET.heard);
});

const lines: LyricLine[] = PUNJABI.texts.map((text, i) => ({ id: `s-l${i}`, section: 'verse', text, part: 'both', startMs: 0, endMs: 0, notes: [] }));
const makeTimer = (listen: Listener, f0: unknown = PUNJABI.f0, log: (m: string) => void = () => {}) =>
  new SongTimer(listen, { splitAudio: async () => ({ f0 }) as never }, async (args) => (await import('node:fs/promises')).writeFile(args.at(-1)!, 'flac'), log);

test('timer: logs what Whisper heard of each line and where it was placed', async () => {
  const logged: string[] = [];
  const out = (await makeTimer(async () => PUNJABI.heard, PUNJABI.f0, (m) => logged.push(m)).time({ lines, durationMs: 41_000 }, new Uint8Array([1]), 'pa'))!;
  assert.equal(logged.length, 1);
  const rows = logged[0].split('\n');
  assert.match(rows[0], /^\[timing\] s-l0, 8 lines, 41\.00 s, pa: 63% heard/);
  assert.equal(rows.length, 9);
  const h = PUNJABI.heard[2];
  assert.ok(rows[3].startsWith(`  2 ${JSON.stringify(PUNJABI.texts[2])} heard ${(h.startMs / 1000).toFixed(2)}-${(h.endMs / 1000).toFixed(2)} score ${h.score.toFixed(2)}`));
  assert.ok(rows[3].endsWith(` -> placed ${(out[2].startMs / 1000).toFixed(2)}-${(out[2].endMs / 1000).toFixed(2)}`));
});

test('log lines: word starts with how sure, lines that may be left out, and the words heard', () => {
  const row = describeLines(['ek do'], [{ startMs: 71_500, endMs: 72_900, score: 0.4, unsung: true, words: [{ startMs: 71_500, endMs: 72_000, p: 0.9 }, { startMs: 72_100, endMs: 72_900, p: 0.25 }] }], [{ startMs: 84_100, endMs: 86_000 }]);
  assert.equal(row, '  0 "ek do" heard 71.50-72.90 score 0.40 unsung words 71.50/0.90 72.10/0.25 -> placed 84.10-86.00');
  assert.equal(describeLines(['ek', 'do'], [{ startMs: 0, endMs: 500, score: 0 }]), '  0 "ek" heard 0.00-0.50 score 0.00 words -\n  1 "do" not heard');
  assert.equal(describeWords([{ text: 'ek', startMs: 1200, endMs: 1500 }, { text: 'do', startMs: 1600, endMs: 1900 }]), 'ek@1.20 do@1.60');
  assert.equal(describeWords(undefined), 'nothing');
});

test('timer: times, notes and everything else of each line; nothing past the end of the song', async () => {
  const asked: unknown[] = [];
  const timer = makeTimer(async (_path, texts, language) => {
    asked.push(texts.length, language);
    return PUNJABI.heard;
  });
  const out = (await timer.time({ lines, durationMs: 41_000 }, new Uint8Array([1]), 'pa'))!;
  assert.deepEqual(asked, [8, 'pa']);
  assert.equal(out[2].id, 's-l2');
  assert.equal(out[2].startMs, 10150);
  assert.deepEqual(out[2].notes, [{ midi: 57, startMs: 10150, durMs: 2910 }]);
  assert.equal(out[7].endMs, 41_000);
});

test('how well a take is sung: the share of lines heard; the two real songs are sung well enough', () => {
  assert.equal(heardShare(PUNJABI.heard), 5 / 8);
  assert.equal(heardShare(HINDI.heard), 5 / 6);
  for (const song of [PUNJABI, HINDI]) assert.ok(heardShare(song.heard) >= WELL_SUNG_SHARE);
  // A line that may be left out is not heard, however well the forced alignment scores it.
  assert.equal(heardShare([{ startMs: 0, endMs: 1000, score: 0.9, unsung: true }, { startMs: 1000, endMs: 2000, score: 0.5 }]), 0.5);
  assert.equal(heardShare(heard([[0, 1000, 0.2], [1000, 2000, 0.1], [2000, 3000, 0.36]])), 1 / 3);
  assert.equal(heardShare([]), 0);
});

test('timer: a take says how much of it was heard, also when its lines cannot be placed', async () => {
  const take = await makeTimer(async () => PUNJABI.heard).timeTake({ lines, durationMs: 41_000 }, new Uint8Array([1]), 'pa');
  assert.equal(take.heard, 5 / 8);
  assert.equal(take.lines?.length, 8);
  assert.deepEqual(await makeTimer(async () => heard([[0, 1, 0]])).timeTake({ lines, durationMs: 50_000 }, new Uint8Array(), 'pa'), { heard: 0 });
  // Nobody listened: nothing is known about the take.
  assert.deepEqual(await makeTimer(async () => Promise.reject(new Error('it took too long'))).timeTake({ lines, durationMs: 50_000 }, new Uint8Array(), 'pa'), {});
  assert.deepEqual(await makeTimer(async () => PUNJABI.heard, null).timeTake({ lines, durationMs: 50_000 }, new Uint8Array(), 'pa'), {});
});

test('timer: never throws', async () => {
  const song = { lines, durationMs: 50_000 };
  assert.equal(await makeTimer(async () => Promise.reject(new Error('it took too long'))).time(song, new Uint8Array(), 'pa'), undefined);
  assert.equal(await makeTimer(async () => PUNJABI.heard, null).time(song, new Uint8Array(), 'pa'), undefined);
  assert.equal(await makeTimer(async () => heard([[0, 1, 0]])).time(song, new Uint8Array(), 'pa'), undefined);
});

// ---------- words ----------

const sure = (startMs: number, endMs: number, p = 0.9): AlignedWord => ({ startMs, endMs, p });
const onset = (startMs: number, durMs = 300) => ({ midi: 60, startMs, durMs });

test('words: sure words stay where Whisper heard them, then move onto a note start nearby', () => {
  const out = placeWords('ek do teen', { startMs: 1000, endMs: 4000 }, [onset(1000), onset(1900), onset(2400)], [sure(1000, 1500), sure(1800, 2200), sure(2500, 3600)], 250)!;
  assert.deepEqual(out.map((w) => w.startMs), [1000, 1900, 2400]);
  // A word ends when Whisper hears it end, or when the next begins.
  assert.deepEqual(out.map((w) => w.endMs), [1500, 2200, 3600]);
});

test('words: a note further away than a sure word may move is left alone', () => {
  const out = placeWords('ek do', { startMs: 0, endMs: 3000 }, [onset(0), onset(1400)], [sure(0, 900), sure(1000, 2000)], 250)!;
  assert.equal(out[1].startMs, 1000);
});

test('words: unsure words between sure ones share the time by syllables', () => {
  const out = placeWords('ek hazaaron do teen', { startMs: 0, endMs: 5000 }, [], [sure(0, 400), sure(900, 1000, 0.05), sure(3000, 3100, 0.0), sure(4000, 4800)], 250)!;
  // 'ek' (1 syllable) then 'hazaaron' (3) then 'do' (1): 4000 ms over 5 syllables.
  assert.deepEqual(out.map((w) => w.startMs), [0, 800, 3200, 4000]);
});

test('words: unsure words before the first sure one go at the pace, not over the silence', () => {
  // The line starts at 1000, but singing only starts near 4000: the repeated line before it is not these words.
  const out = placeWords('aur teri yaad', { startMs: 1000, endMs: 6000 }, [], [sure(1000, 1200, 0.03), sure(4300, 4700), sure(4800, 5500)], 250)!;
  assert.deepEqual(out.map((w) => w.startMs), [4050, 4300, 4800]);
});

test('words: the first word starts with the line when the line starts just before', () => {
  const out = placeWords('and the night', { startMs: 1000, endMs: 4000 }, [], [sure(0, 100, 0.0), sure(1400, 1600), sure(1700, 3000)], 250)!;
  assert.equal(out[0].startMs, 1000);
  assert.ok(out[1].startMs === 1400 && out[2].startMs === 1700);
});

test('words: unsure words after the last sure one are squeezed into the line', () => {
  const out = placeWords('ek do teen char', { startMs: 0, endMs: 1500 }, [], [sure(0, 200), sure(0, 0, 0), sure(0, 0, 0), sure(0, 0, 0)], 500)!;
  assert.equal(out[0].startMs, 0);
  for (let i = 1; i < 4; i++) assert.ok(out[i].startMs > out[i - 1].startMs && out[i].startMs <= 1500 - 80);
});

test('words: kept inside the line and in order, whatever Whisper says', () => {
  const out = placeWords('ek do teen', { startMs: 1000, endMs: 2000 }, [], [sure(900, 1100), sure(800, 1000), sure(5000, 6000)], 250)!;
  // 'do' heard before 'ek' and 'teen' after the line are not sure where they are.
  assert.equal(out[0].startMs, 1000);
  assert.ok(out[1].startMs >= out[0].startMs + 80 && out[2].startMs >= out[1].startMs + 80 && out[2].startMs <= 1920);
  assert.ok(out.every((w) => w.endMs > w.startMs && w.endMs <= 2000));
});

test('words: nothing when Whisper is sure of no word, its words do not fit the text, or the line takes no time', () => {
  assert.equal(placeWords('ek do', { startMs: 0, endMs: 2000 }, [], [sure(0, 500, 0.1), sure(600, 900, 0.2)], 250), undefined);
  assert.equal(placeWords('ek do', { startMs: 0, endMs: 2000 }, [], [sure(0, 500)], 250), undefined);
  assert.equal(placeWords('ek do', { startMs: 0, endMs: 2000 }, [], undefined, 250), undefined);
  assert.equal(placeWords('ek do', { startMs: 3000, endMs: 3000 }, [], [sure(3000, 3000), sure(3000, 3000)], 250), undefined);
});

test('words: one the forced alignment gives no time is not sure of', () => {
  const out = placeWords('ek do teen', { startMs: 0, endMs: 3000 }, [], [sure(0, 400), sure(1500, 1500), sure(2000, 2500)], 250)!;
  assert.deepEqual(out.map((w) => w.startMs), [0, 1000, 2000]);
});

test('words: a held word lasts until the next is sung, or until the voice stops before a breath', () => {
  // Sung 1000-2600 without a break (the held "do" with a 40 ms dip), a breath, then "teen" 2900-3800.
  const f0 = new PitchTrack(track([[1000, 2000], [2040, 2600], [2900, 3800]], 5000));
  // Whisper ends each word where its vowel's first moment ends.
  const aligned = [sure(1000, 1300), sure(1400, 1700), sure(2900, 3200)];
  const out = placeWords('ek do teen', { startMs: 1000, endMs: 4000 }, [], aligned, 250, f0)!;
  assert.deepEqual(out.map((w) => w.startMs), [1000, 1400, 2900]);
  // "ek" runs on into "do"; "do" is held through the dip and ends with the voice, not at "teen";
  // "teen", the line's last word, ends with the voice too, not at the line's end.
  assert.deepEqual(out.map((w) => w.endMs), [1400, 2600, 3800]);
  // Without the pitch, Whisper's ends stay.
  assert.deepEqual(placeWords('ek do teen', { startMs: 1000, endMs: 4000 }, [], aligned, 250)!.map((w) => w.endMs), [1300, 1700, 3200]);
});

test('words: a word Whisper stretches over a rest ends with the voice, a break inside it does not end it', () => {
  // "ek" has a 200 ms break inside it (Whisper hears it go on to 900); "do" is sung 1000-1500 but
  // Whisper stretches it over the rest to 1900; "teen", a guess, is sung 2500-2900, then a rest.
  const f0 = new PitchTrack(track([[0, 300], [500, 900], [1000, 1500], [2500, 2900]], 5000));
  const out = placeWords('ek do teen char', { startMs: 0, endMs: 4000 }, [], [sure(0, 900), sure(1000, 1900), sure(0, 0, 0), sure(3300, 3800)], 500, f0)!;
  assert.deepEqual(out.map((w) => w.startMs), [0, 1000, 2150, 3300]);
  assert.deepEqual(out.map((w) => w.endMs), [1000, 1500, 2900, 3800]);
  // Nothing sung at all for a guess: it lasts until the line's end, as before.
  const quiet = placeWords('ek do', { startMs: 0, endMs: 3000 }, [], [sure(0, 500), sure(0, 0, 0)], 1000, new PitchTrack(track([[0, 500]], 5000)))!;
  assert.deepEqual(quiet.map((w) => w.endMs), [500, 3000]);
});

test('words: the line\'s last word ends where the voice stops, not where Whisper stretched it to the next line', () => {
  // As Whisper aligned a real line: its last word runs on to where the next line starts (9360), but
  // the voice stops at 8900 and the line was placed to end 200 ms after that.
  const f0 = new PitchTrack(track([[7300, 8900], [9360, 10000]], 12_000));
  const out = placeWords('teri yaad mein', { startMs: 7300, endMs: 9100 }, [], [sure(7300, 7700), sure(7700, 8000), sure(8000, 9360)], 250, f0)!;
  assert.deepEqual(out.map((w) => w.endMs), [7700, 8000, 8900]);
});

test('words: one Whisper starts late after a breath starts where the singing does', () => {
  // "do" is sung from 1700 after a breath; Whisper starts it at 2000.
  const f0 = new PitchTrack(track([[1000, 1500], [1700, 2600]], 5000));
  const out = placeWords('ek do', { startMs: 1000, endMs: 3000 }, [], [sure(1000, 1300), sure(2000, 2400)], 250, f0)!;
  assert.deepEqual(out, [{ startMs: 1000, endMs: 1500 }, { startMs: 1700, endMs: 2600 }]);
  // Sung on from "ek" without a breath: the pitch can't tell, Whisper's start stays.
  const legato = placeWords('ek do', { startMs: 1000, endMs: 3000 }, [], [sure(1000, 1300), sure(2000, 2400)], 250, new PitchTrack(track([[1000, 2600]], 5000)))!;
  assert.deepEqual(legato, [{ startMs: 1000, endMs: 2000 }, { startMs: 2000, endMs: 2600 }]);
  // Singing that began further back than a late start is not this word's.
  const far = placeWords('ek do', { startMs: 1000, endMs: 3000 }, [], [sure(1000, 1100), sure(2000, 2400)], 250, new PitchTrack(track([[1000, 1100], [1400, 2600]], 5000)))!;
  assert.equal(far[1].startMs, 2000);
});

// A live English song (4 Dec) whose singer repeated words, left some out and sang others differently.
const CHANGED = {
  texts: ["My block is close, but I don't mind the night", 'With you in mind, the whole walk feels so bright', 'These city lights are shining in my eyes', 'I think of you and feel my spirits rise', 'I whisper, “I love you,” soft and low'],
  // Told the lines, Whisper places every word, also the ones nobody sings.
  forced: [
    { startMs: 53580, endMs: 56900, score: 0.924 },
    { startMs: 58600, endMs: 64620, score: 0.74, words: [sure(58600, 58700, 0.81), sure(58700, 58940, 1), sure(58940, 59180, 0.77), sure(59180, 59600, 0.52), sure(61120, 61220, 0.17), sure(61220, 62760, 0.96), sure(62760, 63580, 0.65), sure(63580, 63980, 0.93), sure(63980, 64320, 0.98), sure(64320, 64620, 0.62)] },
    { startMs: 65560, endMs: 67500, score: 0.598, words: [sure(65560, 65700, 0), sure(65700, 66080, 0), sure(66080, 66080, 0.99), sure(66080, 66080, 0.05), sure(66080, 66080, 0.85), sure(66080, 66480, 0.91), sure(66480, 66720, 0.99), sure(66720, 67500, 0.99)] },
    { startMs: 68100, endMs: 72200, score: 0.9 },
    { startMs: 87460, endMs: 89220, score: 0.236 },
  ] as HeardLine[],
  // What it heard unprompted.
  words: said([['My', 53000, 53680], ['block', 53680, 53960], ['is', 53960, 54260], ['closed,', 54260, 54600], ['but', 54860, 55180], ['I', 55180, 55340], ['don\'t', 55340, 55640], ['mind', 55640, 55900], ['the', 55900, 56380], ['night', 56380, 56820], ['With', 58020, 58700], ['you', 58700, 58940], ['in', 58940, 59180], ['mind,', 59180, 59520], ['with', 59680, 61140], ['you', 61140, 61440], ['in', 61440, 61740], ['mind', 61740, 62180], ['The', 62180, 62500], ['whole', 62500, 62800], ['walk', 62800, 63580], ['feels', 63580, 63980], ['so', 63980, 64340], ['bright', 64340, 64620], ['A', 64620, 65540], ['shining', 65540, 66240], ['in', 66240, 66460], ['my', 66460, 66740], ['eyes', 66740, 67400], ['I', 68100, 68780], ['think', 68780, 68960], ['of', 68960, 69280], ['you', 69280, 69640], ['and', 69640, 70580], ['feel', 70580, 70900], ['my', 70900, 71240], ['spirits', 71240, 71760], ['rise', 71760, 72200], ['I', 89260, 90040], ['whisper', 90040, 90580], ['Soft', 93860, 94640], ['and', 94640, 95220], ['low', 95220, 95640]]),
};

test('words: where they were heard sung, also when the singer repeats, leaves out or changes words', () => {
  const [, repeated, cut, , changed] = withWords(CHANGED.texts, CHANGED.forced, CHANGED.words);
  // "With you in mind" twice: the line starts with the first, and "the whole" waits for the repeat to end.
  assert.ok(repeated.words![0].startMs < 59_000);
  assert.deepEqual(repeated.words!.slice(4, 6).map((w) => w.startMs), [62180, 62500]);
  // "These city lights are" never sung: not sure of, and "shining" is where it was heard, not where it was forced.
  assert.ok(cut.words!.slice(0, 4).every((w) => w.p < 0.3));
  assert.equal(cut.words![4].startMs, 65640, 'its first heard word: at most two syllables before it ends');
  // A word both agree on keeps the forced time.
  assert.equal(cut.words![5].startMs, 66080);
  // "“I love you,”" left out, then a long wait: "soft and low" still belong to the line.
  assert.equal(changed.endMs, 95640);
  assert.equal(changed.words![3].p, 0);
  assert.equal(changed.words![5].startMs, 93860);
});

test('matching: a line waits through a silence, not through other words', () => {
  assert.equal(matchWords(['ek do teen'], said([['ek', 0, 400], ['do', 400, 800], ['teen', 6000, 6500]]))[0]!.endMs, 6500);
  assert.equal(matchWords(['ek do teen'], said([['ek', 0, 400], ['do', 400, 800], ['mala', 3000, 3500], ['teen', 6000, 6500]]))[0]!.endMs, 800);
  assert.equal(matchWords(['ek do teen'], said([['ek', 0, 400], ['do', 400, 800], ['teen', 9000, 9500]]))[0]!.endMs, 800);
});

test('pace: from sure words one after the other, else a default', () => {
  const texts = ['ek do teen char paanch chhe'];
  const words = [sure(0, 0), sure(300, 0), sure(600, 0), sure(900, 0), sure(1200, 0), sure(1500, 0)];
  assert.equal(syllablePace(texts, [{ startMs: 0, endMs: 0, score: 1, words }]), 300);
  assert.equal(syllablePace(texts, [{ startMs: 0, endMs: 0, score: 1 }]), 250);
});

test('timer: words of each line where Whisper heard them, and old word times dropped', async () => {
  // Whisper is sure of the words of line 2 (7 words), from where it starts.
  const words = [0, 1, 2, 3, 4, 5, 6].map((k) => sure(10150 + k * 400, 10150 + k * 400 + 300));
  const withOld = lines.map((l) => ({ ...l, words: [{ startMs: 1, endMs: 2 }] }));
  const timer = makeTimer(async () => PUNJABI.heard.map((h, i) => (i === 2 ? { ...h, words } : h)));
  const out = (await timer.time({ lines: withOld, durationMs: 41_000 }, new Uint8Array([1]), 'pa'))!;
  assert.deepEqual(out[2].words?.map((w) => w.startMs), [10150, 10550, 10950, 11350, 11750, 12150, 12550]);
  assert.equal(out[1].words, undefined);
});

test('without the words heard, lines squeezed into the end of the song may be left out', () => {
  const texts = ['मिलकर ये धुन फिर से गाएँ', 'तो ये शाम हुई और भी प्यारी', 'बातों में कुछ पल ठहर जाएँ'];
  // Measured on a real song: Whisper put the last lines it could not find into the song's last tenth of a second.
  const aligned = heard([[105360, 110320, 0.95], [126020, 126080, 0.37], [130040, 130040, 0]]);
  const out = squeezedUnsung(texts, aligned);
  assert.deepEqual(out[0], aligned[0]);
  assert.equal(out[1].unsung, true);
  assert.equal(out[1].score, 0);
  assert.equal(out[2].unsung, true);
  // A short line that Whisper is sure of stays.
  assert.equal(squeezedUnsung(['ओ'], heard([[1000, 1040, 0.9]]))[0].unsung, undefined);
});

test('words heard: a run of left-out words counts against a take, a single misheard word does not', () => {
  const texts = ['Take me back to where it started', 'Every road was ours to roam'];
  // Whisper's words, a word each 400 ms.
  const sung = (ws: string[]): HeardWord[] => ws.map((text, i) => ({ text, startMs: i * 400, endMs: i * 400 + 350 }));
  assert.equal(wordsHeardShare(texts, sung(texts.join(' ').split(' '))), 1);
  // One word misheard: still all sung.
  assert.equal(wordsHeardShare(texts, sung('Take me back to where it started Every boat was ours to roam'.split(' '))), 1);
  // The second line left out: its 6 words of 13 are missing.
  assert.equal(wordsHeardShare(texts, sung(texts[0].split(' '))), 7 / 13);
  assert.equal(wordsHeardShare(texts, []), undefined, 'nothing written down: no judgement');
});

test('whisper-1: lines go where their words were heard, the rest are not found and may be left out', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const dir = await mkdtemp((await import('node:path')).join((await import('node:os')).tmpdir(), 'timing-test-'));
  try {
    const mp3 = `${dir}/vocals.mp3`;
    await writeFile(mp3, 'mp3 bytes');
    const asked: [string, string, string][] = [];
    const logged: string[] = [];
    const listen = wordsListener(async (audio, mimeType, language) => {
      asked.push([new TextDecoder().decode(audio), mimeType, language]);
      return SKIPPED.words;
    }, (m) => logged.push(m));
    const out = await listen(mp3, SKIPPED.texts, 'hi', 1000);
    assert.deepEqual(asked, [['mp3 bytes', 'audio/mpeg', 'hi']]);
    assert.match(logged[0], /^\[timing\] whisper-1 in \d+\.\d s heard: क्रिट्टिका@10\.82/);
    assert.equal(out.length, SKIPPED.texts.length);
    // The first verse and chorus were sung and heard: where Whisper heard them.
    assert.ok(out.slice(0, 4).every((l) => l.heard && l.score > 0.35));
    // Where the local Whisper (forced alignment and words) puts the lines it heard too.
    const local = withWords(SKIPPED.texts, SKIPPED.heard, SKIPPED.words);
    out.forEach((l, i) => l.heard && local[i].heard && assert.deepEqual([l.startMs, l.endMs], [local[i].startMs, local[i].endMs], `line ${i}`));
    // And on the pitch, every line ends up where the local Whisper's would: measured on this real song.
    const pitch = new PitchTrack(SKIPPED.f0);
    assert.deepEqual(placeLines(SKIPPED.texts, out, pitch), placeLines(SKIPPED.texts, local, pitch));
    // The second verse nobody sang: not found, and may be left out.
    assert.ok(out.slice(12, 16).every((l) => l.score === 0 && l.unsung));
    assert.equal(out.wordsHeard, wordsHeardShare(SKIPPED.texts, SKIPPED.words));
    assert.deepEqual(out.leftOut, linesLeftOut(SKIPPED.texts, SKIPPED.words));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('whisper-1: the lines are placed on the singing by the words heard', async () => {
  // Each Punjabi line sung at its phrase, a word every 350 ms.
  const phrases = [350, 5340, 10150, 14400, 22380, 27850, 32700, 37530];
  const words = PUNJABI.texts.flatMap((t, i) => t.split(' ').map((text, k) => ({ text, startMs: phrases[i] + k * 350, endMs: phrases[i] + k * 350 + 300 })));
  const listen = wordsListener(async () => words);
  const timer = makeTimer(async (path, texts, language, ms) => listen(path, texts, language, ms));
  const out = await timer.timeTake({ lines, durationMs: 41_000 }, new Uint8Array([1]), 'pa');
  assert.deepEqual(out.lines!.map((l) => l.startMs), phrases);
  assert.equal(out.words, 1);
  assert.equal(out.heard, 1);
});

test('whisper-1: lines with no forced alignment are spread over the words heard, found nowhere', () => {
  assert.deepEqual(unaligned(['a', 'b'], said([['x', 1000, 1500], ['y', 4500, 5000]])), heard([[1000, 3000, 0], [3000, 5000, 0]]));
  assert.deepEqual(unaligned(['a', 'b'], []), heard([[0, 0, 0], [0, 0, 0]]));
});

test('lines left out: the ones nobody sang on a real song, never a sung one', () => {
  // The second verse (13 to 16), which nobody sang, and lines 10 and 11 of the chorus before it, of which little was heard.
  assert.deepEqual(linesLeftOut(SKIPPED.texts, SKIPPED.words), [9, 10, 12, 13, 14, 15]);
});

test('lines left out: not judged without words, on a line too short to tell, or in a script that can not be read', () => {
  assert.equal(linesLeftOut(['लौट आ ओ मेरे यार'], []), undefined);
  assert.deepEqual(linesLeftOut(['लौट आ ओ मेरे यार', 'ओ आओ', 'کوئی بات نہیں'], said([['लोट', 0, 400], ['आ', 400, 600], ['ओ', 600, 800], ['मेरे', 900, 1500], ['यार', 1500, 2000]])), []);
});
