import { defineArea } from '../define.ts';

/** Pieces of the voice test and voice profile: the ask-first delete row, the recording upload notice, the range keyboard and the voice test card. */
export const voiceParts = defineArea({
  about:
    'Small parts of the voice test and voice profile in Melody, a singing app: a row that asks before deleting, a notice about saving the voice test recording, a keyboard picture of the person\'s vocal range (read by screen readers) and a card that invites them to take the 1-minute voice test. Note names like C4 or G#3 stay as they are.',
  en: {
    cancel: 'Cancel',
    savingRecording: 'Saving your voice recording…',
    noProfile: 'Your voice recording wasn’t saved, because your voice profile is no longer on your account. Take the voice test again.',
    notSaved: 'Your profile is saved, but we couldn’t save your voice recording.',
    notSavedOlder: 'Your profile is saved, but we couldn’t save your voice recording. Your earlier recording is still there.',
    retry: 'Retry',
    recordAgain: 'Record again',
    rangeLabel: 'Your range on a keyboard: comfortable {comfortLow} to {comfortHigh}, reachable {low} to {high}',
    takeTest: 'Take the 1-minute voice test.',
  },
  hi: {
    cancel: 'रद्द करें',
    savingRecording: 'आपकी आवाज़ की रिकॉर्डिंग सेव हो रही है…',
    noProfile: 'आपकी आवाज़ की रिकॉर्डिंग सेव नहीं हुई, क्योंकि आपकी वॉइस प्रोफ़ाइल अब आपके अकाउंट में नहीं है। आवाज़ टेस्ट फिर से दें।',
    notSaved: 'आपकी प्रोफ़ाइल सेव हो गई, पर आपकी आवाज़ की रिकॉर्डिंग सेव नहीं हो सकी।',
    notSavedOlder: 'आपकी प्रोफ़ाइल सेव हो गई, पर आपकी आवाज़ की रिकॉर्डिंग सेव नहीं हो सकी। आपकी पिछली रिकॉर्डिंग अभी भी है।',
    retry: 'फिर कोशिश करें',
    recordAgain: 'फिर से रिकॉर्ड करें',
    rangeLabel: 'कीबोर्ड पर आपकी रेंज: आराम से {comfortLow} से {comfortHigh} तक, पहुँच {low} से {high} तक',
    takeTest: '1 मिनट का आवाज़ टेस्ट दें।',
  },
});
