import { defineArea } from '../define.ts';

/** Settings: the passkeys on this account (sign in with a fingerprint, face or screen lock). */
export const passkeys = defineArea({
  about:
    'The passkeys group in the settings of Melody, a song-making app: sign in with a fingerprint, face or screen lock instead of a password. "Passkey" may stay as the usual word apps use in the language. {date} and {used} are dates.',
  en: {
    title: 'Fingerprint and passkeys',
    note: 'Sign in with your fingerprint, face or screen lock. Your phone or computer keeps the passkey; we never see your fingerprint.',
    added: 'Passkey added. Next time, sign in with your fingerprint or face.',
    passkeyN: 'Passkey {n}',
    addedOn: 'Added {date}',
    addedUsed: 'Added {date} · last used {used}',
    remove: 'Remove passkey {n}',
    addAnother: 'Add another passkey',
    addOne: 'Add a passkey',
    addSub: 'Sign in without typing your password',
  },
  hi: {
    title: 'फ़िंगरप्रिंट और पासकी',
    note: 'अपने फ़िंगरप्रिंट, चेहरे या स्क्रीन लॉक से साइन इन करें। पासकी आपके फ़ोन या कंप्यूटर में रहती है; हम आपका फ़िंगरप्रिंट कभी नहीं देखते।',
    added: 'पासकी जुड़ गई। अगली बार फ़िंगरप्रिंट या चेहरे से साइन इन करें।',
    passkeyN: 'पासकी {n}',
    addedOn: '{date} को जोड़ी',
    addedUsed: '{date} को जोड़ी · आख़िरी बार {used} को',
    remove: 'पासकी {n} हटाएँ',
    addAnother: 'एक और पासकी जोड़ें',
    addOne: 'पासकी जोड़ें',
    addSub: 'पासवर्ड लिखे बिना साइन इन करें',
  },
});
