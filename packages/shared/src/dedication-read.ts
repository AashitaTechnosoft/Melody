/**
 * Who a "For someone" shayari is about, read from what was written about them: their name, who they are
 * to the writer, the occasion, the writer's own name and the language. POST /api/dedications/read asks the
 * AI; `readPersonWords` is the quick reading that needs none. It takes a name only where the words mark it
 * as one ("my sister Riya", "Asha ke liye", "नाम सुनीता है"): where it can't tell, the name is asked for.
 */
import { DEDICATION_INPUT_LIMITS, type DedicationOccasion } from './dedication.ts';
import { thoughtLanguage } from './language.ts';
import type { Language } from './types.ts';

export interface PersonReading {
  /** Their name as written; '' when the words don't give it. */
  name: string;
  /** Who they are to the writer ("maa", "best friend"); '' when not said. */
  relation: string;
  /** Null: the words name no occasion. */
  occasion: DedicationOccasion | null;
  /** The writer's own name, only when they give it. */
  from: string;
  /** The language asked for, else the one written in; null when it can't tell. */
  language: Language | null;
}

/** POST /api/dedications/read */
export interface ReadPersonInput {
  details: string;
}

export interface ReadPersonResult {
  reading: PersonReading;
}

/** The words that tell an occasion, in Hindi, Hinglish and English. The first that is found wins. */
const OCCASION_WORDS: [DedicationOccasion, RegExp][] = [
  ['anniversary', /anniversary|saalgirah|सालगिरह|वर्षगांठ/i],
  ['birthday', /birthday|bday|janam ?din|जन्म ?दिन|बर्थ ?डे/i],
  ['wedding', /wedding|getting married|sha+di|शादी|विवाह/i],
  ['farewell', /farewell|retire|vida+i|विदाई|रिटायर/i],
  ['achievement', /promotion|promoted|graduat|topped|new job|सफलता|प्रमोशन|नौकरी/i],
  ['thanks', /thank|shukriya|dhanyava+d|धन्यवाद|शुक्रिया/i],
];

const set = (words: string) => new Set(words.split(' '));

/** Who someone can be to the writer: never a name. */
const RELATIONS = set(
  'mother mom mum mummy mumma father dad daddy papa sister brother friend wife husband daughter son grandmother grandma granny ' +
    'grandfather grandpa teacher boss girlfriend boyfriend fiance fiancee colleague uncle aunt aunty cousin niece nephew senior ' +
    'junior partner mentor principal manager coach maa amma ammi abbu pitaji mataji bhai bhaiya behen behan bahen behna didi dost ' +
    'yaar saheli biwi patni pati beti beta dadi dada nani nana chacha chachi mama mami bua mausi guru sir madam jiju bhabhi saas sasur ' +
    'माँ मां मम्मी अम्मा पापा पिता पिताजी माता बहन दीदी भाई भैया दोस्त सहेली पत्नी बीवी पति बेटी बेटा दादी दादा नानी नाना चाचा ' +
    'चाची मामा मामी बुआ मौसी गुरु सर मैम शिक्षक शिक्षिका भाभी जीजा सास ससुर',
);
/** Words before a relation that belong to it ("best friend", "बड़े भैया"). */
const MODIFIERS = set('best elder younger big little old childhood school college pakka pakke pakki bade badi bada chhote chhoti chhota chote choti chota बड़े बड़ी बड़ा छोटे छोटी छोटा पक्का पक्के पक्की');

const OCCASIONS = set(
  'birthday bday janam janamdin anniversary saalgirah wedding shaadi shadi farewell retirement vidai vidaai party promotion graduation जन्म जन्मदिन बर्थ बर्थडे सालगिरह शादी विदाई रिटायरमेंट प्रमोशन पार्टी',
);

/** Everyday words that can stand where a name would. */
const NOT_NAMES = set(
  'i me my mine we us our you your he him his she her they them their it its who whom this that these those what which there here let ' +
    'a an the and or but if of in on at to for from with without by as is am are was were be been being have has had do does did will ' +
    'would can could should may might must not no so very too also just only than then when where why how all every each some any more most ' +
    'always never turns turning thank thanks mubarak company shop team group doctor ' +
    'mera meri mere mujhe mujhko hum hamara hamari hamare humare tum tumhara tumhari tumhare aap aapka aapki aapke tera teri tere uska uski uske usko ' +
    'unka unki unke unko unhe iska iski iske inka inki inke un yeh ye woh wo apna apni apne sab sabka sabki sabke koi kisi kis kiska kiske jo jis ' +
    'ek aur ya lekin magar par bhi hi toh na nahi nahin mat ka ki ke ko se ne mein hai hain ho hu hoon tha thi raha rahi rahe kar karna kiya liye ' +
    'wala wali wale bahut bohot bhut kuch sirf ab aaj kal parso abhi fir phir kyunki ji din raat subah shaam saal hafte mahine dosto dukaan ' +
    'gift song shayari gaana gana geet poem ghazal video special love life dear sweet lovely beautiful amazing proud happy forever wishes surprise ' +
    'ghar office school college family everyone someone somebody person people god ' +
    'diwali holi eid christmas rakhi raksha bandhan navratri karwa chauth valentine valentines day new year mothers fathers friendship teachers ' +
    'today tomorrow yesterday week month next last monday tuesday wednesday thursday friday saturday sunday ' +
    'january february march april june july august september october november december ' +
    'मैं मुझे मेरा मेरी मेरे हम हमारा हमारी हमारे तुम तुम्हारा तुम्हारी तुम्हारे आप आपका आपकी आपके तेरा तेरी तेरे उसका उसकी उसके उसे उनका उनकी उनके उन्हें ' +
    'इसका इसकी इसके इनका इनकी इनके इन उन इस उस ये यह वो वह अपना अपनी अपने सब सबका सबकी सबके कोई किसी किस जो जिस एक और या लेकिन पर भी ही तो न नहीं मत ' +
    'का की के को से ने में है हैं हो हूँ हूं था थी थे रहा रही रहे कर करना किया लिए वाला वाली वाले बहुत कुछ सिर्फ अब आज कल अभी फिर क्योंकि जी दिन रात साल हफ्ते महीने दोस्तों घर ख़ास खास',
);
const TITLES = set('mr mrs ms miss dr shri shree smt prof श्री श्रीमती डॉ');

interface Word {
  /** As written, without a possessive 's; '' for punctuation. */
  w: string;
  low: string;
  possessive: boolean;
}

const TOKEN = /[\p{L}\p{M}]+(?:['’]s(?![\p{L}]))?|[.,!?।:;\n()—–]|(?<=\s)-(?=\s)/gu;
/** "50th", "50वां": left out, so "Riya ka 50th birthday" reads like "Riya ka birthday". */
const NUMBERS = /\d+(?:st|nd|rd|th|वाँ|वां|वें|वीं)?/gi;

function words(text: string): Word[] {
  return (text.replace(NUMBERS, ' ').match(TOKEN) ?? []).map((t) => {
    if (!/\p{L}/u.test(t)) return { w: '', low: t, possessive: false };
    const w = t.replace(/['’]s$/i, '');
    return { w, low: w.toLowerCase(), possessive: w !== t };
  });
}

const latinCapital = (x: Word | undefined) => !!x && /^(?=\p{Script=Latin})\p{Lu}/u.test(x.w);
const nameLike = (x: Word | undefined) => !!x && x.w.length >= 2 && x.w.length <= 30 && !NOT_NAMES.has(x.low) && !RELATIONS.has(x.low) && !MODIFIERS.has(x.low) && !OCCASIONS.has(x.low);
const capitalise = (w: string) => w.replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/** The name starting at `i`, with its title, surname and "ji"; '' when a title has none after it. */
function nameAt(all: Word[], i: number): string {
  const parts = [capitalise(all[i]!.w)];
  let j = i + 1;
  if (TITLES.has(all[i]!.low)) {
    if (all[j]?.low === '.') j++;
    if (!nameLike(all[j])) return '';
    parts.push(capitalise(all[j]!.w));
    j++;
  }
  if (latinCapital(all[j]) && nameLike(all[j])) parts.push(all[j++]!.w);
  if (all[j]?.low === 'ji' || all[j]?.low === 'जी') parts.push(all[j]!.w);
  return parts.join(' ');
}

const OF = set('ka ki ke का की के');
const JI = set('ji जी');

/** The person's name and the writer's own, where the words mark them. */
function names(all: Word[]): { name: string; from: string } {
  const at = (i: number) => all[i];
  const low = (i: number) => all[i]?.low ?? '';
  const candidates: string[] = [];
  let from = '';
  /** A name, or a title that starts one. */
  const startsName = (i: number) => nameLike(at(i)) || TITLES.has(low(i));
  const take = (i: number) => {
    if (startsName(i)) candidates.push(nameAt(all, i));
  };
  /** The name that ends at `i`: "Neha Sharma" from "Sharma". */
  const takeEndingAt = (i: number) => take(latinCapital(at(i)) && latinCapital(at(i - 1)) && nameLike(at(i - 1)) ? i - 1 : i);

  // Said outright, so these come first.
  for (let i = 0; i < all.length; i++) {
    // "her name is Riya", "नाम: सुनीता"; after "my" or "mera" it is the writer's. "her name means joy" is not one.
    if (['name', 'naam', 'नाम'].includes(low(i))) {
      const linked = ['is', 'hai', 'है', ':'].includes(low(i + 1));
      const j = linked ? i + 2 : i + 1;
      if (startsName(j) && (linked || latinCapital(at(j)) || ['hai', 'है'].includes(low(j + 1)))) {
        if (['my', 'mera', 'मेरा'].includes(low(i - 1))) from ||= nameAt(all, j);
        else take(j);
      }
    }
    // "Amit ki taraf se"
    if (['ki', 'की'].includes(low(i)) && ['taraf', 'तरफ', 'तरफ़', 'or', 'aur', 'ओर'].includes(low(i + 1)) && ['se', 'से'].includes(low(i + 2)) && nameLike(at(i - 1))) from ||= capitalise(at(i - 1)!.w);
    // "I am Rahul", "I'm Rahul", "main Rahul hoon"
    if (low(i) === 'i' && ['am', 'm'].includes(low(i + 1)) && latinCapital(at(i + 2)) && nameLike(at(i + 2))) from ||= nameAt(all, i + 2);
    if (['main', 'mai', 'मैं'].includes(low(i)) && ['hoon', 'hu', 'hun', 'हूँ', 'हूं'].includes(low(i + 2)) && latinCapital(at(i + 1)) && nameLike(at(i + 1))) from ||= at(i + 1)!.w;
  }
  // At the very end: "..., from Priya" or "for Asha from Rahul", but not "she is from Delhi".
  const end = all.length - (all[all.length - 1]?.w === '' ? 1 : 0);
  const signed = end === 2 || at(end - 3)?.w === '' || ['love', 'wishes'].includes(low(end - 3)) || low(end - 4) === 'for';
  if (low(end - 2) === 'from' && signed && latinCapital(at(end - 1)) && nameLike(at(end - 1))) from ||= at(end - 1)!.w;

  for (let i = 0; i < all.length; i++) {
    const x = at(i)!;
    // "my sister Riya"; in small or Devanagari letters only before "ka birthday" or "ke liye".
    if (RELATIONS.has(low(i))) {
      const j = i + 1;
      const marked = OF.has(low(j + 1)) && (OCCASIONS.has(low(j + 2)) || ['liye', 'लिए'].includes(low(j + 2)));
      if (TITLES.has(low(j)) || latinCapital(at(j)) || marked) take(j);
    }
    // "Riya's birthday", "rahul ka birthday", "Gupta ji ki retirement"
    const of = JI.has(low(i + 1)) ? i + 2 : i + 1;
    if ((x.possessive && OCCASIONS.has(low(i + 1))) || (OF.has(low(of)) && OCCASIONS.has(low(of + 1)))) takeEndingAt(i);
    // "Asha ke liye", "राहुल के लिए"
    if (['ke', 'के'].includes(low(i)) && ['liye', 'लिए'].includes(low(i + 1))) {
      const j = JI.has(low(i - 1)) ? i - 2 : i - 1;
      if (latinCapital(at(j)) || j === 0 || RELATIONS.has(low(j - 1))) takeEndingAt(j);
    }
    // "for Riya", "Happy birthday Riya", "janamdin mubarak Riya", "Riya turns 30"
    if (low(i) === 'for' && latinCapital(at(i + 1))) take(i + 1);
    if (low(i) === 'happy' && OCCASIONS.has(low(i + 1))) take(['dear', 'to'].includes(low(i + 2)) ? i + 3 : i + 2);
    if (low(i) === 'mubarak' || low(i) === 'मुबारक') take(i + 1);
    if (latinCapital(x) && ['turns', 'turning'].includes(low(low(i + 1) === 'is' ? i + 2 : i + 1))) takeEndingAt(i);
    // "Riya is my friend", "Riya, my friend", "Riya meri dost hai"
    if ((i === 0 || at(i - 1)?.w === '') && latinCapital(x) && nameLike(x)) {
      let j = i + 1;
      if ((low(j) === 'is' || low(j) === ',') && low(j + 1) === 'my') j += 2;
      else if (['meri', 'mera', 'mere'].includes(low(j))) j += 1;
      else continue;
      while (MODIFIERS.has(low(j))) j++;
      if (RELATIONS.has(low(j))) take(i);
    }
  }
  return { name: candidates.find((n) => n && n !== from) ?? '', from };
}

/** Who they are, with the words that go with it: "best friend", "badi behen". */
function relationIn(all: Word[]): string {
  const i = all.findIndex((x) => RELATIONS.has(x.low));
  if (i < 0) return '';
  let start = i;
  while (start > 0 && MODIFIERS.has(all[start - 1]!.low)) start--;
  return all
    .slice(start, i + 1)
    .map((x) => x.w)
    .join(' ');
}

export function readPersonWords(details: string): PersonReading {
  const all = words(details);
  return {
    ...names(all),
    relation: relationIn(all),
    occasion: OCCASION_WORDS.find(([, re]) => re.test(details))?.[0] ?? null,
    language: thoughtLanguage(details),
  };
}

/**
 * The reading the form shows: the server's for these words, else the quick one. While the person types on,
 * what the server found stays; once they rewrite, only what is still in their words does.
 */
export function mergePersonReading(details: string, server: { details: string; reading: PersonReading } | null): PersonReading {
  const quick = readPersonWords(details);
  const found = server?.reading;
  const exact = server?.details === details;
  // Added to at the end: everything read before still holds.
  const added = !!server && details.startsWith(server.details);
  const said = details.toLowerCase();
  const kept = (value = '') => (added || said.includes(value.toLowerCase()) ? value : '');
  const from = (kept(found?.from) || quick.from).slice(0, DEDICATION_INPUT_LIMITS.from);
  const name = (kept(found?.name) || quick.name).slice(0, DEDICATION_INPUT_LIMITS.name);
  return {
    name: name === from ? '' : name,
    relation: (kept(found?.relation) || quick.relation).slice(0, DEDICATION_INPUT_LIMITS.relation),
    occasion: (exact ? found?.occasion : null) ?? quick.occasion ?? found?.occasion ?? null,
    from,
    language: (exact ? found?.language : null) ?? quick.language ?? found?.language ?? null,
  };
}
