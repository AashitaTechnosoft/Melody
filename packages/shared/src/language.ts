/** Hears Hindi in an idea, so its song is written and sung in Hindi unless the user picks a language. */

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
