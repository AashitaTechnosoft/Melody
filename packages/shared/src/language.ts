/** Hears the language of an idea, so its song or shayari is written in it unless the user picks a language. */
import type { ShayariLanguage } from './shayari.ts';
import type { Language } from './types.ts';

const WORD = /[\p{L}\p{M}]+/gu;
/** Devanagari, and Urdu script: spoken Hindi is sometimes written down in it. */
const SCRIPT = /[\p{Script=Devanagari}\p{Script=Arabic}]/u;

/**
 * Common Hindi words in English letters. Hindi words that are also everyday English ("main", "to", "the", "me",
 * "is", "in", "hum", "are", "par", "tab", "hue", "jab", "din") are left out, so English doesn't match by accident.
 */
const ROMAN_HINDI = new Set(
  (
    'hai hain hoon tha thi thay hota hoti hote hua hui hoga hogi raha rahi rahe gaya gayi gaye kar karna karta karti karte kiya ' +
    'kya kyu kyun kyon kaise kaisa kaisi kahan kab kaun kitna kitni agar lekin magar phir fir kyunki ' +
    'mein mai mera meri mere mujhe mujhko tera teri tere tujhe tujhko tum tumhara tumhari tumhare tumhe tumhein ' +
    'humara humari hamara hamari humein hamein apna apni apne uska uski uske usko unka unki unke iska iski iske ' +
    'nahi nahin nhi bahut bohot bhut sirf bhi aur toh woh yeh ye ki ka ke ko se wala wali wale ' +
    'dil pyaar pyar ishq mohabbat yaad yaadein yaadon zindagi jindagi khushi dukh dard sapna sapne dost dosti yaar ' +
    'ghar maa papa bhai behen raat shaam subah barish baarish chai baat baatein pehli pehla saath sath bina liye ' +
    'aata aati aate aaya aayi jaata jaati jaate chahta chahti chahiye likho likha bolo gaana gana accha acha ' +
    'ko ne pe ek aaj kal ab abhi kuch sab sabke sabko saamne samne saal baad baar pehle jo wo vo usne unhone unhe unko ' +
    'bas haan nahin mat tak wahan yahan kahin kabhi hamesha ho hogaya lag laga lagi lagta lagti lage dikha dikhi dekha dekhi ' +
    'mila mili mile milna rehta rehti rehte karo karke karni banao banana banaya dena dene deta deti diya dungi dunga ' +
    'likh likhna likhdo rona roya royi purana purani naya nayi naye sakte sakta sakti jaaye jaye shayari'
  ).split(' '),
);

/** The share of words that must be Hindi: a few Hindi words in an English idea don't make it Hindi. */
const SHARE = 0.4;

/** True when an idea is written in Hindi, in its own script or in English letters. */
export function isHindi(text: string): boolean {
  const words = text.toLowerCase().match(WORD) ?? [];
  const hindi = words.filter((w) => SCRIPT.test(w) || ROMAN_HINDI.has(w));
  const script = hindi.some((w) => SCRIPT.test(w));
  // One word in English letters is too little to go by.
  return hindi.length >= (script ? 1 : 2) && hindi.length >= words.length * SHARE;
}

/** True when an idea is Hindi typed in English letters only ("mujhe uski yaad aati hai"): its words are written back the same way. */
export function isRomanHindi(text: string): boolean {
  return isHindi(text) && !SCRIPT.test(text);
}

/** Everyday English words that Hindi in English letters doesn't use, to tell English from other languages in Latin letters. */
const ENGLISH = new Set(
  (
    'the a an and or but if of in on at to for from with without about after before into over my your his her our their me you he she it we they ' +
    'i am is are was were be been being have has had do does did will would can could should this that these those what who when where why how ' +
    'not no all every each some still again always never one first last ago old new write make song poem love miss missing waiting friend friends'
  ).split(' '),
);

/** English: only Latin letters, two words or more, and a good part of them everyday English words. */
function isEnglish(text: string): boolean {
  const words = text.toLowerCase().match(WORD) ?? [];
  if (words.length < 2 || words.some((w) => !/^\p{Script=Latin}+$/u.test(w))) return false;
  return words.filter((w) => ENGLISH.has(w)).length >= words.length * 0.3 && !isHindi(text);
}

const NAMED = 'hindi|english|urdu|hinglish|punjabi|bengali|tamil|telugu|nepali|spanish|french';
const ASKED = new RegExp(`(?<!not )\\bin (${NAMED})\\b|\\b(${NAMED}) (?:mein|mai|me|song|gaana|gana|geet|shayari|poem|poetry|lyrics|ghazal)\\b(?! (?:nahi|nahin|mat)\\b)`, 'i');

/**
 * The language to write an idea's song in: the one it asks for ("a song in Punjabi", "english mein likho"),
 * else the one it is written in. Null when it can't tell.
 */
export function thoughtLanguage(text: string): Language | null {
  const asked = ASKED.exec(text);
  if (asked) return (asked[1] ?? asked[2])!.toLowerCase() as Language;
  if (/(?:अंग्रेज़ी|अंग्रेजी|इंग्लिश) (?:में|गाना|शायरी)/u.test(text)) return 'english';
  if (isHindi(text)) return 'hindi';
  return isEnglish(text) ? 'english' : null;
}

/** The language and letters to write a thought's shayari in: as thoughtLanguage, Hindi in the letters it was typed in. */
export function thoughtShayariLanguage(text: string): ShayariLanguage {
  const language = thoughtLanguage(text);
  if (language === 'english' || language === 'urdu') return language;
  return language === 'hinglish' || isRomanHindi(text) ? 'roman' : 'hindi';
}
