"use client";

import "./story.css";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { useStoryLang } from "./StoryLang";
import { storyFontVars, storySans } from "./fonts";
import { StoryHeroD } from "./StoryHeroD";
import { StoryForWhom } from "./StoryForWhom";
import { StoryDescribe } from "./StoryDescribe";
import { StoryMake } from "./StoryMake";
import { StoryVideo } from "./StoryVideo";
import { StoryEnd } from "./StoryEnd";

/**
 * The landing page (design D): Pankaj sir's thinking as animation. His line plays like a lyric video, then
 * who a song can be for, the three steps (describe, make, video) and his closing words. The language picker
 * beside Sign in switches every word on the page, header included.
 */
export function StoryPage() {
  const { shown } = useStoryLang();

  return (
    <div lang={shown} className={`${storyFontVars} flex min-h-dvh flex-col overflow-x-clip`} style={{ fontFamily: storySans }}>
      <SiteHeader />

      <main className="flex-1">
        <StoryHeroD />
        <StoryForWhom />
        <StoryDescribe />
        <StoryMake />
        <StoryVideo />
        <StoryEnd />
      </main>

      <SiteFooter />
    </div>
  );
}
