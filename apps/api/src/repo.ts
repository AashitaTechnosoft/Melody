import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sameHash, SESSION_DAYS } from './auth.ts';
import type { ArchivedFilter, Dedication, Exercise, Generation, GenerationKind, Idea, LyricLine, Photo, PhotoVideo, Shayari, Song, SongPhotos, Take, ToolRun, VoiceProfile } from './shared.ts';
import type { Job } from './jobs.ts';
import { effectiveCredits, OutOfCreditsError, songCost } from './billing.ts';

/** Requests without a bearer token act as this shared user (see db/migrations/0001_init.sql). */
export const GUEST_USER_ID = '00000000-0000-0000-0000-000000000000';

export interface User {
  id: string;
  email: string | null;
  displayName: string;
  plan: 'free' | 'pro';
  /** Stored balance; see `creditsDay`. Responses show billing.ts effectiveCredits() instead. */
  songCredits: number;
  /** UTC day (YYYY-MM-DD) the stored balance belongs to; older balances get the daily top-up. Internal: not sent to clients. */
  creditsDay: string;
  /** Days in a row with a take or a finished exercise, worked out when the user is read. */
  streakDays: number;
  isGuest: boolean;
}

/** Result of Repo.createDraftSong. */
export type DraftSongResult =
  | { status: 'created'; song: Song }
  /** The idempotency key was used before: nothing was saved or spent. `songId` is null if that song was deleted since. */
  | { status: 'replayed'; songId: string | null };

export interface UserWithSecret extends User {
  passwordHash: string | null;
}

/** A take plus the transpose it was sung at (not part of the shared Take type, but stored). */
export type StoredTake = Take & { transpose?: number };

/** Result of Repo.saveIdea. On a conflict nothing was saved; `current` is what is stored (null: deleted). */
export type SaveIdeaResult = { status: 'saved'; idea: Idea } | { status: 'conflict'; current: Idea | null };

/**
 * What saving `next` over `stored` does: `write` it, keep it (a `repeat` of a save that already
 * arrived), or refuse it because the idea changed since the client last synced it.
 */
export function checkIdeaSave(stored: Idea | null, next: Idea, base: string | null): 'write' | 'repeat' | 'conflict' {
  if (!stored) return base === null ? 'write' : 'conflict';
  if (stored.updatedAt === next.updatedAt && stored.songId === next.songId && isDeepStrictEqual(stored.form, next.form)) return 'repeat';
  return stored.updatedAt === base ? 'write' : 'conflict';
}

/** Whether a row with this archived flag belongs in a list asked for with `filter`. */
export function keepArchived(filter: ArchivedFilter, archived: boolean | undefined): boolean {
  return filter === 'include' || (filter === 'only') === Boolean(archived);
}

/** A shayari with the fields added later filled in (stored before they existed). */
export function withShayariDefaults(s: Shayari): Shayari {
  return { ...s, highlights: s.highlights ?? [], status: s.status ?? 'final', archived: s.archived ?? false };
}

/** Repo.listGenerations options. */
export interface GenerationQuery {
  kind?: GenerationKind;
  archived: ArchivedFilter;
  /** Only those made before this time (ISO). */
  before?: string;
  limit: number;
}

/** A tool run and who it belongs to. */
export type StoredToolRun = ToolRun & { userId: string };

/** A photo video and who it belongs to. */
export type StoredPhotoVideo = PhotoVideo & { userId: string };

/** A browser that gets push messages: what PushManager.subscribe() gave it. */
export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** The most browsers one user gets push messages on; the ones not seen for longest go first. */
export const MAX_PUSH_SUBSCRIPTIONS = 10;

/** Who someone is at a sign-in provider (apple, discord, facebook, microsoft), or `phone` and the number. */
export interface Identity {
  provider: string;
  subject: string;
}

/** A new account: a password, a Google id, another identity, a passkey (saved after), or more than one. */
export interface NewAccount {
  /** None (null or left out) for an account that signs in with a passkey only. */
  email?: string | null;
  passwordHash: string | null;
  displayName: string;
  googleSub?: string;
  identity?: Identity;
}

/** A WebAuthn credential (passkey) of an account. */
export interface Passkey {
  /** The credential id, base64url. */
  id: string;
  userId: string;
  /** COSE-encoded public key. */
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

/** A passkey ceremony in progress (one use, a few minutes). */
export interface AuthChallenge {
  id: string;
  challenge: string;
  purpose: 'register' | 'login';
  /** Adding a passkey to this account. */
  userId?: string;
  /** Making a new account with a passkey. */
  email?: string;
  displayName?: string;
  expiresAt: Date;
}

export class EmailTakenError extends Error {
  constructor() {
    super('An account with this email already exists.');
  }
}

/** The song already has a job that is queued or running. */
export class ActiveJobError extends Error {
  constructor(songId: string) {
    super(`Song ${songId} already has a running job.`);
  }
}

/** The job was already done or failed (e.g. given up as stuck), so it can't be changed any more. */
export class JobFinishedError extends Error {
  constructor(id: string) {
    super(`Job ${id} has already finished.`);
  }
}

/** The server's day (YYYY-MM-DD) for a moment, like the ones in /api/progress and the coach plan. */
export const practiceDay = (d: Date) => d.toLocaleDateString('en-CA');

/** Days practised in a row up to `today`. Not having practised yet today doesn't end the streak. */
export function streakOf(days: Iterable<string>, today: string): number {
  const practised = new Set(days);
  const before = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
  let day = practised.has(today) ? today : before(today);
  let n = 0;
  for (; practised.has(day); day = before(day)) n++;
  return n;
}

/** Sessions end this long after they were last used. */
export const sessionExpiry = () => new Date(Date.now() + SESSION_DAYS * 86_400_000);

/**
 * Storage boundary. Every user-owned read and write is scoped by userId; the only unscoped
 * reads are `getSongById` (mock audio, job runner) and jobs, which carry their own userId.
 * Implementations: MemoryRepo (tests, no DATABASE_URL) and PgRepo (src/db/pg-repo.ts).
 */
/** What belongs to a tune's music, so a song can go back to it. */
export type TuneData = Pick<Song, 'lines' | 'bpm' | 'key' | 'durationMs' | 'isDuet' | 'genre' | 'blendGenres' | 'rhythm' | 'light' | 'instruments' | 'ownVoice' | 'styleText'> & { audio: NonNullable<Song['audio']> };

export interface StoredTune {
  id: string;
  songId: string;
  status: 'making' | 'ready' | 'failed';
  /** Null unless ready. */
  data: TuneData | null;
  createdAt: string;
  /** While it is made: when its server last said so. */
  updatedAt: string;
}

export interface Repo {
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<UserWithSecret | undefined>;
  /** Throws EmailTakenError when the email is already registered (case-insensitive). */
  createUser(input: NewAccount): Promise<User>;
  /** A new guest of its own (one per device; GUEST_USER_ID is the old shared one). */
  createGuest(): Promise<User>;
  /**
   * Turns a device's guest into a full account, keeping its id and everything it made, and ends its
   * guest sessions. Undefined when `userId` is not such a guest. Throws EmailTakenError like createUser.
   */
  upgradeGuest(userId: string, input: NewAccount): Promise<User | undefined>;
  /** The account that signs in with this Google id. */
  getUserByGoogleSub(sub: string): Promise<User | undefined>;
  /** Lets the account sign in with Google from now on. */
  linkGoogle(userId: string, sub: string): Promise<void>;
  /** The account that signs in with this identity (NewAccount.identity). */
  getUserByIdentity(identity: Identity): Promise<User | undefined>;
  /** Lets the account sign in that way from now on. */
  linkIdentity(userId: string, identity: Identity): Promise<void>;
  /** Whether the account can sign in with such an identity (not only with a passkey, email or Google). */
  hasIdentity(userId: string): Promise<boolean>;
  /** Removes the account's password and ends all its sessions: whoever set that password can't get in any more. */
  dropPassword(userId: string): Promise<void>;
  savePasskey(passkey: Omit<Passkey, 'createdAt' | 'lastUsedAt'>): Promise<void>;
  getPasskey(id: string): Promise<Passkey | undefined>;
  listPasskeys(userId: string): Promise<Passkey[]>;
  /** Notes a sign-in with the passkey and the authenticator's new counter. */
  usedPasskey(id: string, counter: number): Promise<void>;
  /** False when the user has no such passkey. */
  deletePasskey(userId: string, id: string): Promise<boolean>;
  saveChallenge(challenge: AuthChallenge): Promise<void>;
  /** The challenge, removed so it can't be used twice; undefined when unknown or expired. */
  takeChallenge(id: string): Promise<AuthChallenge | undefined>;
  /** Keeps a sign-in code sent to `email` (only its hash), replacing the email's earlier one. */
  saveEmailCode(email: string, codeHash: string, expiresAt: Date): Promise<void>;
  /**
   * True when `codeHash` is the email's code and it hasn't expired; the code is then used up. A wrong
   * code counts a try, and after `maxTries` wrong ones the code is gone, as it is once expired.
   */
  useEmailCode(email: string, codeHash: string, maxTries: number): Promise<boolean>;
  /** Notes that the user made a request now (guests unseen for long get deleted). */
  touchUser(userId: string): Promise<void>;
  /** Device guests (never GUEST_USER_ID) last seen before `before`, oldest first. */
  staleGuests(before: Date, limit: number): Promise<string[]>;
  /** Deletes the user and, by cascade, all their rows. Stored audio is the caller's to remove (accounts.ts). */
  deleteUser(userId: string): Promise<void>;
  /** Deletes expired sessions, and some private guests nobody can sign in as any more. Returns how many guests. */
  deleteExpiredGuests(): Promise<number>;
  /** Adds one to a counter that starts over `windowMs` after its first use. Returns the new count. */
  countUse(key: string, windowMs: number): Promise<number>;
  countSongs(userId: string): Promise<number>;
  countTakes(userId: string): Promise<number>;
  createSession(tokenHash: string, userId: string, expiresAt: Date): Promise<void>;
  /** The session's user id, if the session exists and has not expired. Using a session keeps it going. */
  userIdForSession(tokenHash: string): Promise<string | undefined>;
  deleteSession(tokenHash: string): Promise<void>;
  /** The user's MPIN hash and wrong tries in a row; undefined when they have no MPIN. */
  getPin(userId: string): Promise<{ hash: string; failures: number } | undefined>;
  /** Sets the MPIN hash and starts the wrong tries over. */
  setPin(userId: string, hash: string): Promise<void>;
  /**
   * Counts one MPIN try before it is checked, in one step so tries sent at once can't all slip in
   * under the limit. Returns the hash and the count with this try, or undefined when there is no
   * MPIN or `max` tries are already used.
   */
  takePinTry(userId: string, max: number): Promise<{ hash: string; failures: number } | undefined>;
  resetPinFailures(userId: string): Promise<void>;
  /** Lets this session set an MPIN until `until` (after an email-code sign-in). */
  allowPinSetup(tokenHash: string, until: Date): Promise<void>;
  /** Until when this session may set an MPIN; undefined for no such session or never. */
  pinSetupUntil(tokenHash: string): Promise<Date | undefined>;
  /** Changes the plan. No endpoint calls this yet: it is the hook for the payment webhook (PLAN.md week 4). */
  setPlan(userId: string, plan: User['plan']): Promise<User | undefined>;

  getVoiceProfile(userId: string): Promise<VoiceProfile | undefined>;
  /** Upserts the whole profile, consentAudioUrl included (absent = none): callers merge the stored one first. */
  saveVoiceProfile(userId: string, profile: VoiceProfile): Promise<VoiceProfile>;
  deleteVoiceProfile(userId: string): Promise<void>;

  /** Newest first. `archived` defaults to 'include' (every song). */
  listSongs(userId: string, archived?: ArchivedFilter): Promise<Song[]>;
  getSong(userId: string, id: string): Promise<Song | undefined>;
  /** Unscoped: for the job runner and mock audio URLs (which players fetch without a token). */
  getSongById(id: string): Promise<Song | undefined>;
  /** Creates or replaces the song. `archived` and `picture` are only set when it is created: use setSongArchived / setSongPicture. */
  saveSong(userId: string, song: Song): Promise<Song>;
  /**
   * New times, words and notes for some of the song's lines, matched by id; everything else stays. Undefined
   * when the song doesn't exist for this user. The caller checks the times (line-times.ts).
   */
  setLineTimes(userId: string, songId: string, lines: Pick<LyricLine, 'id' | 'startMs' | 'endMs' | 'notes' | 'words'>[]): Promise<Song | undefined>;
  /** Undefined when the song doesn't exist for this user. */
  setSongArchived(userId: string, id: string, archived: boolean): Promise<Song | undefined>;
  /** Undefined when the song doesn't exist for this user. */
  setSongPicture(userId: string, id: string, picture: Record<string, unknown> | null): Promise<Song | undefined>;
  /** Changes the photos of a song made with photos (which one is behind the lyrics). */
  setSongPhotos(userId: string, id: string, photos: SongPhotos): Promise<Song | undefined>;
  /** False when the song doesn't exist for this user. Its takes and jobs go with it. */
  deleteSong(userId: string, id: string): Promise<boolean>;
  /**
   * Saves a newly drafted song and pays for it in one atomic step: after the daily top-up for `day`,
   * the free plan spends one credit and Pro none; a credit_events row ties the charge to the song.
   * Throws OutOfCreditsError (nothing saved) when the balance is too low. When this user already used
   * `idempotencyKey`, nothing is saved or spent and the earlier song id comes back.
   */
  createDraftSong(userId: string, song: Song, opts: { day: string; idempotencyKey?: string }): Promise<DraftSongResult>;
  /** The song an earlier draft with this Idempotency-Key created (undefined: key unused; songId null: song deleted). */
  songForIdempotencyKey(userId: string, key: string): Promise<{ songId: string | null } | undefined>;

  listTakes(userId: string, filter?: { songId?: string; limit?: number }): Promise<StoredTake[]>;
  getTake(userId: string, id: string): Promise<StoredTake | undefined>;
  saveTake(userId: string, take: StoredTake): Promise<StoredTake>;

  /** Newest change first. */
  listIdeas(userId: string): Promise<Idea[]>;
  /** Saves an idea if it is unchanged since `base`, the updatedAt the client last synced (null: never). The first createdAt stays. */
  saveIdea(userId: string, idea: Idea, base: string | null): Promise<SaveIdeaResult>;
  deleteIdea(userId: string, id: string): Promise<void>;

  /** Newest change first. `archived` defaults to 'include' (every shayari). */
  listShayari(userId: string, archived?: ArchivedFilter): Promise<Shayari[]>;
  getShayari(userId: string, id: string): Promise<Shayari | undefined>;
  /** Creates or replaces it. The first createdAt stays; updatedAt is the time of this save. */
  saveShayari(userId: string, shayari: Shayari): Promise<Shayari>;
  deleteShayari(userId: string, id: string): Promise<void>;
  /** Changes only the archived flag (updatedAt stays). Undefined when it doesn't exist for this user. */
  setShayariArchived(userId: string, id: string, archived: boolean): Promise<Shayari | undefined>;

  /** Newest change first. */
  /** A song's other tunes (tunes.ts), newest first. */
  listTunes(userId: string, songId: string): Promise<StoredTune[]>;
  /** False when the song is gone, or has one being made and this is another. */
  addTune(userId: string, tune: StoredTune): Promise<boolean>;
  /** Its status, data and updatedAt; false when it is gone. */
  updateTune(userId: string, tune: StoredTune): Promise<boolean>;
  deleteTune(userId: string, id: string): Promise<void>;

  listDedications(userId: string): Promise<Dedication[]>;
  getDedication(userId: string, id: string): Promise<Dedication | undefined>;
  /** Creates or replaces it, as given (createdAt and updatedAt included). */
  saveDedication(userId: string, d: Dedication): Promise<void>;
  /** Atomic read-modify-write: `change` gets the stored row (or undefined) and returns the row to save (undefined: save nothing). It is synchronous and may throw. */
  updateDedication(userId: string, id: string, change: (d: Dedication | undefined) => Dedication | undefined): Promise<Dedication | undefined>;
  /** False when it doesn't exist for this user. */
  deleteDedication(userId: string, id: string): Promise<boolean>;

  addGeneration(userId: string, generation: Generation): Promise<void>;
  /** Newest first. */
  listGenerations(userId: string, query: GenerationQuery): Promise<Generation[]>;
  /** Undefined when it doesn't exist for this user. */
  setGenerationArchived(userId: string, id: string, archived: boolean): Promise<Generation | undefined>;
  /** Links a generation to the song made from it, if it has none yet. Unknown ids are ignored. */
  linkGenerationSong(userId: string, id: string, songId: string): Promise<void>;

  /** The plan for a day (YYYY-MM-DD), in order. */
  listExercises(userId: string, date: string): Promise<Exercise[]>;
  /** Replaces the day's plan. */
  replaceExercises(userId: string, date: string, exercises: Exercise[]): Promise<Exercise[]>;
  setExerciseDone(userId: string, id: string, done: boolean): Promise<Exercise | undefined>;

  getJob(id: string): Promise<Job | undefined>;
  /** Throws ActiveJobError for a new job when the song already has one, JobFinishedError when the job is done or failed. */
  saveJob(job: Job): Promise<Job>;
  /**
   * Ends the song's job if nothing has been written to it for `idleMs` (done if its song is ready, else failed), and gives a song left `generating`
   * with no running job its status back (`ready` if it has audio, else `draft`).
   */
  recoverStuckSong(songId: string, idleMs: number, error: string): Promise<void>;
  /** The running/queued job for a song, if any. */
  activeJobForSong(songId: string): Promise<Job | undefined>;

  /** Newest first. */
  listToolRuns(userId: string, limit?: number): Promise<StoredToolRun[]>;
  getToolRun(userId: string, id: string): Promise<StoredToolRun | undefined>;
  createToolRun(run: StoredToolRun): Promise<void>;
  /** False when the run was deleted meanwhile; it is not made again. */
  updateToolRun(run: StoredToolRun): Promise<boolean>;
  deleteToolRun(userId: string, id: string): Promise<void>;

  /** The user's photos, newest first. */
  listPhotos(userId: string, limit?: number): Promise<Photo[]>;
  /** The user's photos with these ids, in the order asked; missing ones and other people's are left out. */
  getPhotos(userId: string, ids: string[]): Promise<Photo[]>;
  savePhoto(userId: string, photo: Photo): Promise<void>;
  /** Undefined when the user has no such photo. */
  setPhotoDescription(userId: string, id: string, description: string): Promise<Photo | undefined>;
  /** False when the user has no such photo. */
  deletePhoto(userId: string, id: string): Promise<boolean>;
  countPhotos(userId: string): Promise<number>;
  /** Whether one of the user's songs was made with this photo (Song.photos). */
  photoInSong(userId: string, id: string): Promise<boolean>;

  /** Newest first. */
  listPhotoVideos(userId: string, limit?: number): Promise<StoredPhotoVideo[]>;
  getPhotoVideo(userId: string, id: string): Promise<StoredPhotoVideo | undefined>;
  createPhotoVideo(video: StoredPhotoVideo): Promise<void>;
  /** False when the video was deleted meanwhile; it is not made again. */
  updatePhotoVideo(video: StoredPhotoVideo): Promise<boolean>;
  deletePhotoVideo(userId: string, id: string): Promise<void>;

  /** Saves a browser for push messages. Its endpoint moves to this user if someone else had it (a new sign-in there). */
  savePushSubscription(userId: string, sub: PushSubscriptionRecord): Promise<void>;
  /** The user's browsers, most recently saved first. */
  listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  /** Removes a browser. With `userId`, only if it is that user's. */
  deletePushSubscription(endpoint: string, userId?: string): Promise<void>;

  /** A setting the server made for itself; undefined when there is none. */
  getSetting(name: string): Promise<unknown>;
  /** Stores `value` unless the setting exists already, and returns what is stored (so two servers starting at once agree). */
  initSetting(name: string, value: unknown): Promise<unknown>;
}

const clone = <T>(v: T): T => structuredClone(v);
const newestFirst = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt);

/** In-memory Repo for tests and for running without Postgres. Resets on restart. */
export class MemoryRepo implements Repo {
  private users = new Map<string, UserWithSecret>();
  private seen = new Map<string, Date>();
  private googleSubs = new Map<string, string>();
  /** "provider subject" → user id. */
  private identities = new Map<string, string>();
  private passkeys = new Map<string, Passkey>();
  private challenges = new Map<string, AuthChallenge>();
  private emailCodes = new Map<string, { codeHash: string; expiresAt: Date; tries: number }>();
  private sessions = new Map<string, { userId: string; expiresAt: Date; pinSetupUntil?: Date }>();
  private pins = new Map<string, { hash: string; failures: number }>();
  private voice = new Map<string, VoiceProfile>();
  private songs = new Map<string, { userId: string; song: Song }>();
  private takes = new Map<string, { userId: string; take: StoredTake }>();
  private ideas = new Map<string, Map<string, Idea>>();
  private shayari = new Map<string, Map<string, Shayari>>();
  private dedications = new Map<string, Map<string, Dedication>>();
  /** Newest last. */
  private tunes: { userId: string; tune: StoredTune }[] = [];
  private generations = new Map<string, Map<string, Generation>>();
  private exercises = new Map<string, { userId: string; date: string; ex: Exercise }[]>();
  private jobs = new Map<string, Job>();
  private toolRuns = new Map<string, StoredToolRun>();
  private photos = new Map<string, Photo & { userId: string }>();
  private photoVideos = new Map<string, StoredPhotoVideo>();
  private push = new Map<string, PushSubscriptionRecord & { userId: string; updatedAt: number }>();
  private settings = new Map<string, unknown>();
  private creditEvents: { userId: string; songId: string | null; delta: number; idempotencyKey?: string; createdAt: string }[] = [];

  constructor(seed: { songs?: Song[]; takes?: Take[] } = {}, private now: () => Date = () => new Date()) {
    this.users.set(GUEST_USER_ID, {
      id: GUEST_USER_ID,
      email: null,
      passwordHash: null,
      displayName: 'Guest',
      plan: 'free',
      songCredits: 3,
      creditsDay: this.now().toISOString().slice(0, 10),
      streakDays: 0,
      isGuest: true,
    });
    for (const s of seed.songs ?? []) this.songs.set(s.id, { userId: GUEST_USER_ID, song: clone(s) });
    for (const t of seed.takes ?? []) this.takes.set(t.id, { userId: GUEST_USER_ID, take: clone(t) });
  }

  private withStreak(u: UserWithSecret): UserWithSecret {
    const days = [...this.takes.values()].filter((r) => r.userId === u.id).map((r) => practiceDay(new Date(r.take.createdAt)));
    for (const r of [...this.exercises.values()].flat()) if (r.userId === u.id && r.ex.done) days.push(r.date);
    return clone({ ...u, streakDays: streakOf(days, practiceDay(this.now())) });
  }
  private publicUser(u: UserWithSecret): User {
    const { passwordHash: _, ...rest } = this.withStreak(u);
    return rest;
  }

  async getUser(id: string) {
    const u = this.users.get(id);
    return u && this.publicUser(u);
  }
  async getUserByEmail(email: string) {
    const e = email.toLowerCase();
    const u = [...this.users.values()].find((u) => u.email?.toLowerCase() === e);
    return u && this.withStreak(u);
  }
  async createUser({ googleSub, identity, ...input }: NewAccount) {
    if (input.email && (await this.getUserByEmail(input.email))) throw new EmailTakenError();
    const u: UserWithSecret = {
      id: randomUUID(),
      plan: 'free',
      songCredits: 3,
      creditsDay: this.now().toISOString().slice(0, 10),
      streakDays: 0,
      isGuest: false,
      ...input,
      email: input.email ?? null,
    };
    this.users.set(u.id, u);
    if (googleSub) this.googleSubs.set(googleSub, u.id);
    if (identity) await this.linkIdentity(u.id, identity);
    return this.publicUser(u);
  }
  async createGuest() {
    const u: UserWithSecret = {
      id: randomUUID(),
      email: null,
      passwordHash: null,
      displayName: 'Guest',
      plan: 'free',
      songCredits: 3,
      creditsDay: this.now().toISOString().slice(0, 10),
      streakDays: 0,
      isGuest: true,
    };
    this.users.set(u.id, u);
    this.seen.set(u.id, this.now());
    return this.publicUser(u);
  }
  async upgradeGuest(userId: string, { googleSub, identity, ...input }: NewAccount) {
    const u = this.users.get(userId);
    if (!u?.isGuest || userId === GUEST_USER_ID) return undefined;
    if (input.email && (await this.getUserByEmail(input.email))) throw new EmailTakenError();
    Object.assign(u, input, { email: input.email ?? null, isGuest: false });
    if (googleSub) this.googleSubs.set(googleSub, userId);
    if (identity) await this.linkIdentity(userId, identity);
    for (const [k, s] of this.sessions) if (s.userId === userId) this.sessions.delete(k);
    return this.publicUser(u);
  }
  async getUserByGoogleSub(sub: string) {
    const id = this.googleSubs.get(sub);
    return id ? this.getUser(id) : undefined;
  }
  async linkGoogle(userId: string, sub: string) {
    for (const [k, v] of this.googleSubs) if (v === userId) this.googleSubs.delete(k);
    this.googleSubs.set(sub, userId);
  }
  async getUserByIdentity({ provider, subject }: Identity) {
    const id = this.identities.get(`${provider} ${subject}`);
    return id ? this.getUser(id) : undefined;
  }
  async linkIdentity(userId: string, { provider, subject }: Identity) {
    const key = `${provider} ${subject}`;
    if (!this.identities.has(key)) this.identities.set(key, userId);
  }
  async hasIdentity(userId: string) {
    return [...this.identities.values()].includes(userId);
  }
  async dropPassword(userId: string) {
    const u = this.users.get(userId);
    if (u) u.passwordHash = null;
    for (const [k, s] of this.sessions) if (s.userId === userId) this.sessions.delete(k);
  }
  async savePasskey(p: Omit<Passkey, 'createdAt' | 'lastUsedAt'>) {
    this.passkeys.set(p.id, { ...p, publicKey: new Uint8Array(p.publicKey), transports: [...p.transports], createdAt: this.now().toISOString(), lastUsedAt: null });
  }
  async getPasskey(id: string) {
    const p = this.passkeys.get(id);
    return p && { ...p, publicKey: new Uint8Array(p.publicKey), transports: [...p.transports] };
  }
  async listPasskeys(userId: string) {
    return [...this.passkeys.values()].filter((p) => p.userId === userId).map((p) => ({ ...p, publicKey: new Uint8Array(p.publicKey), transports: [...p.transports] }));
  }
  async usedPasskey(id: string, counter: number) {
    const p = this.passkeys.get(id);
    if (p) Object.assign(p, { counter, lastUsedAt: this.now().toISOString() });
  }
  async deletePasskey(userId: string, id: string) {
    if (this.passkeys.get(id)?.userId !== userId) return false;
    return this.passkeys.delete(id);
  }
  async saveChallenge(c: AuthChallenge) {
    this.challenges.set(c.id, { ...c });
  }
  async takeChallenge(id: string) {
    const c = this.challenges.get(id);
    this.challenges.delete(id);
    return c && c.expiresAt > new Date() ? c : undefined;
  }
  async saveEmailCode(email: string, codeHash: string, expiresAt: Date) {
    this.emailCodes.set(email.toLowerCase(), { codeHash, expiresAt, tries: 0 });
  }
  async useEmailCode(email: string, codeHash: string, maxTries: number) {
    const key = email.toLowerCase();
    const c = this.emailCodes.get(key);
    if (!c) return false;
    if (c.expiresAt <= this.now()) {
      this.emailCodes.delete(key);
      return false;
    }
    if (sameHash(c.codeHash, codeHash)) {
      this.emailCodes.delete(key);
      return true;
    }
    if (++c.tries >= maxTries) this.emailCodes.delete(key);
    return false;
  }
  async touchUser(userId: string) {
    if (this.users.has(userId)) this.seen.set(userId, this.now());
  }
  async staleGuests(before: Date, limit: number) {
    return [...this.users.values()]
      .filter((u) => u.isGuest && u.id !== GUEST_USER_ID && (this.seen.get(u.id) ?? new Date(0)) < before)
      .sort((a, b) => +(this.seen.get(a.id) ?? 0) - +(this.seen.get(b.id) ?? 0))
      .slice(0, limit)
      .map((u) => u.id);
  }
  async deleteUser(userId: string) {
    this.users.delete(userId);
    this.seen.delete(userId);
    this.pins.delete(userId);
    this.voice.delete(userId);
    this.ideas.delete(userId);
    this.shayari.delete(userId);
    this.dedications.delete(userId);
    this.tunes = this.tunes.filter((t) => t.userId !== userId);
    this.generations.delete(userId);
    this.exercises.delete(userId);
    for (const [k, p] of this.push) if (p.userId === userId) this.push.delete(k);
    for (const [k, v] of this.googleSubs) if (v === userId) this.googleSubs.delete(k);
    for (const [k, v] of this.identities) if (v === userId) this.identities.delete(k);
    for (const [k, p] of this.passkeys) if (p.userId === userId) this.passkeys.delete(k);
    for (const [k, c] of this.challenges) if (c.userId === userId) this.challenges.delete(k);
    for (const m of [this.sessions, this.songs, this.takes, this.toolRuns, this.jobs, this.photos, this.photoVideos] as Map<string, { userId: string }>[])
      for (const [k, v] of m) if (v.userId === userId) m.delete(k);
    this.creditEvents = this.creditEvents.filter((e) => e.userId !== userId);
  }
  async deleteExpiredGuests() {
    const now = new Date();
    for (const [k, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(k);
    const signedIn = new Set([...this.sessions.values()].map((s) => s.userId));
    const gone = [...this.users.values()].filter((u) => u.isGuest && u.id !== GUEST_USER_ID && !signedIn.has(u.id)).map((u) => u.id);
    for (const id of gone) {
      for (const [k, r] of this.songs) if (r.userId === id) await this.deleteSong(id, k);
      await this.deleteUser(id);
    }
    return gone.length;
  }
  private uses = new Map<string, { used: number; expiresAt: number }>();
  async countUse(key: string, windowMs: number) {
    let u = this.uses.get(key);
    if (!u || u.expiresAt <= Date.now()) this.uses.set(key, (u = { used: 0, expiresAt: Date.now() + windowMs }));
    return ++u.used;
  }
  async countSongs(userId: string) {
    return [...this.songs.values()].filter((r) => r.userId === userId).length;
  }
  async countTakes(userId: string) {
    return [...this.takes.values()].filter((r) => r.userId === userId).length;
  }
  async createSession(tokenHash: string, userId: string, expiresAt: Date) {
    this.sessions.set(tokenHash, { userId, expiresAt });
  }
  async userIdForSession(tokenHash: string) {
    const s = this.sessions.get(tokenHash);
    if (!s || s.expiresAt <= new Date()) return undefined;
    // Sliding, never shorter: a guest's session starts out longer (GUEST_SESSION_DAYS).
    const until = sessionExpiry();
    if (until > s.expiresAt) s.expiresAt = until;
    return s.userId;
  }
  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }
  async getPin(userId: string) {
    const p = this.pins.get(userId);
    return p && { ...p };
  }
  async setPin(userId: string, hash: string) {
    this.pins.set(userId, { hash, failures: 0 });
  }
  async takePinTry(userId: string, max: number) {
    const p = this.pins.get(userId);
    if (!p || p.failures >= max) return undefined;
    p.failures++;
    return { ...p };
  }
  async resetPinFailures(userId: string) {
    const p = this.pins.get(userId);
    if (p) p.failures = 0;
  }
  async allowPinSetup(tokenHash: string, until: Date) {
    const s = this.sessions.get(tokenHash);
    if (s) s.pinSetupUntil = until;
  }
  async pinSetupUntil(tokenHash: string) {
    return this.sessions.get(tokenHash)?.pinSetupUntil;
  }
  async setPlan(userId: string, plan: User['plan']) {
    const u = this.users.get(userId);
    if (!u) return undefined;
    u.plan = plan;
    return this.publicUser(u);
  }

  async getVoiceProfile(userId: string) {
    const p = this.voice.get(userId);
    return p && clone(p);
  }
  async saveVoiceProfile(userId: string, profile: VoiceProfile) {
    // Like PgRepo: the profile is stored as given, so a missing consentAudioUrl clears it.
    const { consentAudioUrl, ...rest } = profile;
    const stored: VoiceProfile = { ...rest, ...(consentAudioUrl ? { consentAudioUrl } : {}), userId };
    this.voice.set(userId, clone(stored));
    return clone(stored);
  }
  async deleteVoiceProfile(userId: string) {
    this.voice.delete(userId);
  }

  async listSongs(userId: string, archived: ArchivedFilter = 'include') {
    return [...this.songs.values()]
      .filter((r) => r.userId === userId && keepArchived(archived, r.song.archived))
      .map((r) => clone(r.song))
      .sort(newestFirst);
  }
  async getSong(userId: string, id: string) {
    const r = this.songs.get(id);
    return r && r.userId === userId ? clone(r.song) : undefined;
  }
  async getSongById(id: string) {
    const r = this.songs.get(id);
    return r && clone(r.song);
  }
  async saveSong(userId: string, song: Song) {
    // Like PgRepo: an existing song keeps its archived flag, picture and photos.
    const stored = this.songs.get(song.id);
    const kept = stored?.userId === userId ? stored.song : undefined;
    const saved: Song = { ...song, archived: kept ? kept.archived : (song.archived ?? false), picture: kept ? kept.picture : (song.picture ?? null) };
    const photos = kept ? kept.photos : song.photos;
    if (photos) saved.photos = photos;
    else delete saved.photos;
    this.songs.set(song.id, { userId, song: clone(saved) });
    return clone(saved);
  }
  async setLineTimes(userId: string, songId: string, lines: Pick<LyricLine, 'id' | 'startMs' | 'endMs' | 'notes' | 'words'>[]) {
    const r = this.songs.get(songId);
    if (!r || r.userId !== userId) return undefined;
    const by = new Map(lines.map((l) => [l.id, l]));
    r.song.lines = r.song.lines.map((l) => {
      const f = by.get(l.id);
      if (!f) return l;
      const { words: _old, ...rest } = l;
      return { ...rest, startMs: f.startMs, endMs: f.endMs, notes: clone(f.notes), ...(f.words ? { words: clone(f.words) } : {}) };
    });
    return clone(r.song);
  }
  async setSongArchived(userId: string, id: string, archived: boolean) {
    const r = this.songs.get(id);
    if (!r || r.userId !== userId) return undefined;
    r.song.archived = archived;
    return clone(r.song);
  }
  async setSongPicture(userId: string, id: string, picture: Record<string, unknown> | null) {
    const r = this.songs.get(id);
    if (!r || r.userId !== userId) return undefined;
    r.song.picture = clone(picture);
    return clone(r.song);
  }
  async setSongPhotos(userId: string, id: string, photos: SongPhotos) {
    const r = this.songs.get(id);
    if (!r || r.userId !== userId) return undefined;
    r.song.photos = clone(photos);
    return clone(r.song);
  }
  async deleteSong(userId: string, id: string) {
    const r = this.songs.get(id);
    if (!r || r.userId !== userId) return false;
    this.songs.delete(id);
    this.tunes = this.tunes.filter((t) => t.tune.songId !== id);
    for (const [k, t] of this.takes) if (t.take.songId === id) this.takes.delete(k);
    for (const [k, j] of this.jobs) if (j.songId === id) this.jobs.delete(k);
    for (const e of this.creditEvents) if (e.songId === id) e.songId = null;
    for (const r of this.toolRuns.values()) if (r.songId === id) delete r.songId;
    for (const v of this.photoVideos.values()) if (v.songId === id) v.songId = null;
    return true;
  }
  // No awaits inside: the check, spend and save happen in one turn of the event loop (atomic).
  async createDraftSong(userId: string, song: Song, opts: { day: string; idempotencyKey?: string }): Promise<DraftSongResult> {
    if (opts.idempotencyKey) {
      const prev = this.creditEvents.find((e) => e.userId === userId && e.idempotencyKey === opts.idempotencyKey);
      if (prev) return { status: 'replayed', songId: prev.songId };
    }
    const u = this.users.get(userId);
    if (!u) throw new Error(`User ${userId} not found.`);
    const balance = effectiveCredits(u, opts.day);
    const cost = songCost(u.plan);
    if (balance < cost) throw new OutOfCreditsError();
    u.songCredits = balance - cost;
    if (opts.day > u.creditsDay) u.creditsDay = opts.day;
    this.songs.set(song.id, { userId, song: clone({ ...song, archived: song.archived ?? false, picture: song.picture ?? null }) });
    this.creditEvents.push({ userId, songId: song.id, delta: -cost, idempotencyKey: opts.idempotencyKey, createdAt: new Date().toISOString() });
    return { status: 'created', song: clone(this.songs.get(song.id)!.song) };
  }
  async songForIdempotencyKey(userId: string, key: string) {
    const e = this.creditEvents.find((e) => e.userId === userId && e.idempotencyKey === key);
    return e && { songId: e.songId };
  }

  async listTakes(userId: string, filter: { songId?: string; limit?: number } = {}) {
    const all = [...this.takes.values()]
      .filter((r) => r.userId === userId && (!filter.songId || r.take.songId === filter.songId))
      .map((r) => clone(r.take))
      .sort(newestFirst);
    return filter.limit ? all.slice(0, filter.limit) : all;
  }
  async getTake(userId: string, id: string) {
    const r = this.takes.get(id);
    return r && r.userId === userId ? clone(r.take) : undefined;
  }
  async saveTake(userId: string, take: StoredTake) {
    this.takes.set(take.id, { userId, take: clone(take) });
    return clone(take);
  }

  async listIdeas(userId: string) {
    return [...(this.ideas.get(userId)?.values() ?? [])].map(clone).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async saveIdea(userId: string, idea: Idea, base: string | null): Promise<SaveIdeaResult> {
    const mine = this.ideas.get(userId) ?? new Map<string, Idea>();
    const stored = mine.get(idea.id) ?? null;
    const check = checkIdeaSave(stored, idea, base);
    if (check === 'conflict') return { status: 'conflict', current: clone(stored) };
    if (check === 'write') this.ideas.set(userId, mine.set(idea.id, clone({ ...idea, createdAt: stored?.createdAt ?? idea.createdAt })));
    return { status: 'saved', idea: clone(mine.get(idea.id)!) };
  }
  async deleteIdea(userId: string, id: string) {
    this.ideas.get(userId)?.delete(id);
  }

  async listShayari(userId: string, archived: ArchivedFilter = 'include') {
    return [...(this.shayari.get(userId)?.values() ?? [])]
      .map(withShayariDefaults)
      .filter((s) => keepArchived(archived, s.archived))
      .map(clone)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getShayari(userId: string, id: string) {
    const s = this.shayari.get(userId)?.get(id);
    return s && clone(withShayariDefaults(s));
  }
  async saveShayari(userId: string, shayari: Shayari) {
    const mine = this.shayari.get(userId) ?? new Map<string, Shayari>();
    const stored = mine.get(shayari.id);
    const saved = clone(withShayariDefaults({ ...shayari, createdAt: stored?.createdAt ?? shayari.createdAt }));
    this.shayari.set(userId, mine.set(shayari.id, saved));
    return clone(saved);
  }
  async deleteShayari(userId: string, id: string) {
    this.shayari.get(userId)?.delete(id);
  }
  async setShayariArchived(userId: string, id: string, archived: boolean) {
    const s = this.shayari.get(userId)?.get(id);
    if (!s) return undefined;
    s.archived = archived;
    return clone(withShayariDefaults(s));
  }

  async listTunes(userId: string, songId: string) {
    return this.tunes.filter((t) => t.userId === userId && t.tune.songId === songId).map((t) => clone(t.tune)).reverse();
  }
  async addTune(userId: string, tune: StoredTune) {
    if (this.songs.get(tune.songId)?.userId !== userId) return false;
    if (tune.status === 'making' && this.tunes.some((t) => t.tune.songId === tune.songId && t.tune.status === 'making')) return false;
    this.tunes.push({ userId, tune: clone(tune) });
    return true;
  }
  async updateTune(userId: string, tune: StoredTune) {
    const t = this.tunes.find((x) => x.userId === userId && x.tune.id === tune.id);
    if (!t) return false;
    t.tune = clone(tune);
    return true;
  }
  async deleteTune(userId: string, id: string) {
    this.tunes = this.tunes.filter((t) => t.userId !== userId || t.tune.id !== id);
  }

  async listDedications(userId: string) {
    return [...(this.dedications.get(userId)?.values() ?? [])].map(clone).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getDedication(userId: string, id: string) {
    const d = this.dedications.get(userId)?.get(id);
    return d && clone(d);
  }
  async saveDedication(userId: string, d: Dedication) {
    const mine = this.dedications.get(userId) ?? new Map<string, Dedication>();
    this.dedications.set(userId, mine.set(d.id, clone(d)));
  }
  async updateDedication(userId: string, id: string, change: (d: Dedication | undefined) => Dedication | undefined) {
    // No await between the read and the write: nothing can interleave.
    const stored = this.dedications.get(userId)?.get(id);
    const next = change(stored && clone(stored));
    if (!next) return undefined;
    const mine = this.dedications.get(userId) ?? new Map<string, Dedication>();
    this.dedications.set(userId, mine.set(next.id, clone(next)));
    return clone(next);
  }
  async deleteDedication(userId: string, id: string) {
    return this.dedications.get(userId)?.delete(id) ?? false;
  }

  async addGeneration(userId: string, generation: Generation) {
    const mine = this.generations.get(userId) ?? new Map<string, Generation>();
    this.generations.set(userId, mine.set(generation.id, clone(generation)));
  }
  async listGenerations(userId: string, q: GenerationQuery) {
    return [...(this.generations.get(userId)?.values() ?? [])]
      .filter((g) => (!q.kind || g.kind === q.kind) && keepArchived(q.archived, g.archived) && (!q.before || g.createdAt < q.before))
      .sort(newestFirst)
      .slice(0, q.limit)
      .map(clone);
  }
  async setGenerationArchived(userId: string, id: string, archived: boolean) {
    const g = this.generations.get(userId)?.get(id);
    if (!g) return undefined;
    g.archived = archived;
    return clone(g);
  }
  async linkGenerationSong(userId: string, id: string, songId: string) {
    const g = this.generations.get(userId)?.get(id);
    if (g && g.songId === null) g.songId = songId;
  }

  async listExercises(userId: string, date: string) {
    return (this.exercises.get(`${userId}:${date}`) ?? []).map((r) => clone(r.ex));
  }
  async replaceExercises(userId: string, date: string, exercises: Exercise[]) {
    this.exercises.set(
      `${userId}:${date}`,
      exercises.map((ex) => ({ userId, date, ex: clone({ ...ex, done: ex.done ?? false }) })),
    );
    return this.listExercises(userId, date);
  }
  async setExerciseDone(userId: string, id: string, done: boolean) {
    for (const rows of this.exercises.values()) {
      const r = rows.find((r) => r.userId === userId && r.ex.id === id);
      if (r) {
        r.ex.done = done;
        return clone(r.ex);
      }
    }
    return undefined;
  }

  async getJob(id: string) {
    const j = this.jobs.get(id);
    return j && clone(j);
  }
  async saveJob(job: Job) {
    const active = (j: Job) => j.status === 'queued' || j.status === 'running';
    const old = this.jobs.get(job.id);
    if (old && !active(old)) throw new JobFinishedError(job.id);
    if (!old && active(job) && (await this.activeJobForSong(job.songId))) throw new ActiveJobError(job.songId);
    this.jobs.set(job.id, clone(job));
    return clone(job);
  }
  async recoverStuckSong(songId: string, idleMs: number, error: string) {
    const running = [...this.jobs.values()].filter((j) => j.songId === songId && (j.status === 'queued' || j.status === 'running'));
    const stuck = running.filter((j) => Date.parse(j.updatedAt) < Date.now() - idleMs);
    const song = this.songs.get(songId)?.song;
    for (const j of stuck) Object.assign(j, song?.status === 'ready' ? { status: 'done', step: 'done', progress: 100 } : { status: 'failed', error });
    if (stuck.length === running.length && song?.status === 'generating') song.status = song.audio?.full || song.audio?.instrumental ? 'ready' : 'draft';
  }
  async activeJobForSong(songId: string) {
    const j = [...this.jobs.values()].find((j) => j.songId === songId && (j.status === 'queued' || j.status === 'running'));
    return j && clone(j);
  }

  async listToolRuns(userId: string, limit = 100) {
    return [...this.toolRuns.values()].filter((r) => r.userId === userId).map(clone).sort(newestFirst).slice(0, limit);
  }
  async getToolRun(userId: string, id: string) {
    const r = this.toolRuns.get(id);
    return r && r.userId === userId ? clone(r) : undefined;
  }
  async createToolRun(run: StoredToolRun) {
    this.toolRuns.set(run.id, clone(run));
  }
  async updateToolRun(run: StoredToolRun) {
    if (!this.toolRuns.has(run.id)) return false;
    this.toolRuns.set(run.id, clone(run));
    return true;
  }
  async deleteToolRun(userId: string, id: string) {
    if (this.toolRuns.get(id)?.userId === userId) this.toolRuns.delete(id);
  }

  async listPhotos(userId: string, limit = 100) {
    return [...this.photos.values()]
      .filter((p) => p.userId === userId)
      .sort(newestFirst)
      .slice(0, limit)
      .map(({ userId: _, ...p }) => clone(p));
  }
  async getPhotos(userId: string, ids: string[]) {
    return ids.flatMap((id) => {
      const p = this.photos.get(id);
      if (!p || p.userId !== userId) return [];
      const { userId: _, ...photo } = p;
      return [clone(photo)];
    });
  }
  async savePhoto(userId: string, photo: Photo) {
    this.photos.set(photo.id, clone({ ...photo, userId }));
  }
  async setPhotoDescription(userId: string, id: string, description: string) {
    const p = this.photos.get(id);
    if (!p || p.userId !== userId) return undefined;
    p.description = description;
    const { userId: _, ...photo } = p;
    return clone(photo);
  }
  async deletePhoto(userId: string, id: string) {
    if (this.photos.get(id)?.userId !== userId) return false;
    this.photos.delete(id);
    return true;
  }
  async countPhotos(userId: string) {
    return [...this.photos.values()].filter((p) => p.userId === userId).length;
  }
  async photoInSong(userId: string, id: string) {
    return [...this.songs.values()].some((r) => r.userId === userId && !!r.song.photos?.list.some((p) => p.id === id));
  }

  async listPhotoVideos(userId: string, limit = 100) {
    return [...this.photoVideos.values()].filter((v) => v.userId === userId).map(clone).sort(newestFirst).slice(0, limit);
  }
  async getPhotoVideo(userId: string, id: string) {
    const v = this.photoVideos.get(id);
    return v && v.userId === userId ? clone(v) : undefined;
  }
  async createPhotoVideo(video: StoredPhotoVideo) {
    this.photoVideos.set(video.id, clone(video));
  }
  async updatePhotoVideo(video: StoredPhotoVideo) {
    if (!this.photoVideos.has(video.id)) return false;
    this.photoVideos.set(video.id, clone(video));
    return true;
  }
  async deletePhotoVideo(userId: string, id: string) {
    if (this.photoVideos.get(id)?.userId === userId) this.photoVideos.delete(id);
  }

  private pushClock = 0;
  async savePushSubscription(userId: string, sub: PushSubscriptionRecord) {
    // A counter, not the time: two saves in the same millisecond still keep their order.
    this.push.set(sub.endpoint, { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, userId, updatedAt: ++this.pushClock });
    const mine = [...this.push.values()].filter((p) => p.userId === userId).sort((a, b) => b.updatedAt - a.updatedAt);
    for (const old of mine.slice(MAX_PUSH_SUBSCRIPTIONS)) this.push.delete(old.endpoint);
  }
  async listPushSubscriptions(userId: string) {
    return [...this.push.values()]
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth }));
  }
  async deletePushSubscription(endpoint: string, userId?: string) {
    const p = this.push.get(endpoint);
    if (p && (userId === undefined || p.userId === userId)) this.push.delete(endpoint);
  }

  async getSetting(name: string) {
    return clone(this.settings.get(name));
  }
  async initSetting(name: string, value: unknown) {
    if (!this.settings.has(name)) this.settings.set(name, clone(value));
    return clone(this.settings.get(name));
  }
}
