/**
 * Every word on the landing page (design D: the founder's thinking in motion), per language. Hindi and
 * English are written by hand; every other language is translated from these by OpenAI on the API
 * (GET /api/i18n/story?lang=xx) and kept there, one copy per language.
 *
 * The founder's quote is kept in three parts (heart, mind, far sight): the hero lights the matching
 * tile while the karaoke reaches each part. Joined with spaces, the Hindi parts are his words exactly.
 */

/** The languages the picker offers. `native` is the language's own name, shown in the menu. */
export const STORY_LANGS = [
  { code: 'hi', native: 'हिंदी', english: 'Hindi', dir: 'ltr' },
  { code: 'en', native: 'English', english: 'English', dir: 'ltr' },
  { code: 'ta', native: 'தமிழ்', english: 'Tamil', dir: 'ltr' },
  { code: 'te', native: 'తెలుగు', english: 'Telugu', dir: 'ltr' },
  { code: 'mr', native: 'मराठी', english: 'Marathi', dir: 'ltr' },
  { code: 'bn', native: 'বাংলা', english: 'Bangla', dir: 'ltr' },
  { code: 'gu', native: 'ગુજરાતી', english: 'Gujarati', dir: 'ltr' },
  { code: 'kn', native: 'ಕನ್ನಡ', english: 'Kannada', dir: 'ltr' },
  { code: 'ml', native: 'മലയാളം', english: 'Malayalam', dir: 'ltr' },
  { code: 'pa', native: 'ਪੰਜਾਬੀ', english: 'Punjabi', dir: 'ltr' },
  { code: 'or', native: 'ଓଡ଼ିଆ', english: 'Odia', dir: 'ltr' },
  { code: 'ur', native: 'اردو', english: 'Urdu', dir: 'rtl' },
] as const;

export type StoryLang = (typeof STORY_LANGS)[number]['code'];

/** Languages with hand-written strings; the rest come from the API. */
export const STORY_BUILTIN_LANGS = ['hi', 'en'] as const;

export function isStoryLang(code: string | null | undefined): code is StoryLang {
  return !!code && STORY_LANGS.some((l) => l.code === code);
}

export function storyLangInfo(code: StoryLang) {
  return STORY_LANGS.find((l) => l.code === code)!;
}

export interface StoryStrings {
  /** Hero */
  badge: string;
  /** The founder's quote in three parts: heart, mind, far sight. Joined with a space they make the quote. */
  quoteParts: [string, string, string];
  /** Empty in Hindi (his own words); elsewhere says that he said it in Hindi. */
  quoteNote: string;
  listen: string;
  listenSub: string;
  play: string;
  pause: string;
  heart: string;
  heartSub: string;
  mind: string;
  mindSub: string;
  far: string;
  farSub: string;
  create: string;
  home: string;
  photoAlt: string;
  name: string;
  role: string;
  /** For whom: "<forBefore> <relation> <forAfter>" */
  forBefore: string;
  forAfter: string;
  forSub: string;
  /** Nine relations, in his order: friend, love, relatives, siblings, parents, kids, boss, subordinate, PM. */
  rels: string[];
  /** Step 1 */
  s1: string;
  descTitle: string;
  descSub: string;
  recording: string;
  andMore: string;
  orWrite: string;
  typed: string;
  turnsInto: string;
  /** Step 2 */
  s2: string;
  makeTitle: string;
  makeSub: string;
  c1: string;
  c2: string;
  c3: string;
  now: string;
  chorus: string;
  ly1: string;
  ly2: string;
  ly3: string;
  ly4: string;
  ownLyrics: string;
  tempo: string;
  female: string;
  piano: string;
  flute: string;
  strings: string;
  names: string;
  feeling: string;
  asYouSay: string;
  songTitle: string;
  songMeta: string;
  listenChange: string;
  /** Step 3 */
  s3: string;
  videoTitle: string;
  videoSub: string;
  phoneAria: string;
  credit: string;
  on: string;
  off: string;
  f1: string;
  f1Sub: string;
  f2: string;
  f2Sub: string;
  f3: string;
  f3Sub: string;
  f4: string;
  f4Sub: string;
  /** End */
  endQuote: string;
  whoFor: string;
}

export const STORY_STRINGS: Record<'hi' | 'en', StoryStrings> = {
  hi: {
    badge: 'हमने Melody क्यों बनाया',
    quoteParts: ['कुछ दिल से सोचिए,', 'कुछ दिमाग से सोचिए', 'और कुछ अपनी दूर की सोच से भी सोचिए।'],
    quoteNote: '',
    listen: 'पंकज सर की आवाज़ में सुनें', listenSub: 'उनका अपना वॉइस नोट',
    play: 'पंकज सर का वॉइस नोट चलाएँ', pause: 'पंकज सर का वॉइस नोट रोकें',
    heart: 'दिल से', heartSub: 'भावना जो सच्ची हो',
    mind: 'दिमाग से', mindSub: 'समझ जो साफ़ हो',
    far: 'दूर की सोच से', farSub: 'नज़र जो आगे तक जाए',
    create: 'AI से गाना बनाइए', home: 'होम पर जाएँ',
    photoAlt: 'पंकज, संस्थापक, Aashita', name: 'पंकज', role: 'संस्थापक, Aashita',
    forBefore: 'एक गीत, अपने', forAfter: 'के लिए', forSub: 'दोस्त से लेकर प्रधानमंत्री तक, किसी के लिए भी',
    rels: ['दोस्त', 'प्यार', 'रिश्तेदार', 'भाई-बहन', 'माँ-बाप', 'बच्चे', 'बॉस', 'सबऑर्डिनेट', 'प्रधानमंत्री'],
    s1: 'पहला कदम · आप बताइए',
    descTitle: 'बस एक छोटी सी डिस्क्रिप्शन दीजिए',
    descSub: 'चाहे वॉइस नोट से, चाहे लिखित में',
    recording: 'वॉइस नोट रिकॉर्ड हो रहा है', andMore: 'और भी',
    orWrite: 'या लिखकर बताइए',
    typed: 'मेरी दीदी की शादी है। बचपन से वो मेरी सबसे अच्छी दोस्त है, मुझे हमेशा हँसाती है और मेरा ध्यान रखती है।',
    turnsInto: 'Melody इसे गीत के बोल में बदल देगा',
    s2: 'दूसरा कदम · हम बनाते हैं, आप डायरेक्शन देते हैं',
    makeTitle: 'पहले बोल, फिर गीत-संगीत',
    makeSub: 'आपकी ही चॉइस, आपके डायरेक्शन के हिसाब से',
    c1: '1 · बोल', c2: '2 · आपका डायरेक्शन', c3: '3 · गीत-संगीत', now: 'अभी', chorus: 'मुखड़ा',
    ly1: 'बचपन की हर बात में तू,', ly2: 'हर हँसी की सौगात में तू।', ly3: 'दीदी, तू मेरी पहली दोस्त,', ly4: 'हर दुआ, हर याद में तू।',
    ownLyrics: 'अपने बोल दें तो वो जस के तस रहेंगे',
    tempo: 'रफ़्तार', female: 'महिला आवाज़', piano: 'पियानो', flute: 'बाँसुरी', strings: 'स्ट्रिंग्स',
    names: 'नाम का सही उच्चारण', feeling: 'इस लाइन पर ज़्यादा भावना',
    asYouSay: 'जैसा आप कहें, वैसा ही गाना',
    songTitle: 'दीदी, मेरी पहली दोस्त', songMeta: 'मुखड़ा · 96 BPM · महिला आवाज़',
    listenChange: 'सुनिए, बदलिए, फिर से बनाइए',
    s3: 'तीसरा कदम · फ़ोटो से वीडियो',
    videoTitle: 'और आपकी फ़ोटो से, एक लिरिक वीडियो',
    videoSub: 'फ़ोटो दीजिए, बाक़ी Melody करेगा',
    phoneAria: '9:16 का लिरिक वीडियो: फ़ोटो धीरे-धीरे ज़ूम होती हैं, ऊपर गाने का नाम है और गाते ही बोल सफ़ेद से पीले होते हैं',
    credit: 'क्रेडिट लाइन', on: 'चालू', off: 'बंद',
    f1: 'फ़ोटो अपने-आप उम्र के क्रम में', f1Sub: 'बचपन वाली पहले, आज वाली आख़िर में',
    f2: 'शब्द-दर-शब्द पीले बोल', f2Sub: 'सफ़ेद बोल, गाने की लय में पीले होते जाते हैं',
    f3: 'काले बॉर्डर और स्क्रीनशॉट के बटन हटें', f3Sub: 'WhatsApp से आई फ़ोटो भी साफ़ दिखें',
    f4: 'Reels और स्टेटस के लिए तैयार', f4Sub: 'किसी पर नाम या कैप्शन नहीं, जब तक आप न कहें',
    endQuote: '“एक छोटी सी कोशिश है और ये धीरे धीरे आगे बढ़ेगी।”',
    whoFor: 'किसके लिए गीत बनाएँगे?',
  },
  en: {
    badge: 'Why we made Melody',
    quoteParts: ['Think a little with your heart,', 'a little with your mind,', 'and a little with your vision of the future.'],
    quoteNote: 'Pankaj sir said this in Hindi. This is his line in English.',
    listen: 'Listen to Pankaj sir', listenSub: 'His own voice note, in Hindi',
    play: 'Play Pankaj sir’s voice note', pause: 'Pause Pankaj sir’s voice note',
    heart: 'With your heart', heartSub: 'Feeling that is true',
    mind: 'With your mind', mindSub: 'Thinking that is clear',
    far: 'With your vision', farSub: 'Looking far ahead',
    create: 'Create a song using AI', home: 'Go to Home',
    photoAlt: 'Pankaj, Founder, Aashita', name: 'Pankaj', role: 'Founder, Aashita',
    forBefore: 'A song for your', forAfter: '', forSub: 'For anyone, from a friend to the Prime Minister',
    rels: ['Friend', 'Love', 'Relatives', 'Siblings', 'Mom & Dad', 'Kids', 'Boss', 'Team', 'Prime Minister'],
    s1: 'Step 1 · You tell us',
    descTitle: 'Just give a short description',
    descSub: 'As a voice note or in writing',
    recording: 'Recording a voice note', andMore: 'and more',
    orWrite: 'Or type it',
    typed: 'My Didi is getting married. Since we were kids she has been my best friend. She always makes me laugh and looks after me.',
    turnsInto: 'Melody turns it into song lyrics',
    s2: 'Step 2 · We make it, you direct it',
    makeTitle: 'Lyrics first, then the song',
    makeSub: 'Your choice, made the way you direct it',
    c1: '1 · Lyrics', c2: '2 · Your direction', c3: '3 · The song', now: 'Now', chorus: 'Chorus',
    ly1: 'In every childhood story, you,', ly2: 'in every laugh we shared, it’s you.', ly3: 'Didi, you were my first friend,', ly4: 'in every prayer and memory, you.',
    ownLyrics: 'Bring your own lyrics and they stay exactly as written',
    tempo: 'Tempo', female: 'Female voice', piano: 'Piano', flute: 'Flute', strings: 'Strings',
    names: 'Names said right', feeling: 'More feeling on this line',
    asYouSay: 'Sung just the way you ask',
    songTitle: 'Didi, My First Friend', songMeta: 'Chorus · 96 BPM · Female voice',
    listenChange: 'Listen, change it, make it again',
    s3: 'Step 3 · Photos to video',
    videoTitle: 'And from your photos, a lyric video',
    videoSub: 'Add photos, Melody does the rest',
    phoneAria: 'A 9:16 lyric video: photos zoom slowly, the title sits on top and the words turn from white to yellow as they are sung',
    credit: 'Credit line', on: 'on', off: 'off',
    f1: 'Photos line up by age on their own', f1Sub: 'Childhood first, today last',
    f2: 'Lyrics turn yellow word by word', f2Sub: 'White words turn yellow in time with the singing',
    f3: 'Black borders and screenshot buttons cut away', f3Sub: 'Even photos from WhatsApp look clean',
    f4: 'Ready for Reels and Status', f4Sub: 'No names or captions on anyone unless you ask',
    endQuote: '“It’s a small effort, and it will grow, step by step.”',
    whoFor: 'Who will you make a song for?',
  },
};

/** The keys of StoryStrings, for checking a translation has them all. */
export const STORY_STRING_KEYS = Object.keys(STORY_STRINGS.en) as (keyof StoryStrings)[];
