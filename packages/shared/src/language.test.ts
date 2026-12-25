import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHindi, isRomanHindi, thoughtLanguage, thoughtShayariLanguage } from './language.ts';

test('isHindi: Hindi in Devanagari', () => {
  for (const t of ['मुझे अपने पुराने दोस्तों की याद आती है', 'दिल', 'पहली बारिश और चाय, Mumbai में']) assert.ok(isHindi(t), t);
});

test('isHindi: spoken Hindi that came back in Urdu script', () => {
  assert.ok(isHindi('مجھے تمہاری یاد آتی ہے'));
});

test('isHindi: Hindi in English letters, as people type it', () => {
  for (const t of [
    'mujhe tumhari yaad aati hai',
    'Meri maa ke liye ek gaana, unki chai aur subah ki baatein',
    'pehli baarish mein hum mile the',
    'bachpan ke dost ki yaad, school ke din',
    'Main apne ghar se bahut door hoon',
    'papa ko gaye ek saal ho gaya. aaj almari mein unki purani chappal dikhi to rona aa gaya. kuch likh do unke liye',
    'boss ne sabke saamne meeting mein insult kiya. ab main dikha dungi ki main kya hoon. shayari chahiye',
    'husband ko anniversary pe surprise dena hai. hum pehli baar Shatabdi train mein mile the, unhone apni window seat de di thi',
  ])
    assert.ok(isHindi(t), t);
});

test('isHindi: English stays English, also with a Hindi word or name in it', () => {
  for (const t of [
    '',
    'hai',
    'Missing my best friend who moved to another city',
    'Late-night drives with you and old songs on the radio',
    'Monsoon evening, chai, and the first time we met',
    'Finally believing in myself after a hard year',
    'One tab open, jab and hook, the din of the crowd, a blue hue',
    'My dil belongs to the girl I met in Mumbai last summer',
    'The main thing is to hum in the rain, par for the course, are you with me',
  ])
    assert.ok(!isHindi(t), t);
});

test('isRomanHindi: Hindi in English letters only', () => {
  for (const t of ['mujhe tumhari yaad aati hai', 'pehli baarish mein hum mile the']) assert.ok(isRomanHindi(t), t);
  for (const t of ['मुझे तुम्हारी याद आती है', 'मुझे uski yaad aati hai', 'مجھے تمہاری یاد آتی ہے', 'Missing my best friend', '']) assert.ok(!isRomanHindi(t), t);
});

test('thoughtLanguage: the language a thought is written in, or asks for', () => {
  const cases: [string, string | null, string][] = [
    ['write a shayari for my wife, 10 years of marriage, she still makes my chai every morning before I wake up', 'english', 'english'],
    ['Missing my best friend', 'english', 'english'],
    ['Waiting all night for one message from her', 'english', 'english'],
    ['papa ko gaye ek saal ho gaya', 'hindi', 'roman'],
    ['मेरी बेस्ट फ्रेंड की शादी है', 'hindi', 'hindi'],
    ['write a song in Hindi for my mother', 'hindi', 'hindi'],
    ['meri maa ke liye english mein likho', 'english', 'english'],
    ['ek urdu shayari chahiye meri biwi ke liye', 'urdu', 'urdu'],
    ['a Punjabi song for my brother', 'punjabi', 'hindi'],
    ['माँ के लिए इंग्लिश में लिखो', 'english', 'english'],
    ['english mein nahi, dil se likho mere yaar ke liye', 'hindi', 'roman'],
    ['tere naal pyaar ho gaya sohniye', 'hindi', 'roman'],
    ['Aarav', null, 'hindi'],
    ['', null, 'hindi'],
  ];
  for (const [text, song, shayari] of cases) {
    assert.equal(thoughtLanguage(text), song, text);
    assert.equal(thoughtShayariLanguage(text), shayari, text);
  }
});
