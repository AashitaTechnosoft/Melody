/**
 * Photos added to an idea (POST /api/photos): each is described by the AI, so the lyrics or shayari can
 * draw on what it shows, and the AI can write the idea from them (POST /api/photos/write). One can sit
 * behind the lyric picture, and one or more make a video (POST /api/photo-videos).
 */

import type { Language, Song } from './types.ts';
import type { ShayariLanguage } from './shayari.ts';

export const PHOTO_LIMITS = {
  /** Photos one idea can have. */
  perIdea: 4,
  /** Largest upload the server takes. The web app sends a JPEG of at most `uploadSide` pixels, far smaller. */
  maxBytes: 8 * 1024 * 1024,
  /** The longer side the web app scales photos down to before sending them. */
  uploadSide: 1600,
  /** Larger pictures are refused (decoding them would take too much memory). */
  maxSide: 8000,
  /** What the AI saw, as shown to the person and given to the lyric writer. */
  descriptionMax: 300,
  /** A video needs at least this many photos (one makes a single-photo video), and takes at most `videoMax`. */
  videoMin: 1,
  videoMax: 8,
  /** What POST /api/photos/write sends back at most. */
  ideaMax: 600,
  /** Pictures POST /api/songs/:id/pictures makes from the lyrics at once. */
  picturesMax: 4,
} as const;

/** One uploaded photo. Only its owner can see or use it; `url` is unguessable, so images can load it without a token. */
export interface Photo {
  id: string;
  url: string;
  width: number;
  height: number;
  /** What the AI sees in it, one short line; edited or cleared by the person. Empty: nothing to add to the idea. */
  description: string;
  createdAt: string;
}

/** A photo as a song keeps it. */
export interface PhotoRef {
  id: string;
  url: string;
  width: number;
  height: number;
}

/** The photos a song was made with, in the person's order. */
export interface SongPhotos {
  list: PhotoRef[];
  /** The one behind the lyric picture; null: none. */
  background: string | null;
}

/** PATCH /api/photos/:id */
export interface UpdatePhotoInput {
  description: string;
}

/**
 * POST /api/photos/write: the AI looks at the photos and writes the idea for a song or a shayari, to go in
 * the idea box. With `text` (what the person already wrote) it writes only what the photos add to it.
 */
export interface WriteFromPhotosInput {
  photoIds: string[];
  for: 'song' | 'shayari';
  text?: string;
  /** The language to write in (picked in the idea box). Absent: English, or the language of `text`. */
  language?: Language | ShayariLanguage;
  /** Rewrite all of `text` in `language` (the person switched the box's language) instead of adding to it. */
  rewrite?: boolean;
}

export interface WriteFromPhotosResult {
  text: string;
}

/** POST /api/songs/:id/photos: photos added to a song after it was made (for its video), at most PHOTO_LIMITS.videoMax in all. */
export interface AddSongPhotosInput {
  photoIds: string[];
}

/**
 * POST /api/songs/:id/pictures: pictures made from the song's lyrics, one per part, added to the song's
 * photos. `painted`: an AI image model drew them; else the AI designed each one (colours, light, a motif)
 * and the server drew it.
 */
export interface SongPicturesResult {
  song: Song;
  added: PhotoRef[];
  painted: boolean;
}

/** How much of the song a video plays: about 30 seconds from the first chorus, all of it, or a part the person picks (`range`). */
export type VideoLength = 'clip' | 'full' | 'custom';

/** A part of the song, in ms from its start. */
export interface VideoRange {
  startMs: number;
  endMs: number;
}
/** A picked part is at least this long (a shorter song: all of it). */
export const VIDEO_RANGE_MIN_MS = 5000;

/**
 * How each photo moves while it shows: a slow zoom with the song, a gentle pan across it, none, or
 * 'animate': a video model brings it to life (a short clip played back and forth under its part); a
 * photo it couldn't animate zooms instead.
 */
export type VideoMotion = 'zoom' | 'pan' | 'still' | 'animate';
export const VIDEO_MOTIONS: readonly VideoMotion[] = ['zoom', 'pan', 'still', 'animate'];

/** How one photo gives way to the next: a short warm flash, a crossfade, a slide, or a straight cut. */
export type VideoTransition = 'flash' | 'fade' | 'slide' | 'cut';
export const VIDEO_TRANSITIONS: readonly VideoTransition[] = ['flash', 'fade', 'slide', 'cut'];

/** The face of the words on a video: a clean sans, or a classic serif (Latin and Devanagari; other scripts keep their sans). */
export type VideoFont = 'sans' | 'serif';
export const VIDEO_FONTS: readonly VideoFont[] = ['sans', 'serif'];

/** The colour a word turns as it is sung (the words still to come are white), shown as a soft top-to-bottom gradient. */
export type VideoTextColor = 'gold' | 'white' | 'rose' | 'sky' | 'mint' | 'coral' | 'violet';
export const VIDEO_TEXT_COLORS: Record<VideoTextColor, { label: string; top: string; bottom: string }> = {
  gold: { label: 'Gold', top: '#F6D58E', bottom: '#E9B65A' },
  white: { label: 'White', top: '#FFFFFF', bottom: '#EDEDED' },
  rose: { label: 'Rose', top: '#FFB3C1', bottom: '#F2849A' },
  sky: { label: 'Sky', top: '#A9DDFF', bottom: '#74C0F2' },
  mint: { label: 'Mint', top: '#B5F2D3', bottom: '#7FDDB0' },
  coral: { label: 'Coral', top: '#FFB199', bottom: '#FF7F66' },
  violet: { label: 'Violet', top: '#D9C2FF', bottom: '#B08CFF' },
};
export const VIDEO_TEXT_COLOR_KEYS = Object.keys(VIDEO_TEXT_COLORS) as VideoTextColor[];

/**
 * How the sung words show: each turns colour as it is sung ('colour'); the same, and the word being sung
 * grows a little ('pop'); words appear only as they are sung ('reveal'); or the whole line in colour at
 * once ('line').
 */
export type LyricEffect = 'colour' | 'pop' | 'reveal' | 'line';
export const LYRIC_EFFECTS: readonly LyricEffect[] = ['colour', 'pop', 'reveal', 'line'];

/** How big the lyrics are. */
export type LyricSize = 'small' | 'medium' | 'large';
export const LYRIC_SIZES: readonly LyricSize[] = ['small', 'medium', 'large'];
/** Text size against medium; a part made to stand out is LYRIC_STAND_OUT times larger again. */
export const LYRIC_SIZE_SCALE: Record<LyricSize, number> = { small: 0.8, medium: 1, large: 1.25 };
export const LYRIC_STAND_OUT = 1.2;
/** The word being sung, with the 'pop' effect, against the others. */
export const LYRIC_POP_SCALE = 1.18;

/** Where the lyrics sit on the frame. */
export type LyricPlace = 'bottom' | 'middle' | 'top';
export const LYRIC_PLACES: readonly LyricPlace[] = ['bottom', 'middle', 'top'];

/** Behind the lyrics: a soft dark band, or only a shadow round the letters. */
export type LyricBack = 'band' | 'shadow';
export const LYRIC_BACKS: readonly LyricBack[] = ['band', 'shadow'];

/** A word of a line given its own colour: `${line id}:${index of the word in the line, split on spaces}`. */
export const wordKey = (lineId: string, index: number) => `${lineId}:${index}`;
export const LYRIC_MARK_LIMITS = { words: 300, lines: 300 } as const;

/** Who a video is for: "For Maa · from Kirtika" at the top, and a short message under it. */
export interface VideoDedication {
  to?: string;
  from?: string;
  message?: string;
}
export const DEDICATION_LIMITS = { name: 40, message: 120 } as const;

/** "For Maa · from Kirtika", or either half alone; "" when neither is given. */
export function dedicationLine(d: VideoDedication): string {
  const to = d.to?.trim() ?? '';
  const from = d.from?.trim() ?? '';
  return [to && `For ${to}`, from && (to ? `from ${from}` : `From ${from}`)].filter(Boolean).join(' · ');
}

/**
 * POST /api/photo-videos: a 9:16 video of the photos, with the song's music when it is ready.
 * POST /api/photo-videos/plan takes the same body and only says what the video would be (PhotoVideoPlan).
 */
export interface MakePhotoVideoInput {
  photoIds: string[];
  songId?: string | null;
  /** Defaults to 'clip'. Without a song's music, ignored. */
  length?: VideoLength;
  /** With length 'custom' (and only then): the part of the song to play. Kept inside the song, and at least VIDEO_RANGE_MIN_MS. */
  range?: VideoRange;
  /** The sung lines on screen, each word turning gold as it is sung. Defaults to true; without a song, none. */
  lyrics?: boolean;
  /** A light, measured touch-up of each photo: plain borders cropped, dull light and colour evened. Defaults to true. */
  touchUp?: boolean;
  /** Defaults to 'zoom'. */
  motion?: VideoMotion;
  /** Defaults to 'flash'. Means nothing with one photo. */
  transition?: VideoTransition;
  /** One per gap between photos (photos − 1), in order; overrides `transition`. */
  transitions?: VideoTransition[];
  /** The lyrics' face. Defaults to 'sans'. */
  font?: VideoFont;
  /** The colour sung words turn. Defaults to 'gold'. */
  textColor?: VideoTextColor;
  /** How the sung words show. Defaults to 'colour'. */
  lyricEffect?: LyricEffect;
  /** Defaults to 'medium'. */
  lyricSize?: LyricSize;
  /** Defaults to 'bottom'. */
  lyricPlace?: LyricPlace;
  /** Defaults to 'band'. */
  lyricBack?: LyricBack;
  /** Lines (by id) that stand out: larger, their sung words in `standOutColor` with a glow of it. */
  standOut?: string[];
  /** Defaults to 'rose'. */
  standOutColor?: VideoTextColor;
  /** Words with their own colour, by wordKey; they show in it before and as they are sung. */
  wordColors?: Record<string, VideoTextColor>;
  /** Shown at the top for the whole video. Empty: none. */
  dedication?: VideoDedication;
}

/** One photo's turn in a video, in ms from the video's start. */
export interface PhotoVideoSegment {
  photoId: string;
  startMs: number;
  endMs: number;
  /** The part of the song it opens on ("Verse 1", "Chorus", "Music"), or the sung part after a shorter music break; "" without a song. */
  label: string;
}

/** What a video would be, before it is made: which photo shows when, and which part of the song plays. */
export interface PhotoVideoPlan {
  /** Where in the song the video starts. */
  startMs: number;
  durationMs: number;
  /** In the photos' order, back to back from 0 to durationMs. */
  segments: PhotoVideoSegment[];
  /** False when the song has no music to play (the video is silent, a few seconds a photo). */
  withMusic: boolean;
}

export type PhotoVideoStatus = 'queued' | 'running' | 'done' | 'failed';

/** A slideshow video being made, or made (GET /api/photo-videos/:id). */
export interface PhotoVideo {
  id: string;
  songId: string | null;
  photoIds: string[];
  status: PhotoVideoStatus;
  /** 0..100 */
  progress: number;
  /** What is happening now, in words. */
  step: string;
  error?: string;
  /** The MP4 once done. */
  url?: string;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
}
