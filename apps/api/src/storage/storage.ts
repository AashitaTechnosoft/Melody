/**
 * Object storage for uploaded audio (take recordings). `AudioStorage` is the boundary;
 * implementations: LocalDiskStorage (default, files under STORAGE_DIR, served by
 * GET /api/media/*), S3Storage (S3 / Cloudflare R2, SigV4 over fetch) and MemoryStorage (tests).
 */

export interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
}

export interface PutOptions {
  /** Whose file it is: storages with limits count it towards this user's space. */
  userId?: string;
  /** Key of the file this one takes the place of (the caller deletes it afterwards). */
  replaces?: string;
}

/** There is no room for the file: in this user's space, in all of the storage, or in what may be uploaded in a day. */
export class StorageFullError extends Error {
  constructor(
    readonly scope: 'user' | 'total' | 'day',
    readonly limitBytes: number,
  ) {
    super({ user: 'This user has no recording space left.', total: 'The recording storage is full.', day: 'This user uploaded too much today.' }[scope]);
  }
}

export interface AudioStorage {
  readonly name: 'local' | 's3' | 'postgres' | 'memory';
  /** Stores the bytes under `key` (overwriting) and returns the URL players should load. */
  put(key: string, bytes: Uint8Array, contentType: string, opts?: PutOptions): Promise<string>;
  /** The object, or undefined when there is none. */
  get(key: string): Promise<StoredObject | undefined>;
  /** Size and type without loading the object, and a part of it (`end` inclusive). Optional: without them get() is used. */
  head?(key: string): Promise<{ size: number; contentType: string } | undefined>;
  getPart?(key: string, start: number, end: number): Promise<Uint8Array | undefined>;
  /** Removes the object; missing objects are not an error. */
  delete(key: string): Promise<void>;
  /** The key behind a URL this storage returned from put(), or undefined for foreign URLs. */
  keyForUrl(url: string): string | undefined;
}

/** Path the API serves stored objects under (GET /api/media/<key>). */
export const MEDIA_ROUTE_PREFIX = '/api/media/';

/** Slash-separated segments of [A-Za-z0-9._-], none starting with a dot (so no `..` or hidden files). */
const KEY_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export function isValidKey(key: string): boolean {
  return key.length > 0 && key.length <= 512 && KEY_RE.test(key);
}

export function assertValidKey(key: string): void {
  if (!isValidKey(key)) throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
}

/** Accepted upload types (parameters like `;codecs=opus` stripped) → file extension. */
export const AUDIO_TYPES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

/** Canonical content type served for each extension. */
export const EXT_CONTENT_TYPES: Record<string, string> = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  // Photos added to ideas and the videos made from them (src/photos).
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
};

/** `audio/webm;codecs=opus` → `audio/webm`. */
export function baseContentType(contentType: string | undefined | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

export function contentTypeForKey(key: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(key)?.[1]?.toLowerCase();
  return (ext && EXT_CONTENT_TYPES[ext]) || 'application/octet-stream';
}

/** Encodes each path segment (keys are already restricted to URL-safe characters). */
export const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

/** keyForUrl() helper for URLs of the form `<base>/<key>`. */
export function keyUnderBase(base: string, url: string): string | undefined {
  const prefix = `${base.replace(/\/+$/, '')}/`;
  if (!url.startsWith(prefix)) return undefined;
  let key: string;
  try {
    key = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
  } catch {
    return undefined;
  }
  return isValidKey(key) ? key : undefined;
}

/** In-memory storage for tests. URLs point at the API's media route. */
export class MemoryStorage implements AudioStorage {
  readonly name = 'memory';
  readonly objects = new Map<string, StoredObject>();
  constructor(private servedBaseUrl: string) {}

  async put(key: string, bytes: Uint8Array, contentType: string) {
    assertValidKey(key);
    this.objects.set(key, { bytes: new Uint8Array(bytes), contentType });
    return `${this.servedBaseUrl.replace(/\/+$/, '')}/${encodeKey(key)}`;
  }
  async get(key: string) {
    const o = this.objects.get(key);
    return o && { bytes: new Uint8Array(o.bytes), contentType: o.contentType };
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
  keyForUrl(url: string) {
    return keyUnderBase(this.servedBaseUrl, url);
  }
}
