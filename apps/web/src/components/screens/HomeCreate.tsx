"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Feather, Gift, Loader2, Music } from "lucide-react";
import { DEDICATION_INPUT_LIMITS, DEDICATION_OCCASIONS, SHAYARI_LIMITS, thoughtShayariLanguage } from "@songmate/shared";
import { SITE_WITHOUT_OWN_VOICE } from "@/components/catalog/available";
import { IdeaInput } from "@/components/create/IdeaInput";
import { useIdeaPhotos, type IdeaPhotoState } from "@/components/create/IdeaPhotos";
import { CreateError, Writing } from "@/components/create/making";
import { OwnVoiceTile } from "@/components/create/parts";
import { SongOptions } from "@/components/create/SongOptions";
import { dedicationError } from "@/components/dedication/DedicationForm";
import { MAX_GIFT_PHOTOS } from "@/components/dedication/useGiftPhotos";
import { ChipLine } from "@/components/home/ChipLine";
import { GiftOptions } from "@/components/home/GiftOptions";
import { GiftPhotoButton, GiftPhotoStrip } from "@/components/home/GiftPhotos";
import { IdeaChips } from "@/components/home/IdeaChips";
import { KindTiles, type HomeKind } from "@/components/home/KindTiles";
import { rangSection, RangTitle } from "@/components/home/RangTitle";
import { useHomeGift } from "@/components/home/useHomeGift";
import { useHomeSong } from "@/components/home/useHomeSong";
import { Button, Notice, cx } from "@/components/ui";
import { isOutOfCredits } from "@/lib/api";
import { creditsResetLabel, useAccount, useHasVoiceRecording } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { count, LIMITS } from "@/lib/lyrics";
import { handToShayari } from "@/lib/shayariHandoff";

/** Its own id: the Create page's box can be in the document too, kept hidden. */
const BOX_ID = "home-idea-box";
/** The Start button is outside the form (More options comes between them), so it names it. */
const FORM_ID = "home-start";
const NAME_ID = "home-gift-name";

/** A box nothing has been put in yet. */
const EMPTY_BOX: IdeaPhotoState & { text: string } = { text: "", photos: [], backgroundPhotoId: null };

/** The shayari screen's example thoughts, as chips. */
const SHAYARI_IDEAS = ["example1", "example2", "example3", "example4"] as const;

/** A note with a sparkle, on the Start button (as on the front page). */
function NoteSpark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 18V7l6-2" />
      <circle cx="6" cy="18" r="3" fill="currentColor" />
      <path d="M18.5 9.5l1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9-2.9-1.1 2.9-1.1z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * The top of the signed-in home: a big line, Music / Shayari / For someone, ideas, one box and "Start
 * creating". A song and a For someone video are made from here, with their More options under the box;
 * shayari goes on to its page with what was written. The box is for something new, so it opens empty;
 * unfinished work is where it was made.
 */
export function HomeCreate() {
  const t = useT("homeScreen");
  const tFront = useT("front");
  const tParts = useT("createParts");
  const tCreate = useT("createScreen");
  const tShayari = useT("shayariCreateScreen");
  const tGift = useT("dedication");
  const router = useRouter();
  const account = useAccount();
  const { billing, billingEnabled } = account;
  const hasRecording = useHasVoiceRecording();
  const accountLoading = !account.data && !account.error;

  const [kind, setKind] = useState<HomeKind>("music");
  const [shayari, setShayari] = useState(EMPTY_BOX);
  const [dictating, setDictating] = useState(false);
  /** Start was pressed with nothing to make a song from. */
  const [nudged, setNudged] = useState(false);

  const song = useHomeSong({ shown: kind === "music", dictating });
  const gift = useHomeGift();
  const isMusic = kind === "music";
  const isGift = kind === "forSomeone";
  const outOfCredits = account.outOfCredits || isOutOfCredits(song.error);
  const resetAt = creditsResetLabel(billing?.creditsResetAt);
  const errorBox = useRef<HTMLDivElement>(null);
  // What went wrong is under the button, which can be below the screen.
  useEffect(() => {
    if (song.error != null || gift.error != null) errorBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [song.error, gift.error]);

  const shayariLanguage = thoughtShayariLanguage(shayari.text);
  const shayariPhotos = useIdeaPhotos({
    state: shayari,
    update: (fn) => setShayari((s) => ({ ...s, ...fn(s) })),
    what: "shayari",
    text: shayari.text,
    setText: (fn) => setShayari((s) => ({ ...s, text: fn(s.text) })),
    max: SHAYARI_LIMITS.thoughtsMax,
    language: shayariLanguage,
  });

  const box = {
    music: {
      title: [tFront("title1"), tFront("title2")],
      value: song.form.thoughts,
      onChange: song.setWords,
      max: LIMITS.boxMax,
      label: tFront("ideaLabel"),
      placeholder: tFront("placeholder"),
      photos: song.photos,
    },
    shayari: {
      title: [t("shayariTitle1"), t("shayariTitle2")],
      value: shayari.text,
      onChange: (text: string) => setShayari((s) => ({ ...s, text })),
      max: SHAYARI_LIMITS.thoughtsMax,
      label: tShayari("ideaTitle"),
      placeholder: tShayari("ideaPlaceholder"),
      photos: shayariPhotos,
    },
    forSomeone: {
      title: [t("giftTitle1"), t("giftTitle2")],
      value: gift.details,
      onChange: gift.setDetails,
      max: DEDICATION_INPUT_LIMITS.details,
      label: tGift("details"),
      placeholder: tGift("detailsHint"),
      // Their photos go into the video.
      photos: {
        button: <GiftPhotoButton photos={gift.photos} />,
        strip: <GiftPhotoStrip photos={gift.photos} />,
        busy: gift.photos.uploading.length > 0 || gift.writing,
      },
    },
  }[kind];

  /** A chip's words go in the box with the cursor after them, to be finished. */
  const pick = (text: string) => {
    box.onChange(text);
    requestAnimationFrame(() => {
      const el = document.getElementById(BOX_ID) as HTMLTextAreaElement | null;
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(text.length, text.length);
    });
  };

  function start(e: FormEvent) {
    e.preventDefault();
    if (dictating || box.photos?.busy) return;
    if (kind === "shayari") {
      const words = shayari.text.trim();
      if (words || shayari.photos.length) {
        handToShayari(words, thoughtShayariLanguage(words), { picked: false, photos: shayari.photos, backgroundPhotoId: shayari.backgroundPhotoId });
        setShayari(EMPTY_BOX);
      }
      router.push("/app/create/shayari");
    } else if (kind === "forSomeone") {
      // With no chip pressed the occasion is the one read from the words. What is missing is said.
      if (gift.missing.name) document.getElementById(NAME_ID)?.focus();
      void gift.make();
    } else if (!song.filled) {
      setNudged(true);
      document.getElementById(BOX_ID)?.focus();
    } else {
      // Not for the next, empty box.
      setNudged(false);
      void song.make();
    }
  }

  if (song.making)
    return (
      <section aria-label={tCreate("writingTitle")} data-kind="music" className={rangSection}>
        <Writing idea={song.form.thoughts} />
        {song.making === "writing" && (
          <Button variant="ghost" onClick={song.cancel}>
            {tParts("cancel")}
          </Button>
        )}
      </section>
    );

  return (
    <section aria-labelledby="home-title" data-kind={kind} className={rangSection}>
      <RangTitle id="home-title" first={box.title[0]} second={box.title[1]} />

      <div className="mt-7 flex w-full justify-center">
        <KindTiles
          label={tParts("whatToCreate")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "music", label: tParts("kindMusic"), caption: tParts("kindMusicCaption"), icon: <Music className="size-5" aria-hidden /> },
            { value: "shayari", label: tParts("kindShayari"), caption: tParts("kindShayariCaption"), icon: <Feather className="size-5" aria-hidden /> },
            { value: "forSomeone", label: tParts("kindForSomeone"), caption: tParts("kindForSomeoneCaption"), icon: <Gift className="size-5" aria-hidden /> },
          ]}
        />
      </div>

      {kind === "music" ? (
        <IdeaChips onPick={pick} dots />
      ) : kind === "shayari" ? (
        <ChipLine key="shayari" label={tShayari("examples")} items={SHAYARI_IDEAS.map((key) => ({ key, label: tShayari(key), onClick: () => pick(tShayari(key)) }))} />
      ) : (
        <ChipLine
          key="forSomeone"
          label={tGift("occasion")}
          items={DEDICATION_OCCASIONS.map((o) => ({ key: o, label: tGift(`occasion_${o}`), active: !gift.own && o === gift.chip, onClick: () => gift.pickOccasion(o) }))}
        />
      )}
      {isGift && gift.tried && gift.missing.occasion && (
        <p role="status" className="mt-2 text-center text-[13px] font-medium text-accent">
          {tGift("needOccasion")}
        </p>
      )}

      <form id={FORM_ID} className="mt-3 flex w-full max-w-[46rem] flex-col items-center" onSubmit={start}>
        <div className="w-full space-y-2">
          {kind === "forSomeone" && (
            <input
              id={NAME_ID}
              dir="auto"
              value={gift.name}
              maxLength={DEDICATION_INPUT_LIMITS.name}
              onChange={(e) => gift.setName(e.target.value)}
              placeholder={tGift("name")}
              aria-label={tGift("name")}
              aria-invalid={(gift.tried && gift.missing.name) || undefined}
              className={cx(
                "block w-full rounded-full bg-card px-5 py-3.5 text-lg text-fg placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-6",
                gift.tried && gift.missing.name && "ring-2 ring-accent",
              )}
            />
          )}
          {isGift && gift.tried && gift.missing.name && (
            <p role="status" className="px-5 text-[13px] font-medium text-accent">
              {tGift("needName")}
            </p>
          )}
          {/* The voice of the shayari, asked beside the name: the person picks it. */}
          {isGift && (
            <div role="group" aria-label={tGift("voice")} className="flex items-center gap-1.5">
              <span className="px-3 text-[13px] text-muted">{tGift("voice")}</span>
              {(["male", "female"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={gift.choices.voice === v}
                  onClick={() => gift.change({ voice: v })}
                  className={cx("min-h-11 flex-1 rounded-full px-4 text-sm font-semibold transition-colors duration-150", gift.choices.voice === v ? "bg-fg text-bg" : "bg-card text-fg hover:bg-card-hover")}
                >
                  {tGift(v === "male" ? "voiceMale" : "voiceFemale")}
                </button>
              ))}
            </div>
          )}
          {isGift && gift.tried && gift.missing.voice && (
            <p role="status" className="px-5 text-[13px] font-medium text-accent">
              {tGift("needVoice")}
            </p>
          )}
          {/* A new box for each kind: speaking into one stops when another is chosen. */}
          <IdeaInput
            key={kind}
            id={BOX_ID}
            value={box.value}
            onChange={box.onChange}
            onDictating={setDictating}
            max={box.max}
            label={box.label}
            placeholder={box.placeholder}
            script={kind === "shayari" && shayariLanguage === "urdu" ? "urdu" : undefined}
            rows={3}
            tools={box.photos?.button}
          >
            {box.photos?.strip}
          </IdeaInput>
        </div>
        {isGift && (
          <div aria-live="polite" className="mt-2 space-y-1 text-center text-[13px] text-muted empty:hidden">
            {(gift.busy || gift.filled) && <p>{tGift(gift.busy ? "readingWords" : "filledFromWords")}</p>}
            {gift.missing.photos && <p className={cx(gift.tried && "font-medium text-accent")}>{tGift("photosNeed", { max: MAX_GIFT_PHOTOS })}</p>}
          </div>
        )}
      </form>

      {/* Outside the form, so Enter in one of its boxes makes nothing. */}
      {isGift && (
        <div className="mt-3 w-full max-w-[46rem]">
          <GiftOptions gift={gift} />
        </div>
      )}

      {/* There once something is in the box; outside the form, so Enter in the style box makes nothing. */}
      {isMusic && song.filled && (
        <div className="mt-3 w-full max-w-[46rem]">
          <SongOptions form={song.form} onChange={song.patch} idPrefix="home-">
            {!SITE_WITHOUT_OWN_VOICE && <OwnVoiceTile value={song.form.ownVoice} available={hasRecording} loading={accountLoading} onChange={(ownVoice) => song.patch({ ownVoice })} />}
          </SongOptions>
        </div>
      )}
      {isMusic && (
        <p role="status" className="mt-2 text-center text-[13px] text-muted empty:hidden">
          {song.hint === "thin"
            ? tCreate("thin")
            : song.hint === "tooLong"
              ? tCreate("tooLong", { count: count(LIMITS.thoughtsMax) })
              : song.asLyrics
                ? t("lyricsAsWritten")
                : nudged && !song.filled
                  ? t("makeEmpty")
                  : null}
        </p>
      )}
      {isMusic && outOfCredits && (
        <Notice tone="warn" className="mt-3 w-full max-w-[46rem]">
          {resetAt ? tCreate("outOfSongsAt", { when: resetAt }) : tCreate("outOfSongsTomorrow")}{" "}
          {billingEnabled && (
            <Link href="/app/settings" className="inline-block py-1 font-semibold text-accent hover:underline">
              {tCreate("seeCredits")}
            </Link>
          )}
        </Notice>
      )}

      <button
        type="submit"
        data-hover-music
        form={FORM_ID}
        disabled={dictating || box.photos?.busy || (isMusic && (outOfCredits || !!song.hint || (song.form.ownVoice && accountLoading)))}
        aria-busy={isGift && gift.writing}
        className="rang-start mt-3 inline-flex h-[46px] items-center gap-2 rounded-full px-11 text-[15px] font-bold text-white transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50"
      >
        {isGift && gift.writing ? <Loader2 className="size-[17px] animate-spin" aria-hidden /> : <NoteSpark />}
        {tFront("start")}
      </button>
      {isGift && gift.writing && (
        <p role="status" className="mt-2 text-center text-[13px] text-muted">
          {tGift("writing")}
        </p>
      )}
      {isGift && gift.error != null && (
        <div ref={errorBox} className="mt-3 w-full max-w-[46rem]">
          <Notice tone="error">{dedicationError(gift.error, tGift)}</Notice>
        </div>
      )}
      {isMusic && song.filled && billingEnabled && billing && !outOfCredits && (
        <p className="mt-2 text-center text-[13px] text-muted">
          {billing.unlimited ? tCreate("unlimitedPro") : tCreate(billing.songCredits === 1 ? "usesCreditOne" : "usesCreditMany", { cost: billing.songCost, credits: billing.songCredits })}
        </p>
      )}
      {isMusic && !outOfCredits && song.error != null && (
        <div ref={errorBox} className="mt-3 w-full max-w-[46rem]">
          <CreateError error={song.error} onRetry={song.make} />
        </div>
      )}
    </section>
  );
}
