import type { Metadata } from "next";
import Link from "next/link";
import { ContactLine, LegalPage, OWNER, type LegalSection } from "@/components/site/LegalPage";

export const metadata: Metadata = {
  title: "Terms & Conditions",
  description: "The rules for using Melody: your account, your words and voice, the songs you make, and what is not allowed.",
};

const SECTIONS: LegalSection[] = [
  {
    heading: "What Melody is",
    body: (
      <p>
        Melody by {OWNER} is a website and app that turns your words into songs and shayari with AI, lets you sing along with songs, tests your voice and helps you practise, and has tools for working with music.
      </p>
    ),
  },
  {
    heading: "Your account",
    body: (
      <>
        <p>Some parts of Melody need you to sign in. Keep your sign-in to yourself: what is done from your account is your responsibility.</p>
        <p>If you are under 18, use Melody only with the permission of a parent or guardian.</p>
      </>
    ),
  },
  {
    heading: "Your words, photos and voice",
    body: (
      <>
        <p>
          What you type, upload or record stays yours. You allow us to store it and to send it to the services that do the work, only to make what you ask for and to show it back to you. The <Link href="/privacy">Privacy Policy</Link> says who they
          are.
        </p>
        <p>Give us only what you have the right to use. Record your own voice only, and add someone else’s photo or words only with their permission.</p>
      </>
    ),
  },
  {
    heading: "What you make",
    body: (
      <>
        <p>You may keep, download and share the songs, shayari, pictures and videos Melody makes for you, for yourself, your family and your friends. To sell them or use them for a business, you need our permission in writing.</p>
        <p>AI can give different people similar words or music. We do not promise that what it makes is unique, or that it is free of anyone else’s rights.</p>
      </>
    ),
  },
  {
    heading: "Songs that belong to other people",
    body: (
      <p>
        “Sing a song” finds songs made by other people, so that you can practise singing them. Those songs still belong to their owners. Do not copy, share, sell or publish them, or recordings made with them. See <Link href="/copyright">Copyright &amp; Content</Link>.
      </p>
    ),
  },
  {
    heading: "What is not allowed",
    body: (
      <>
        <p>Do not use Melody to:</p>
        <ul>
          <li>break the law, or harm, threaten or harass anyone;</li>
          <li>make hateful or sexual content, and never anything sexual involving a child;</li>
          <li>pretend to be a real person, or copy a real person’s voice or likeness without their permission;</li>
          <li>put in other people’s private information;</li>
          <li>break, overload, copy or resell the service, or get around its limits.</li>
        </ul>
      </>
    ),
  },
  {
    heading: "AI can be wrong",
    body: <p>Lyrics, translations and pronunciation can have mistakes, and a sung line can come out differently from what was written. The voice test and the voice coach are for practice; they are not professional or medical advice.</p>,
  },
  {
    heading: "Price and limits",
    body: (
      <p>
        Melody is free today. There are limits, such as how much you can do in a day or how large an upload can be. If we add paid plans, you will see the price before you pay. See the <Link href="/refunds">Refund Policy</Link>.
      </p>
    ),
  },
  {
    heading: "Stopping",
    body: <p>You can stop using Melody at any time. We may suspend or close an account that breaks these terms, and we may change or stop features.</p>,
  },
  {
    heading: "No guarantees",
    body: (
      <p>
        Melody is offered as it is. It may be slow, unavailable or lose something, so keep your own copy of what matters to you. As far as the law allows, we are not responsible for indirect losses from using it. Nothing here takes away a right the
        law gives you.
      </p>
    ),
  },
  {
    heading: "Changes and law",
    body: <p>We may change these terms; the date above then changes. If you keep using Melody after a change, you accept it. These terms are governed by the laws of India.</p>,
  },
  {
    heading: "Contact",
    body: <ContactLine ask="with any question about these terms" />,
  },
];

export default function Page() {
  return <LegalPage path="/terms" title="Terms & Conditions" intro={<p>These terms apply when you use Melody. By using it, you agree to them.</p>} sections={SECTIONS} />;
}
