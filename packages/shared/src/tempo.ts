/**
 * How fast and how hard each genre goes. The genre decides the tempo range; the user's
 * slow / medium / fast picks a place inside it, so a slow rock song is still rock (about
 * 122 bpm), not a 76 bpm ballad. Catalog songs keep the tempo measured from their audio.
 */
import type { CreateSongInput, Genre, Song } from './types.ts';

/** `high`: the genre's drive wins over a soft mood or the light option (rock stays rock). */
export type GenreEnergy = 'low' | 'mid' | 'high';

export interface GenreTempo {
  /** Typical tempo range of real songs in the genre, in bpm as music tools count it. */
  min: number;
  max: number;
  energy: GenreEnergy;
}

/**
 * Bhangra is counted in its double-time dhol feel (the chaal), so its lines are sung over four bars
 * (see PHRASE_DOUBLE_BPM). Qawwali covers the build from the opening to the clapping climax.
 */
export const GENRE_TEMPO: Record<Genre, GenreTempo> = {
  pop: { min: 96, max: 124, energy: 'mid' },
  dancePop: { min: 112, max: 128, energy: 'high' },
  edm: { min: 122, max: 132, energy: 'high' },
  house: { min: 120, max: 126, energy: 'high' },
  disco: { min: 112, max: 126, energy: 'high' },

  bollywood: { min: 84, max: 118, energy: 'mid' },
  bollywoodRomantic: { min: 68, max: 92, energy: 'low' },
  bollywoodDance: { min: 112, max: 132, energy: 'high' },
  bollywood90s: { min: 80, max: 112, energy: 'mid' },
  retroBollywood: { min: 84, max: 122, energy: 'mid' },

  ghazal: { min: 58, max: 80, energy: 'low' },
  filmiGhazal: { min: 62, max: 84, energy: 'low' },
  modernGhazal: { min: 66, max: 90, energy: 'low' },
  sufiGhazal: { min: 72, max: 98, energy: 'mid' },
  qawwali: { min: 86, max: 124, energy: 'high' },
  sufiRock: { min: 100, max: 136, energy: 'high' },

  bhangra: { min: 150, max: 175, energy: 'high' },
  punjabiPop: { min: 92, max: 110, energy: 'high' },
  garba: { min: 112, max: 138, energy: 'high' },
  rajasthaniFolk: { min: 84, max: 120, energy: 'mid' },
  baul: { min: 80, max: 112, energy: 'mid' },
  indieFolk: { min: 84, max: 118, energy: 'mid' },

  hindustani: { min: 70, max: 110, energy: 'mid' },
  thumri: { min: 60, max: 86, energy: 'low' },
  bhajan: { min: 72, max: 104, energy: 'low' },
  indianFusion: { min: 90, max: 124, energy: 'mid' },

  rock: { min: 116, max: 156, energy: 'high' },
  softRock: { min: 82, max: 116, energy: 'mid' },
  acoustic: { min: 78, max: 112, energy: 'low' },
  country: { min: 92, max: 128, energy: 'mid' },
  blues: { min: 72, max: 120, energy: 'mid' },

  lofi: { min: 70, max: 90, energy: 'low' },
  rnb: { min: 68, max: 100, energy: 'mid' },
  hipHop: { min: 84, max: 100, energy: 'high' },
  jazz: { min: 92, max: 140, energy: 'mid' },
  reggae: { min: 68, max: 92, energy: 'mid' },
};

/** Where slow / medium / fast sit inside the genre's range (0 = its slowest, 1 = its fastest). */
export const TEMPO_POSITION: Record<CreateSongInput['tempo'], number> = { slow: 0.15, medium: 0.5, fast: 0.85 };

/** Unknown genres (old rows) get the whole tempo range the API accepts. */
const ANY: GenreTempo = { min: 40, max: 220, energy: 'mid' };

export function genreTempo(genre: Genre): GenreTempo {
  return GENRE_TEMPO[genre] ?? ANY;
}

/** The bpm for a new song: the user's tempo choice placed inside the genre's range. */
export function genreBpm(genre: Genre, tempo: CreateSongInput['tempo']): number {
  const { min, max } = genreTempo(genre);
  return Math.round(min + (max - min) * (TEMPO_POSITION[tempo] ?? TEMPO_POSITION.medium));
}

/** `bpm` moved into the genre's range. */
export function clampGenreBpm(genre: Genre, bpm: number): number {
  const { min, max } = genreTempo(genre);
  return Math.round(Math.max(min, Math.min(max, Number.isFinite(bpm) ? bpm : (min + max) / 2)));
}

/** The tempo a song is made at: in its genre's range, except a catalog song's own measured tempo. */
export function songBpm(song: Pick<Song, 'genre' | 'bpm' | 'source'>): number {
  return song.source === 'catalog' ? song.bpm : clampGenreBpm(song.genre, song.bpm);
}

export function isHighEnergy(genre: Genre): boolean {
  return genreTempo(genre).energy === 'high';
}

/**
 * Above this tempo a lyric line spans four bars instead of two: singers phrase fast songs
 * (bhangra's dhol chaal) in the half-time feel, so a line keeps 5–6 s instead of under 3.
 */
export const PHRASE_DOUBLE_BPM = 150;

/** How many bars one lyric line takes at `bpm`. */
export function lineBars(bpm: number): number {
  return bpm > PHRASE_DOUBLE_BPM ? 4 : 2;
}
