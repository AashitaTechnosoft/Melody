import type { Metadata } from "next";
import { ContactLine, LegalPage, OWNER, type LegalSection } from "@/components/site/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What Melody keeps about you, which services it sends it to, how long it is kept and what you can delete.",
};

/*
 * Every line here describes the code: accounts and sign-in (apps/api/src/app.ts, social.ts), stored files
 * and the guest clean-up (accounts.ts), the outside services (ai/, music/, photos/, catalog/, sms.ts,
 * email-code.ts) and what the browser saves (apps/web). Change it when they change.
 */
const SECTIONS: LegalSection[] = [
  {
    heading: "What we keep",
    body: (
      <ul>
        <li>
          <strong>Your account:</strong> your name, and the email address or phone number you sign in with. If you sign in with Google, Apple, Facebook, Discord or Microsoft, we get your name, email address and that service’s ID for you, never your
          password there. A password or MPIN is stored only in scrambled (hashed) form. With a passkey, your fingerprint or face never leaves your device.
        </li>
        <li>
          <strong>What you make and add:</strong> the words you type, lyrics, shayari, songs, pictures and videos, photos, recordings of your singing, files you give the music tools, and your voice test results.
        </li>
        <li>
          <strong>Your voice:</strong> if you take the voice test and record the consent sentence, we keep that recording so that songs can be sung in your voice.
        </li>
        <li>
          <strong>Technical records:</strong> like most websites, our server notes details such as your IP address and when a request was made, to keep it running and to stop misuse.
        </li>
        <li>
          <strong>Notifications:</strong> if you turn them on, the address your browser gives us to send them to.
        </li>
      </ul>
    ),
  },
  {
    heading: "What your browser saves",
    body: (
      <p>
        Melody saves your sign-in, language, light or dark choice and unfinished work in your browser. We use no advertising or tracking cookies and no analytics. When you sign in with another company’s account, that company’s own privacy policy
        applies to what it does.
      </p>
    ),
  },
  {
    heading: "Who else gets it",
    body: (
      <>
        <p>We send other services only what the job needs:</p>
        <ul>
          <li>
            <strong>AI services</strong> (OpenAI, Anthropic, Google’s Gemini, Lyria and Veo, or ElevenLabs): your words, photos or audio, to write lyrics and shayari, make music, pictures and videos, read shayari aloud and turn speech into text.
          </li>
          <li>
            <strong>Email and SMS senders</strong> (such as Resend, MSG91 or Twilio): your email address or phone number, to send your sign-in code.
          </li>
          <li>
            <strong>Song search</strong> (YouTube, JioSaavn and LRCLIB): the song you search for, to find it and its lyrics. Song previews on the front page play from Apple.
          </li>
        </ul>
        <p>Your voice recording is used on our own machines. We do not sell your information and we show no ads. We may have to share information when the law requires it.</p>
      </>
    ),
  },
  {
    heading: "How long we keep it",
    body: (
      <p>
        What you make stays until you delete it or your account is removed. Deleting a song also deletes its audio files. If you use Melody without signing in, that guest account and everything in it is deleted after 90 days without use.
      </p>
    ),
  },
  {
    heading: "What you can do",
    body: (
      <>
        <p>
          In the app you can delete your songs and shayari, your voice test and its recording, and your passkeys, and you can turn notifications off. There is no button yet that deletes a whole account at once.
        </p>
        <ContactLine ask="to have your account deleted, or to see or correct what we hold about you" />
      </>
    ),
  },
  {
    heading: "Children",
    body: <p>Melody is not meant for children to use on their own. Anyone under 18 needs a parent’s or guardian’s permission.</p>,
  },
  {
    heading: "Keeping it safe",
    body: <p>We take reasonable care of your information, but no system is perfectly safe. Do not put anything very private, such as bank details or ID numbers, into your words or photos.</p>,
  },
  {
    heading: "Changes",
    body: <p>If what we keep or share changes, this page changes too, with a new date at the top.</p>,
  },
];

export default function Page() {
  return <LegalPage path="/privacy" title="Privacy Policy" intro={<p>This says what {OWNER} keeps about you when you use Melody, and what you can do about it.</p>} sections={SECTIONS} />;
}
