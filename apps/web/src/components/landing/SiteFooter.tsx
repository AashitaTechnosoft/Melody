"use client";

import { useCallback, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import Link from "next/link";
import { Instrument_Serif, Noto_Serif_Devanagari } from "next/font/google";
import { STORY_LANGS, type StoryLang } from "@songmate/shared";
import { signInFirst } from "@/components/auth/signInStore";
import { LogoMark } from "@/components/brand";
import { cx } from "@/components/ui";
import { COMPANY_LEGAL_NAME, CONTACT_EMAIL } from "@/lib/company";
import { useAccountToken } from "@/lib/data";
import { useLang, useT } from "@/lib/i18n";
import { EqWordmark, type Hit } from "./footer/EqWordmark";
import { FooterPlayer } from "./footer/FooterPlayer";
import "./footer/footer.css";

/* The tagline's serif. Below the fold on every page, so neither is preloaded. */
const serif = Instrument_Serif({ weight: "400", style: ["normal", "italic"], subsets: ["latin"], variable: "--font-instrument", display: "swap", preload: false });
const serifDeva = Noto_Serif_Devanagari({ weight: "500", subsets: ["devanagari"], variable: "--font-footer-deva", display: "swap", preload: false });

const noSubscribe = () => () => {};

/** The year is read in the browser (the page is prerendered, so a server-side year would freeze at build time). */
function useYear() {
  return useSyncExternalStore(noSubscribe, () => new Date().getFullYear(), () => null);
}

const owner = COMPANY_LEGAL_NAME ?? "Aashita";

type FooterLink = { href: string; label: string; /** Signed out, open the sign-in popup first, which then goes here. */ next?: string };

function useLegalLinks(): FooterLink[] {
  const t = useT("footer");
  return [
    { href: "/terms", label: t("terms") },
    { href: "/privacy", label: t("privacy") },
    { href: "/refunds", label: t("refunds") },
    { href: "/copyright", label: t("copyright") },
  ];
}

const onLink = (l: FooterLink) => (l.next ? (e: MouseEvent) => signInFirst(e, l.next!) : undefined);

/** The languages shown before "+8" is pressed. */
const FEATURED: StoryLang[] = ["hi", "en", "ta", "bn"];
const chip = "h-8 rounded-full border px-3 text-[13px] whitespace-nowrap transition-colors";

function Languages() {
  const t = useT("footer");
  const { lang, loading, setLang } = useLang();
  const [all, setAll] = useState(false);
  const short = STORY_LANGS.filter((l) => FEATURED.includes(l.code) || l.code === lang);
  const more = STORY_LANGS.length - short.length;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={t("languages")}>
      {(all ? STORY_LANGS : short).map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          dir={l.dir}
          aria-pressed={l.code === lang}
          aria-busy={loading && l.code === lang}
          onClick={() => setLang(l.code)}
          className={cx(chip, l.code === lang ? "border-transparent bg-[#f5f5f7] text-[#09090b]" : "border-white/15 text-[#c7c7cc] hover:border-white/40 hover:text-white", loading && l.code === lang && "animate-pulse")}
        >
          {l.native}
        </button>
      ))}
      {more > 0 && (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} aria-label={all ? t("fewerLangs") : t("moreLangs", { count: more })} className={cx(chip, "border-white/15 text-[#c7c7cc] hover:border-white/40 hover:text-white")}>
          {all ? "−" : `+${more}`}
        </button>
      )}
    </div>
  );
}

/**
 * The footer of every page, the last part of the song: the tagline and languages, every page, the legal
 * pages, a player and a big "melody" whose letters are an equalizer. Dark in both themes. It lays itself
 * out by its own width (`@` classes), as the app's pages give part of the screen to the sidebar.
 */
export function SiteFooter({ className }: { /** E.g. room for a bar pinned to the bottom of the screen. */ className?: string }) {
  const t = useT("footer");
  const tn = useT("nav");
  const tf = useT("front");
  const ts = useT("signin");
  const year = useYear();
  const signedIn = !!useAccountToken();
  const legal = useLegalLinks();
  /** What the player is sounding, asked by the equalizer on every frame. */
  const sounding = useRef<() => Hit[]>(() => []);
  const onSounding = useCallback((ask: () => Hit[]) => {
    sounding.current = ask;
  }, []);

  const columns: { title: string; links: FooterLink[] }[] = [
    {
      title: tn("create"),
      links: [
        { href: "/app/create", label: t("createSong"), next: "/app/create" },
        { href: "/app/create/shayari", label: t("shayari"), next: "/app/create/shayari" },
        { href: "/app/create/for-someone", label: t("songForSomeone"), next: "/app/create/for-someone" },
        // The front page's row of the person's own songs (components/home/SongShelf.tsx).
        { href: "/#front-songs", label: t("mySongs"), next: "/#front-songs" },
      ],
    },
    {
      title: tn("sing"),
      links: [
        { href: "/app/search", label: t("singSong"), next: "/app/search" },
        { href: "/app/voice-test", label: tn("voiceTest"), next: "/app/voice-test" },
        { href: "/app/coach", label: t("voiceCoach"), next: "/app/coach" },
        { href: "/app/tools", label: t("musicTools"), next: "/app/tools" },
      ],
    },
    {
      title: "Melody",
      links: [
        { href: "/", label: tn("home") },
        { href: "/story", label: t("ourStory") },
        signedIn ? { href: "/app", label: ts("goToApp") } : { href: "/signin", label: tn("signin"), next: "/app" },
        ...(CONTACT_EMAIL ? [{ href: `mailto:${CONTACT_EMAIL}`, label: t("contact") }] : []),
      ],
    },
    { title: t("legal"), links: legal },
  ];

  return (
    <footer data-theme="dark" className={cx(serif.variable, serifDeva.variable, "@container relative isolate mt-auto overflow-hidden border-t border-white/10 bg-[#09090b] text-[#f5f5f7]", className)}>
      {/* The stage light under the word */}
      <div aria-hidden className="absolute bottom-[-420px] left-1/2 -z-10 h-[760px] w-[1300px] -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(255,77,94,.28),transparent)]" />

      <div className="mx-auto max-w-[1440px] px-5 pt-12 @2xl:px-8 @5xl:px-12 @5xl:pt-[62px] @min-[76rem]:px-[76px]">
        <div className="grid gap-10 @min-[70rem]:grid-cols-[minmax(0,320px)_minmax(0,1fr)] @min-[76rem]:grid-cols-[minmax(0,340px)_minmax(0,1fr)] @min-[76rem]:gap-16 @min-[87rem]:grid-cols-[380px_minmax(0,1fr)] @min-[87rem]:gap-[104px]">
          <div>
            <Link href="/" className="inline-flex items-center gap-3">
              <LogoMark className="size-10" />
              <span className="font-display text-[22px] font-extrabold tracking-tight">Melody</span>
              <span className="text-xs text-[#8e8e93]">by Aashita</span>
            </Link>
            <p className="sf-say mt-5 mb-5 max-w-[380px] text-[34px] leading-[1.15] text-balance" style={{ fontFamily: "var(--font-instrument), var(--font-footer-deva), 'Noto Serif', Georgia, serif" }}>
              {tf("title1")} <em>{tf("title2")}</em>
            </p>
            <Languages />
          </div>

          <nav aria-label={t("label")} className="grid grid-cols-2 content-start gap-x-4 gap-y-8 @2xl:grid-cols-4 @2xl:gap-x-6 @min-[70rem]:gap-x-4 @min-[70rem]:pt-1 @min-[76rem]:gap-x-6">
            {columns.map((c) => (
              <div key={c.title}>
                <h2 className="sf-head mb-3.5 text-[11px] font-extrabold text-[#8e8e93] uppercase">{c.title}</h2>
                <ul>
                  {c.links.map((l) => (
                    <li key={l.href}>
                      {l.href.startsWith("mailto:") ? (
                        <a href={l.href} className="sf-link inline-block min-h-[33px] py-1.5 text-[14.5px] text-[#d1d1d6]">
                          {l.label}
                        </a>
                      ) : (
                        <Link href={l.href} onClick={onLink(l)} className="sf-link inline-block min-h-[33px] py-1.5 text-[14.5px] text-[#d1d1d6]">
                          {l.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-10 @5xl:mt-12">
          <FooterPlayer onSounding={onSounding} />
        </div>
      </div>

      <div className="mx-auto max-w-[1440px] px-3 @2xl:px-8 @min-[76rem]:px-[60px]">
        <EqWordmark sounding={sounding} className="mt-3 block h-auto w-full overflow-visible" />
      </div>

      <div className="mx-auto flex max-w-[1440px] flex-wrap justify-between gap-x-6 gap-y-1 px-5 pt-2 pb-6 text-[12.5px] text-[#8e8e93] @2xl:px-8 @5xl:px-12 @min-[76rem]:px-[76px]">
        <span>
          © {year} {owner}. {t("rights")}
        </span>
        <span>{t("madeWith")}</span>
      </div>
    </footer>
  );
}
