/**
 * Single import point for @songmate/shared.
 *
 * The shared package has no `"type": "module"`, so when Node/tsx load
 * `@songmate/shared` (src/index.ts) it is treated as CommonJS and the
 * `export * from './x.ts'` re-exports are not visible as named ESM exports.
 * Importing the individual source files works, so the API goes through here.
 * If shared ever adds `"type": "module"`, this file can re-export from
 * '@songmate/shared' instead and nothing else needs to change.
 */
export type * from '@songmate/shared/src/types.ts';
export type { Idea } from '@songmate/shared/src/ideas.ts';
export * from '@songmate/shared/src/tools.ts';
export * from '@songmate/shared/src/midi.ts';
export * from '@songmate/shared/src/music.ts';
export * from '@songmate/shared/src/scoring.ts';
export * from '@songmate/shared/src/shayari.ts';
export * from '@songmate/shared/src/history.ts';
export * from '@songmate/shared/src/lyrics-paste.ts';
export * from '@songmate/shared/src/song-instructions.ts';
export * from '@songmate/shared/src/line-times.ts';
export { syllableCount } from '@songmate/shared/src/words.ts';
export * from '@songmate/shared/src/tempo.ts';
export * from '@songmate/shared/src/photos.ts';
export * from '@songmate/shared/src/dedication.ts';
export * from '@songmate/shared/src/dedication-read.ts';
export * from '@songmate/shared/src/thought.ts';
export * from '@songmate/shared/src/language.ts';
export * from '@songmate/shared/src/photo-age.ts';
export * from '@songmate/shared/src/story-strings.ts';
export * from '@songmate/shared/src/i18n/index.ts';
export { buildLines, newSong, relayoutSong, mockSongs, MOODS, GENRES, GENRE_GROUPS, LANGUAGES, RHYTHMS, INSTRUMENTS, GHAZAL_GENRES, STYLE_TEXT_MAX, cleanStyleText, BLEND_MAX, cleanBlendGenres } from '@songmate/shared/src/mock.ts';
