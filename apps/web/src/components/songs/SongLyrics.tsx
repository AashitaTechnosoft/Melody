"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { isUserLine, partLabel, wordTimings, type SingChoice, type Song } from "@songmate/shared";
import { groupSections, isCatalog, SECTION_LABEL } from "@/lib/songs";
import { c, partColor, tint } from "@/lib/theme";
import { isTimed } from "@/components/sing/key";
import { TypedLine } from "@/components/sing/TypedLine";
import { cx } from "@/components/ui";

/** A line stays lit this long after its end. */
const LINGER_MS = 300;
/** The page doesn't follow the song this soon after the user scrolled it. */
const SCROLLED_MS = 4000;

/** Where the player is, in ms, updated every frame while it plays; null until it has been started. */
function usePosition(audio: HTMLAudioElement | null): number | null {
  const [pos, setPos] = useState<number | null>(null);
  useEffect(() => {
    if (!audio) return;
    let raf = 0;
    const read = () => setPos(audio.currentTime * 1000);
    const tick = () => {
      read();
      raf = requestAnimationFrame(tick);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      tick();
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      read();
    };
    const end = () => {
      cancelAnimationFrame(raf);
      setPos(null);
    };
    audio.addEventListener("play", play);
    audio.addEventListener("pause", stop);
    audio.addEventListener("seeked", read);
    audio.addEventListener("ended", end);
    if (!audio.paused) play();
    return () => {
      cancelAnimationFrame(raf);
      audio.removeEventListener("play", play);
      audio.removeEventListener("pause", stop);
      audio.removeEventListener("seeked", read);
      audio.removeEventListener("ended", end);
    };
  }, [audio]);
  return pos;
}

/** The lyrics of a song. While `audio` plays, the line being sung fills letter by letter. `onPhoto`: they sit on a photo, without cards. */
export function SongLyrics({ song, choice, audio, onPhoto = false }: { song: Song; choice: SingChoice; audio: HTMLAudioElement | null; onPhoto?: boolean }) {
  const pos = usePosition(audio);
  const words = useMemo(() => song.lines.map((l) => (isTimed(l) ? wordTimings(l) : [])), [song.lines]);
  const box = useRef<HTMLDivElement>(null);
  const scrolledAt = useRef(0);
  const catalog = isCatalog(song);

  let active = -1;
  if (pos !== null)
    song.lines.forEach((l, i) => {
      if (isTimed(l) && pos >= l.startMs && pos < l.endMs + LINGER_MS) active = i;
    });

  useEffect(() => {
    const note = () => {
      scrolledAt.current = Date.now();
    };
    window.addEventListener("wheel", note, { passive: true });
    window.addEventListener("touchmove", note, { passive: true });
    return () => {
      window.removeEventListener("wheel", note);
      window.removeEventListener("touchmove", note);
    };
  }, []);

  // Keep the line being sung in view, unless the user is looking somewhere else.
  useEffect(() => {
    if (active < 0 || !audio || audio.paused || Date.now() - scrolledAt.current < SCROLLED_MS) return;
    const el = box.current?.querySelector(`[data-line="${active}"]`);
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 80 || r.bottom > window.innerHeight - 120)) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active, audio]);

  return (
    <div ref={box} className="space-y-4">
      {groupSections(song.lines).map((g) => (
        <section key={g.items[0].line.id} className={cx("rounded-[24px] px-4 py-5 sm:px-6", onPhoto ? "py-3" : "bg-card")}>
          <h3 className="mb-3 text-sm font-semibold text-accent">{SECTION_LABEL[g.section]}</h3>
          <ul>
            {g.items.map(({ line, index }, i) => {
              // The found song's version is chosen on its own page, so nothing is dimmed here.
              const mine = catalog || isUserLine(line.part, choice);
              const now = index === active && pos !== null && words[index].length > 0;
              const sung = !now && pos !== null && isTimed(line) && pos >= line.endMs;
              const color = song.isDuet ? partColor[line.part] : c.accent;
              const newSinger = song.isDuet && line.part !== g.items[i - 1]?.line.part;
              return (
                <li
                  key={line.id}
                  data-line={index}
                  aria-current={now || undefined}
                  data-sung={sung || undefined}
                  className={cx("rounded-r-xl py-1.5 pr-5 transition-colors duration-300 sm:pr-10", song.isDuet ? "border-l-4 pl-4" : "-mx-3 rounded-l-xl pl-3", newSinger && i > 0 && "mt-4")}
                  style={{ ...(song.isDuet && { borderColor: color }), ...(now && { background: tint(color, 14) }) }}
                >
                  {newSinger && (
                    <span className="mb-0.5 flex items-center gap-1.5 text-[13px] font-semibold" style={{ color }}>
                      {partLabel[line.part]}
                      {!mine && <Bot className="size-4" aria-label="Your partner sings this part" />}
                    </span>
                  )}
                  {/* Sung lines turn grey, the line to sing now grows (by scale, so it never wraps differently), the rest wait. */}
                  <span
                    className={cx(
                      "block min-w-0 origin-left text-xl leading-[1.6] break-words transition-[color,scale] duration-300 sm:text-[1.375rem]",
                      (mine || now) && "font-semibold",
                      now && "scale-[1.07]",
                      sung ? "text-faint" : !mine && !now && "text-fg/75",
                    )}
                  >
                    {now ? <TypedLine words={words[index]} pos={pos} color={color} /> : line.text}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
