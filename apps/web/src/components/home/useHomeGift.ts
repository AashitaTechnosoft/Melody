"use client";

/**
 * "For someone" on home: their name, the voice, what is written about them, their photos and More options.
 * Start makes it from here: the shayari is written, and the dedication's screen opens making the song and video.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PHOTO_LIMITS, type Dedication, type DedicationOccasion, type DedicationPerson, type Language, type ReciteVoice } from "@songmate/shared";
import { useGiftPhotos } from "@/components/dedication/useGiftPhotos";
import { usePersonReading } from "@/components/dedication/usePersonReading";
import { createDedication } from "@/lib/dedicationHandoff";

/** What More options holds. Null: not typed or picked there, so it is read from the words. */
export interface GiftChoices {
  relation: string | null;
  /** An occasion of their own ("Diwali"); it takes the place of the chips. */
  ownOccasion: string;
  from: string | null;
  language: Language | null;
  /** The voice that speaks the shayari: picked under their name, nothing is assumed. */
  voice: ReciteVoice | null;
  credit: Dedication["credit"];
}

const NONE: GiftChoices = { relation: null, ownOccasion: "", from: null, language: null, voice: null, credit: { show: true, creator: "" } };

export function useHomeGift() {
  const router = useRouter();
  const [details, setDetails] = useState("");
  const [pickedName, setName] = useState<string | null>(null);
  // Null: no chip lit. One is lit only by pressing it, and pressing it again lets it go.
  const [chip, setChip] = useState<DedicationOccasion | null>(null);
  const [choices, setChoices] = useState(NONE);
  const { reading, busy } = usePersonReading(details);
  const photos = useGiftPhotos();
  /** Start was pressed: what is still missing is said. */
  const [tried, setTried] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  const name = pickedName ?? reading.name;
  const relation = choices.relation ?? reading.relation;
  const from = choices.from ?? reading.from;
  const language: Language = choices.language ?? reading.language ?? "hindi";
  const own = choices.ownOccasion.trim();
  const occasion: DedicationOccasion | null = own ? "justBecause" : (chip ?? reading.occasion);
  const missing = { name: !name.trim(), voice: !choices.voice, occasion: !occasion, photos: photos.photos.length < PHOTO_LIMITS.videoMin };
  const filled = [pickedName === null && reading.name, choices.relation === null && reading.relation, !chip && !own && reading.occasion, choices.from === null && reading.from].some(Boolean);

  const change = (p: Partial<GiftChoices>) => setChoices((c) => ({ ...c, ...p }));
  /** A chip pressed takes the place of an occasion typed under More options. */
  const pickOccasion = (o: DedicationOccasion) => {
    setChip((now) => (now === o && !own ? null : o));
    change({ ownOccasion: "" });
  };

  const make = async () => {
    if (writing || photos.uploading.length) return;
    setTried(true);
    const voice = choices.voice;
    if (!occasion || !voice || missing.name || missing.photos) return;
    const person: DedicationPerson = {
      name: name.trim(),
      relation: relation.trim(),
      occasion,
      ...(own ? { occasionName: own } : {}),
      details: details.trim(),
      from: from.trim(),
      language,
    };
    const mine = new AbortController();
    ctrl.current = mine;
    setWriting(true);
    setError(null);
    try {
      const credit = { show: choices.credit.show, creator: choices.credit.creator.trim() };
      const id = await createDedication({ person, photoIds: photos.photos.map((p) => p.id), credit, voice }, mine.signal);
      if (!id) return;
      // The next one starts empty; the dedication holds the photos now.
      setDetails("");
      setName(null);
      setChip(null);
      setChoices(NONE);
      setTried(false);
      photos.clear();
      router.push(`/app/for/${id}`);
    } catch (err) {
      if (!mine.signal.aborted) setError(err);
    } finally {
      setWriting(false);
    }
  };

  return { details, setDetails, name, setName, chip, pickOccasion, occasion, own, relation, from, language, choices, change, photos, busy, filled, missing, tried, writing, error, make };
}

export type HomeGift = ReturnType<typeof useHomeGift>;
