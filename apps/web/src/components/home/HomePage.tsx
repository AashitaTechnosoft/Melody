"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import "@/components/story/story.css";
import { Instrument_Serif } from "next/font/google";
import { openSignIn } from "@/components/auth/signInStore";
import { CreateHero } from "@/components/home/CreateHero";
import { SongShelf } from "@/components/home/SongShelf";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { storyFontVars, storySans } from "@/components/story/fonts";
import { StoryDescribe } from "@/components/story/StoryDescribe";
import { StoryEnd } from "@/components/story/StoryEnd";
import { StoryForWhom } from "@/components/story/StoryForWhom";
import { StoryMake } from "@/components/story/StoryMake";
import { StoryVideo } from "@/components/story/StoryVideo";
import { accountToken } from "@/lib/api";
import { useLang, useT } from "@/lib/i18n";
import type { TrendingSong } from "@/lib/trending";

/** The narrow serif of the songs' heading. */
const shelfSerif = Instrument_Serif({ weight: "400", subsets: ["latin"], variable: "--font-shelf", display: "swap" });

/** The front page: say what song you want and start, with songs to listen to underneath, then how it works. */
export function HomePage({ trending }: { trending: TrendingSong[] }) {
  const t = useT("front");
  const { shown } = useLang();
  const router = useRouter();
  const [idea, setIdea] = useState("");

  /** On to the Create page, with what was written; signed out, the popup comes first. */
  const start = async (text: string) => {
    const words = text.trim();
    if (words) {
      // Kept as the open idea, so the Create page opens with it, even after signing in (ideas move to the account).
      const store = await import("@/components/create/useCreateForm");
      if (store.currentForm().thoughts.trim() !== words) {
        store.newIdea();
        store.setForm((f) => ({ ...f, ...store.withThoughts(f, words) }));
      }
    }
    if (accountToken()) router.push("/app/create");
    else openSignIn("/app/create", "create");
  };

  return (
    <div lang={shown} className={`${storyFontVars} ${shelfSerif.variable} flex min-h-dvh flex-col overflow-x-clip`} style={{ fontFamily: storySans }}>
      <SiteHeader signUp />
      <main className="flex-1">
        <div className="mx-auto w-full max-w-[63rem] px-4 sm:px-6">
          <CreateHero idea={idea} onIdea={setIdea} onStart={() => void start(idea)} />
          <SongShelf trending={trending} onMakeLike={(title) => void start(t("likeIdea", { title }))} />
        </div>
        {/* How it works: who a song is for, then the three steps, as on the story page. */}
        <div className="mt-16">
          <StoryForWhom />
        </div>
        <StoryDescribe />
        <StoryMake />
        <StoryVideo />
        <StoryEnd />
      </main>
      <SiteFooter />
    </div>
  );
}
