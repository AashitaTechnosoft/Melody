import { Instrument_Serif } from "next/font/google";
import { storyFontVars } from "@/components/story/fonts";
import { cx } from "@/components/ui";
import "./rang.css";

const titleSerif = Instrument_Serif({ weight: "400", style: "italic", subsets: ["latin"], variable: "--font-home-serif", display: "swap" });

/** For the section that wears the home colours (rang.css): its colours, the headline's fonts and a place for the glow. */
export const rangSection = `rang ${titleSerif.variable} ${storyFontVars} relative isolate flex flex-col items-center`;

/** The second line's letters: an italic serif for Latin, a serif for Devanagari, the headline's own for other scripts. */
export const lineFont =(line: string) => (/\p{Script=Devanagari}/u.test(line) ? "rang-line-deva" : /\p{Script=Latin}/u.test(line) ? "rang-line-latin" : "");

/** The big two-line headline with its second line in the gradient and a soft light behind it. Goes first in a `rangSection`. */
export function RangTitle({ id, first, second, className }: { id: string; first: string; second: string; className?: string }) {
  return (
    <>
      <div aria-hidden className="rang-glow" />
      <h1 id={id} className={cx("text-center text-[clamp(2.25rem,8vw,3.5rem)] leading-[1.1] font-semibold tracking-[-0.035em] text-balance", className)}>
        {first}
        <br />
        <span className={cx("rang-line", lineFont(second))}>{second}</span>
      </h1>
    </>
  );
}
