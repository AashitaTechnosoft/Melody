/**
 * Photos added to an idea (POST /api/photos): each is described by the AI, so the lyrics or shayari can
 * draw on what it shows, one can sit behind the lyric picture, and two or more make a video
 * (POST /api/photo-videos).
 */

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
  /** A video needs at least this many photos, and takes at most `videoMax`. */
  videoMin: 2,
  videoMax: 8,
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

/** How much of the song a video plays: about 30 seconds from the first chorus, or all of it. */
export type VideoLength = 'clip' | 'full';

/**
 * POST /api/photo-videos: a 9:16 video of the photos, with the song's music when it is ready.
 * POST /api/photo-videos/plan takes the same body and only says what the video would be (PhotoVideoPlan).
 */
export interface MakePhotoVideoInput {
  photoIds: string[];
  songId?: string | null;
  /** Defaults to 'clip'. Without a song's music, ignored. */
  length?: VideoLength;
  /** The sung lines on screen, each word turning gold as it is sung. Defaults to true; without a song, none. */
  lyrics?: boolean;
  /** A light, measured touch-up of each photo: plain borders cropped, dull light and colour evened. Defaults to true. */
  touchUp?: boolean;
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
