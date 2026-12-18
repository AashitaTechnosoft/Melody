/** The versions a song can be sung in (port of apps/mobile/lib/ui/widgets/version_picker.dart). */
import type { Part, SingChoice, Song, VoiceProfile } from "@songmate/shared";
import { tr } from "@/lib/words";

/** Male ↔ female version of a solo song made in SongMate: a male original is sung by a woman 5 semitones up, and the reverse. */
export const GENDER_SHIFT = 5;

export interface SingVersion {
  id: "male" | "female" | "both";
  label: string;
  caption: string;
  choice: SingChoice;
  /** Semitones from the original key. */
  transpose: number;
  /** Whose voice it suits. */
  voice: Part;
  /** The song as recorded. */
  original: boolean;
}

/** Who sings a solo song: as checked at import, else most of its male/female lines, else whichever vocal track exists, else male. */
export function soloSinger(song: Song): "male" | "female" {
  const kind = song.catalog?.voices?.kind;
  if (kind === "male" || kind === "female") return kind;
  let male = 0;
  let female = 0;
  for (const l of song.lines) {
    if (l.part === "male") male++;
    if (l.part === "female") female++;
  }
  if (male !== female) return male > female ? "male" : "female";
  return song.audio?.femaleVocal && !song.audio.maleVocal ? "female" : "male";
}

/**
 * A duet: male, female or both parts, original key. A solo from search: only its singer's version, as recorded:
 * a song with only a male part offers no female part (the studio can still change the key). A solo made in
 * SongMate: the original first, then the other voice, shifted.
 */
export function singVersions(song: Song): SingVersion[] {
  if (song.isDuet)
    return [
      { id: "male", label: tr("makeLib", "versionMalePart"), caption: tr("makeLib", "versionMalePartCaption"), choice: "male", transpose: 0, voice: "male", original: true },
      { id: "female", label: tr("makeLib", "versionFemalePart"), caption: tr("makeLib", "versionFemalePartCaption"), choice: "female", transpose: 0, voice: "female", original: true },
      { id: "both", label: tr("makeLib", "versionBothParts"), caption: tr("makeLib", "versionBothPartsCaption"), choice: "both", transpose: 0, voice: "both", original: true },
    ];
  const singer = soloSinger(song);
  const male = singer === "male";
  const original: SingVersion = { id: singer, label: tr("makeLib", male ? "versionMale" : "versionFemale"), caption: tr("makeLib", male ? "versionOriginalHe" : "versionOriginalShe"), choice: "solo", transpose: 0, voice: singer, original: true };
  if (song.source === "catalog") return [original];
  return [
    original,
    {
      id: male ? "female" : "male",
      label: tr("makeLib", male ? "versionFemale" : "versionMale"),
      caption: tr("makeLib", male ? "versionHigher" : "versionLower", { count: GENDER_SHIFT }),
      choice: "solo",
      transpose: male ? GENDER_SHIFT : -GENDER_SHIFT,
      voice: male ? "female" : "male",
      original: false,
    },
  ];
}

/** Pre-selected: the one for the user's voice type after the voice test, else the first. */
export function defaultVersion(song: Song, profile: VoiceProfile | null): SingVersion {
  const versions = singVersions(song);
  if (!profile) return versions[0];
  const mine: Part = ["bass", "baritone", "tenor"].includes(profile.voiceType) ? "male" : "female";
  return versions.find((v) => v.voice === mine) ?? versions[0];
}
