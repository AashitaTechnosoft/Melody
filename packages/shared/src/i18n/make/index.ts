/** The make group's areas: one file per area in this folder, each listed here. */
import { createParts } from './createParts.ts';
import { createScreen } from './createScreen.ts';
import { dedication } from './dedication.ts';
import { createStyle } from './createStyle.ts';
import { generating } from './generating.ts';
import { lyricsEditor } from './lyricsEditor.ts';
import { makeLib } from './makeLib.ts';
import { songDetail } from './songDetail.ts';
import { songParts } from './songParts.ts';
import { songPicture } from './songPicture.ts';
import { songsStyles } from './songsStyles.ts';
import { studioLyrics } from './studioLyrics.ts';
import { studioPanels } from './studioPanels.ts';
import { studioParts } from './studioParts.ts';

export const makeAreas = {
  songsStyles,
  makeLib,
  createScreen,
  createParts,
  createStyle,
  dedication,
  lyricsEditor,
  generating,
  songDetail,
  songParts,
  songPicture,
  studioPanels,
  studioLyrics,
  studioParts,
} as const;
