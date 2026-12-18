import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addByAge, byAge, cleanTakenAt, exifTakenAt, inAgeOrder, photoTakenAt } from './photo-age.ts';

/** A TIFF block (as in EXIF) with DateTime in IFD0 and, optionally, DateTimeOriginal in the EXIF directory. */
function tiff(opts: { dateTime?: string; original?: string; le?: boolean }): number[] {
  const le = opts.le ?? true;
  const u16 = (n: number) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const str = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat(0);
  // Layout: header (8) | IFD0 at 8: 2 entries (2 + 24 + 4 = 30) -> 38 | EXIF IFD at 38: 1 entry (18) -> 56 | strings.
  const ifd0At = 8;
  const exifAt = 38;
  const dtAt = 56;
  const origAt = 76;
  const out = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At)];
  out.push(...u16(2));
  out.push(...u16(0x0132), ...u16(2), ...u32(20), ...u32(dtAt));
  out.push(...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifAt));
  out.push(...u32(0));
  out.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(origAt), ...u32(0));
  out.push(...str(opts.dateTime ?? '0000:00:00 00:00:00'));
  out.push(...str(opts.original ?? '0000:00:00 00:00:00'));
  return out;
}

function jpegWith(block: number[]): Uint8Array {
  const body = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(block);
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xe1, len >> 8, len & 255, ...body, 0xff, 0xda, 0, 2]);
}

test('the date a photo was taken comes from its EXIF, original first', () => {
  assert.equal(exifTakenAt(jpegWith(tiff({ dateTime: '2021:01:02 03:04:05', original: '1999:12:31 23:59:58' }))), '1999-12-31T23:59:58');
  assert.equal(exifTakenAt(jpegWith(tiff({ dateTime: '2021:01:02 03:04:05', original: '1999:12:31 23:59:58', le: false }))), '1999-12-31T23:59:58');
  // No original (an edited file): the file's own date.
  assert.equal(exifTakenAt(jpegWith(tiff({ dateTime: '2021:01:02 03:04:05' }))), '2021-01-02T03:04:05');
  // A camera without a clock writes zeros.
  assert.equal(exifTakenAt(jpegWith(tiff({}))), undefined);
});

test('files without a record, or broken ones, have no date', () => {
  assert.equal(exifTakenAt(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2])), undefined);
  assert.equal(exifTakenAt(new Uint8Array([1, 2, 3])), undefined);
  const cut = jpegWith(tiff({ original: '2001:02:03 04:05:06' })).slice(0, 30);
  assert.equal(exifTakenAt(cut), undefined);
});

test('dates are kept only in the shapes the API takes', () => {
  const now = new Date('2026-12-16T00:00:00Z');
  assert.equal(cleanTakenAt('1998', now), '1998');
  assert.equal(cleanTakenAt('1998-07-04', now), '1998-07-04');
  assert.equal(cleanTakenAt('1998-07-04T10:20:30', now), '1998-07-04T10:20:30');
  for (const bad of ['98', '1998-13-01', '1998-07-04 10:20:30', '2030', '1700', 'soon', 1998, null]) assert.equal(cleanTakenAt(bad, now), undefined, String(bad));
});

test('a photo of an old print takes the AI year, not the camera date of the copy', () => {
  const now = new Date('2026-12-16T00:00:00Z');
  assert.deepEqual(photoTakenAt('2024-05-01T10:00:00', 1985, now), { takenAt: '1985', takenFrom: 'ai' });
  assert.deepEqual(photoTakenAt('2024-05-01T10:00:00', 2022, now), { takenAt: '2024-05-01T10:00:00', takenFrom: 'camera' });
  assert.deepEqual(photoTakenAt('2024-05-01T10:00:00', null, now), { takenAt: '2024-05-01T10:00:00', takenFrom: 'camera' });
  assert.deepEqual(photoTakenAt(undefined, 1999, now), { takenAt: '1999', takenFrom: 'ai' });
  assert.equal(photoTakenAt(undefined, 3000, now), null);
  assert.equal(photoTakenAt(undefined, null, now), null);
});

test('photos go oldest first, undated ones last in their own order', () => {
  const p = (id: string, takenAt?: string) => ({ id, takenAt });
  const list = [p('a'), p('b', '2010-01-01'), p('c', '1995'), p('d'), p('e', '1995-06-01T00:00:00')];
  assert.deepEqual(byAge(list).map((x) => x.id), ['c', 'e', 'b', 'a', 'd']);
  assert.equal(inAgeOrder(list), false);
  assert.equal(inAgeOrder(byAge(list)), true);
  // Added to a list in age order: in its place. To the person's own order: at the end.
  assert.deepEqual(addByAge(byAge(list), p('f', '2000')).map((x) => x.id), ['c', 'e', 'f', 'b', 'a', 'd']);
  assert.deepEqual(addByAge(list, p('f', '2000')).map((x) => x.id), ['a', 'b', 'c', 'd', 'e', 'f']);
});
