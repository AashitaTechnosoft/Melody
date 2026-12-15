/**
 * Storage keys shared by the photo routes and the video maker. Kept apart from videos.ts so the
 * routes (and through them the website's API bundle) never load the video maker's fonts and Skia.
 */

/** Where a photo's AI clip is kept: made once, used by every video of it after. */
export const clipKey = (photoId: string): string => `clips/${photoId}.mp4`;
