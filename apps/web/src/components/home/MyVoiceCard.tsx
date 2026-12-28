"use client";

import { useId, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { MicVocal } from "lucide-react";
import { SITE_WITHOUT_OWN_VOICE } from "@/components/catalog/available";
import { rangSection } from "@/components/home/RangTitle";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import "./myVoiceCard.css";

/** Heights of the voice's bars, in px. */
const BARS = [12, 20, 14, 26, 18, 34, 22, 14, 30, 46, 28, 16, 36, 48, 30, 56, 40, 64, 46, 58, 34, 50, 26, 38, 20, 30, 14, 22];

/** The notes the voice turns into: how far along the staff (%) and how far down it (px), so each sits on a line or in a space. */
const NOTES = [
  { x: 4, y: 27 },
  { x: 24, y: 16 },
  { x: 44, y: 21.5 },
  { x: 64, y: 5 },
  { x: 82, y: 10.5 },
];

/** The second line's letters, as on the home headline (rang.css). */
const lineFont = (line: string) => (/\p{Script=Devanagari}/u.test(line) ? "rang-line-deva" : /\p{Script=Latin}/u.test(line) ? "rang-line-latin" : "");

function Note({ flag }: { flag: boolean }) {
  return (
    <svg width="18" height="30" viewBox="0 0 18 30" aria-hidden>
      <ellipse cx="6" cy="24.5" rx="5.6" ry="4.2" transform="rotate(-22 6 24.5)" fill="currentColor" />
      <path d={flag ? "M11 23V3c0 5 6 5.5 5.5 12" : "M11 23V3"} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * "Make a song in your own voice", on the signed-in home: the voice's waveform goes into a microphone and
 * comes out as notes on a staff. The whole card is the button. It opens the Sing tab: search for a song,
 * open it, and sing along with its lyrics.
 */
export function MyVoiceCard() {
  const t = useT("homeScreen");
  const router = useRouter();
  const titleId = useId();

  // A build with sample music only can't sing in anyone's voice.
  if (SITE_WITHOUT_OWN_VOICE) return null;

  const second = t("voiceTitle2");
  const steps = [t("voiceStep1"), t("voiceStep2"), t("voiceStep3")];

  return (
    <section aria-labelledby={titleId} className={cx(rangSection, "myv")}>
      <p className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent/12 px-3.5 py-1.5 text-[13px] font-semibold text-accent">
        <MicVocal className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0">{t("voiceEyebrow")}</span>
      </p>
      <h2 id={titleId} className="mt-3 text-center text-[clamp(1.75rem,6vw,2.75rem)] leading-[1.15] font-semibold tracking-[-0.03em] text-balance">
        {t("voiceTitle1")}
        <br />
        <span className={cx("rang-line", lineFont(second))}>{second}</span>
      </h2>
      <p className="mt-3 max-w-[34rem] text-center text-[15px] text-balance text-muted">{t("voiceSub")}</p>

      {/* The picture: your voice, the microphone, your song. Left to right in every language, like music. */}
      <div className="myv-stage" dir="ltr">
        <div className="myv-wave" aria-hidden>
          {BARS.map((h, i) => (
            <i key={i} style={{ "--h": `${h}px`, "--d": `${-((i % 7) * 0.17)}s` } as CSSProperties} />
          ))}
        </div>
        <span className="myv-mic" aria-hidden>
          <MicVocal className="size-8 sm:size-9" strokeWidth={1.8} />
        </span>
        <div className="myv-staff" aria-hidden>
          {NOTES.map(({ x, y }, i) => (
            <span key={i} style={{ "--x": `${x}%`, "--y": `${y}px`, "--d": `${-i * 0.45}s` } as CSSProperties}>
              <Note flag={i % 2 === 0} />
            </span>
          ))}
        </div>
        <span className="myv-side myv-side-you" dir="auto">
          {t("voiceYou")}
        </span>
        <span className="myv-side myv-side-song" dir="auto">
          {t("voiceSong")}
        </span>
      </div>

      <ol className="myv-steps">
        {steps.map((step, i) => (
          <li key={i}>
            <b aria-hidden>{i + 1}</b>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      {/* The button's ::after covers the card (myVoiceCard.css), so a click anywhere in it starts. */}
      <button
        type="button"
        onClick={() => router.push("/app/search")}
        className="myv-cta rang-start mt-6 inline-flex min-h-12 max-w-full items-center gap-2.5 rounded-full px-5 py-3 text-center text-[15px] font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-7"
      >
        <MicVocal className="size-[18px] shrink-0" strokeWidth={2.4} aria-hidden />
        <span className="min-w-0 text-balance">{t("voiceMake")}</span>
      </button>
    </section>
  );
}
