/** The practice group's areas: one file per area in this folder, each listed here. */
import { coachScreen } from './coachScreen.ts';
import { notesEditor } from './notesEditor.ts';
import { practiceLib } from './practiceLib.ts';
import { shayariParts } from './shayariParts.ts';
import { shayariStudio } from './shayariStudio.ts';
import { singScreen } from './singScreen.ts';
import { singStudio } from './singStudio.ts';
import { takeReview } from './takeReview.ts';
import { toolForms } from './toolForms.ts';
import { toolInfo } from './toolInfo.ts';
import { voiceParts } from './voiceParts.ts';
import { voiceTest } from './voiceTest.ts';

export const practiceAreas = { notesEditor, singStudio, voiceParts, singScreen, takeReview, coachScreen, voiceTest, practiceLib, toolInfo, toolForms, shayariStudio, shayariParts } as const;
