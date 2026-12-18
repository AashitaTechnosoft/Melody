/**
 * When a photo was taken, so a video can show someone's photos in the order of their life: from the
 * camera's own record (EXIF) when the file has one, else the year the AI thinks it was taken.
 */

/** Where a photo's date came from: the camera's record, or the AI's guess from the picture. */
export type PhotoTakenFrom = 'camera' | 'ai';

const TAKEN_RE = /^(\d{4})(?:-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?)?$/;
/** The earliest year a photo can say it was taken (older prints still get it from the AI). */
export const TAKEN_MIN_YEAR = 1850;

/**
 * `takenAt` as the API keeps it: "YYYY", "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM:SS" (local time, as cameras
 * write it), never later than next year. Anything else: undefined. These sort as plain strings.
 */
export function cleanTakenAt(value: unknown, now = new Date()): string | undefined {
  if (typeof value !== 'string') return undefined;
  const m = TAKEN_RE.exec(value.trim());
  if (!m) return undefined;
  const year = Number(m[1]);
  if (year < TAKEN_MIN_YEAR || year > now.getUTCFullYear() + 1) return undefined;
  if (m[2] !== undefined) {
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  }
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59)) return undefined;
  return m[0];
}

/** The year in a `takenAt`. */
export const takenYear = (takenAt: string) => Number(takenAt.slice(0, 4));

// ---------------- EXIF ----------------

const DATE_TIME = 0x0132;
const EXIF_IFD = 0x8769;
const DATE_TIME_ORIGINAL = 0x9003;
const DATE_TIME_DIGITIZED = 0x9004;

/** Reads the TIFF block of an EXIF record: the date the picture was taken, or the file's own date. */
function tiffTakenAt(b: Uint8Array, start: number, end: number): string | undefined {
  if (end - start < 8) return undefined;
  const le = b[start] === 0x49 && b[start + 1] === 0x49; // "II"
  if (!le && !(b[start] === 0x4d && b[start + 1] === 0x4d)) return undefined; // "MM"
  const u16 = (i: number) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  const u32 = (i: number) => (le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);
  if (u16(start + 2) !== 42) return undefined;

  /** The tags of the directory at `offset` (from the TIFF start) that hold dates, and its pointer to the EXIF directory. */
  const read = (offset: number) => {
    const out: Record<number, string | number> = {};
    const at = start + offset;
    if (offset < 8 || at + 2 > end) return out;
    const n = u16(at);
    for (let k = 0; k < n && k < 512; k++) {
      const e = at + 2 + k * 12;
      if (e + 12 > end) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const count = u32(e + 4);
      if (tag === EXIF_IFD && (type === 4 || type === 13)) out[tag] = u32(e + 8);
      else if ((tag === DATE_TIME || tag === DATE_TIME_ORIGINAL || tag === DATE_TIME_DIGITIZED) && type === 2 && count >= 19 && count <= 64) {
        const from = start + u32(e + 8);
        if (from + 19 <= end) out[tag] = String.fromCharCode(...b.subarray(from, from + 19));
      }
    }
    return out;
  };

  const ifd0 = read(u32(start + 4));
  const exif = typeof ifd0[EXIF_IFD] === 'number' ? read(ifd0[EXIF_IFD] as number) : {};
  for (const raw of [exif[DATE_TIME_ORIGINAL], exif[DATE_TIME_DIGITIZED], ifd0[DATE_TIME]]) {
    // "YYYY:MM:DD HH:MM:SS"; cameras without a clock write zeros or spaces.
    const m = typeof raw === 'string' ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw) : null;
    const at = m && cleanTakenAt(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
    if (at) return at;
  }
  return undefined;
}

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/**
 * When the picture was taken, from the EXIF record in a JPEG (APP1), a PNG (eXIf) or a WebP (EXIF chunk):
 * "YYYY-MM-DDTHH:MM:SS", or undefined when the file has none (a screenshot, a photo sent on through a chat
 * app, or one scaled down in a browser, which drops it).
 */
export function exifTakenAt(b: Uint8Array): string | undefined {
  try {
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 4 <= b.length && b[i] === 0xff) {
        const marker = b[i + 1];
        if (marker === 0xd9 || marker === 0xda) return undefined; // end, or the image data: no record before it
        const len = (b[i + 2] << 8) | b[i + 3];
        if (len < 2) return undefined;
        if (marker === 0xe1 && ascii(b, i + 4, 6) === 'Exif\0\0') {
          const at = tiffTakenAt(b, i + 10, Math.min(b.length, i + 2 + len));
          if (at) return at;
        }
        i += 2 + len;
      }
      return undefined;
    }
    if (b.length > 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
      let i = 8;
      while (i + 12 <= b.length) {
        const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
        const type = ascii(b, i + 4, 4);
        if (type === 'eXIf') return tiffTakenAt(b, i + 8, Math.min(b.length, i + 8 + len));
        if (type === 'IDAT' || type === 'IEND') return undefined;
        i += 12 + len;
      }
      return undefined;
    }
    if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
      let i = 12;
      while (i + 8 <= b.length) {
        const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
        if (ascii(b, i, 4) === 'EXIF') {
          // Some writers keep JPEG's "Exif\0\0" in front of the TIFF block.
          const from = ascii(b, i + 8, 6) === 'Exif\0\0' ? i + 14 : i + 8;
          return tiffTakenAt(b, from, Math.min(b.length, i + 8 + len));
        }
        i += 8 + len + (len & 1);
      }
    }
  } catch {
    // A broken record: as if there were none.
  }
  return undefined;
}

// ---------------- order ----------------

/** Anything with a date: a photo, or a photo as a song keeps it. */
interface Dated {
  takenAt?: string | null;
}

/** Earlier first; undated ones after all dated ones. */
const compare = (a: Dated, b: Dated) => (a.takenAt && b.takenAt ? (a.takenAt < b.takenAt ? -1 : a.takenAt > b.takenAt ? 1 : 0) : a.takenAt ? -1 : b.takenAt ? 1 : 0);

/**
 * Oldest first, as a life goes: photos with a date in date order, then those without one (pictures made
 * by the AI, or ones it couldn't date) in the order they were in. Never changes the list it is given.
 */
export function byAge<T extends Dated>(list: readonly T[]): T[] {
  return list
    .map((item, i) => ({ item, i }))
    .sort((x, y) => compare(x.item, y.item) || x.i - y.i)
    .map(({ item }) => item);
}

/** Whether a list is already oldest first (as byAge would put it). */
export function inAgeOrder(list: readonly Dated[]): boolean {
  return list.every((item, i) => i === 0 || compare(list[i - 1], item) <= 0);
}

/**
 * `item` added to `list`: in its place by age when the list is in age order (so it stays that way), else at
 * the end, after the person's own order.
 */
export function addByAge<T extends Dated>(list: readonly T[], item: T): T[] {
  if (!inAgeOrder(list)) return [...list, item];
  const at = list.findIndex((x) => compare(item, x) < 0);
  return at < 0 ? [...list, item] : [...list.slice(0, at), item, ...list.slice(at)];
}

/**
 * The date a photo is kept with: the camera's, unless the AI dates the picture well before it, which means
 * it is a photo of an old print or album page (the camera's date is when the copy was made); else the AI's
 * year; else none.
 */
export function photoTakenAt(camera: string | undefined, aiYear: number | null | undefined, now = new Date()): { takenAt: string; takenFrom: PhotoTakenFrom } | null {
  const ai = aiYear != null && Number.isInteger(aiYear) ? cleanTakenAt(String(aiYear), now) : undefined;
  if (camera && !(ai && takenYear(ai) < takenYear(camera) - PRINT_GAP_YEARS)) return { takenAt: camera, takenFrom: 'camera' };
  if (ai) return { takenAt: ai, takenFrom: 'ai' };
  return null;
}
/** The AI dating a picture this many years before the camera did: a photo of an old print. */
export const PRINT_GAP_YEARS = 5;
