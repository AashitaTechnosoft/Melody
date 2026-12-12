import type { LyricLine, Song } from '../shared.ts';

/** `downloading` is only used by catalog imports; `converting_voice` only for own-voice songs, and `waiting_for_gpu` for those made while the GPU box is off. */
export type GenerationStep = 'downloading' | 'waiting_for_gpu' | 'composing' | 'recording_voices' | 'splitting_parts' | 'converting_voice' | 'done';

export interface GenerateOptions {
  /**
   * For `song.ownVoice`: URL of the user's voice recording (the voice profile's consentAudioUrl)
   * to convert the generated vocals to. Unset: sing with the generated voice.
   */
  voiceReferenceUrl?: string;
}

export interface GenerationProgress {
  step: GenerationStep;
  /** 0..100 */
  progress: number;
}

/** Same shape as Song['audio']. */
export type GeneratedAudio = NonNullable<Song['audio']>;

export interface GeneratedSong {
  audio: GeneratedAudio;
  /** The song's lines with the times and notes of this audio; unset keeps the ones the song has. */
  lines?: LyricLine[];
}

/**
 * A music backend: turns a song (lyrics with part tags + timings) into an
 * instrumental, a full mix, and per-part guide vocals.
 */
export interface MusicProvider {
  readonly name: string;
  generate(song: Song, onProgress: (p: GenerationProgress) => void | Promise<void>, opts?: GenerateOptions): Promise<GeneratedSong>;
}
