/** The more group's areas: one file per area in this folder, each listed here. */
import { appPages } from './appPages.ts';
import { commonUi } from './commonUi.ts';
import { passkeys } from './passkeys.ts';
import { pictureParts } from './pictureParts.ts';
import { pwaInstall } from './pwaInstall.ts';
import { pwaNotify } from './pwaNotify.ts';

export const moreAreas = { appPages, commonUi, passkeys, pictureParts, pwaInstall, pwaNotify } as const;
