/** The screens group's areas: one file per area in this folder, each listed here. */
import { catalogParts } from './catalogParts.ts';
import { catalogSong } from './catalogSong.ts';
import { historyParts } from './historyParts.ts';
import { historyScreen } from './historyScreen.ts';
import { homeScreen } from './homeScreen.ts';
import { profileScreen } from './profileScreen.ts';
import { searchScreen } from './searchScreen.ts';
import { settingsScreen } from './settingsScreen.ts';
import { shayariCreateScreen } from './shayariCreateScreen.ts';
import { shayariOptionsScreen } from './shayariOptionsScreen.ts';
import { shayariScreen } from './shayariScreen.ts';
import { toolsScreen } from './toolsScreen.ts';

export const screensAreas = {
  catalogParts,
  catalogSong,
  historyParts,
  historyScreen,
  homeScreen,
  profileScreen,
  searchScreen,
  settingsScreen,
  shayariCreateScreen,
  shayariOptionsScreen,
  shayariScreen,
  toolsScreen,
} as const;
