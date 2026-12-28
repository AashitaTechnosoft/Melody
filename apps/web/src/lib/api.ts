/**
 * Typed client for the SongMate API (apps/api). One place for the base URL, the bearer
 * token, JSON handling and the `{ error: { code, message, details? } }` error shape.
 *
 * Every call runs in the browser: the token lives in localStorage. Without an account this
 * browser gets a guest of its own (POST /api/auth/guest) on its first call, so the app works
 * without signing in and nobody else sees what the guest makes. Servers without private guests
 * (404 there) use one shared guest user instead.
 */
import type {
  CatalogHit,
  CatalogImportResult,
  CreateSongInput,
  Dedication,
  DedicationPerson,
  Exercise,
  Generation,
  Genre,
  Idea,
  LineTimeFix,
  MidiData,
  MakePhotoVideoInput,
  Mood,
  Part,
  Photo,
  PhotoVideo,
  PhotoVideoPlan,
  ReciteVoice,
  Tribute,
  SongPicturesResult,
  WriteFromPhotosInput,
  WriteFromPhotosResult,
  PitchSample,
  ProgressPoint,
  SaveShayariInput,
  SectionKind,
  Shayari,
  ShayariText,
  SingChoice,
  Song,
  SongTune,
  PersonReading,
  ReadPersonResult,
  ReadThoughtInput,
  ReadThoughtResult,
  SuggestLyricsInput,
  SuggestLyricsResult,
  TidyLyricsResult,
  SuggestShayariInput,
  SuggestShayariResult,
  Take,
  ToolId,
  ToolRun,
  ToolSource,
  ToolStatus,
  ToolUpload,
  VoiceProfile,
  VoiceType,
} from "@songmate/shared";
import type { AppKey } from "@songmate/shared";
import { currentLang, hasWord, tr } from "./words";

/** Unset: the API on this computer in development, this site's own /api in production builds. */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:8787")).replace(/\/+$/, "");

// ---------- errors ----------

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    /** HTTP status, or 0 when the server couldn't be reached. */
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ApiErrorDetail[],
    /** Seconds from the Retry-After header (503 ai_busy). */
    readonly retryAfterSec?: number,
    /** `details` when the server sent an object rather than a list (409 `import_running`: `{ jobId }`). */
    readonly info?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** True when no response came back (server down, offline, CORS). */
  get unreachable() {
    return this.status === 0;
  }
}

export const UNREACHABLE_MESSAGE = "Can't reach the Melody server. Check your connection and try again.";

/** A user-facing sentence for any error thrown by the client (or anything else). */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.unreachable) return tr("errors", "unreachable");
    // ai_refused messages are written for users: show them exactly as sent.
    if (err.code === "ai_refused") return err.message;
    const first = err.details?.[0]?.message;
    // In English the server's own sentence (it can be more exact); otherwise ours for this code, if we have one.
    const translate = currentLang() !== "en" && hasWord("errors", err.code);
    // A wrong MPIN says how many tries are left (in `details`), worded for the language on screen.
    const left = err.info?.triesLeft;
    const ours = !translate
      ? null
      : err.code === "pin_invalid" && typeof left === "number"
        ? tr("errors", "pinWrongLeft", { left })
        : tr("errors", err.code as AppKey<"errors">);
    const base = ours ?? (err.code === "validation_error" && first ? first : err.message);
    if (err.retryAfterSec) return tr("errors", "retryIn", { message: base, seconds: err.retryAfterSec });
    return base;
  }
  if (err instanceof Error && err.message) return err.message;
  return tr("errors", "generic");
}

export const isApiError = (err: unknown, code?: string): err is ApiError =>
  err instanceof ApiError && (code == null || err.code === code);

/** 402 from POST /api/songs/draft: a free user has no song credits left today. */
export const isOutOfCredits = (err: unknown): err is ApiError => isApiError(err, "out_of_credits");

/** A fresh key for the Idempotency-Key header. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

// ---------- token ----------

const TOKEN_KEY = "songmate:token";
const tokenListeners = new Set<() => void>();
const otherTabListeners = new Set<() => void>();
/** Used instead of localStorage when it's blocked (private mode): the token then lives in this tab only. */
let memoryToken: string | null = null;
let storageBlocked = false;
/** The token this tab last acted on, to notice a sign-in or sign-out in another tab. */
let seenToken: string | null | undefined;
let watching = false;

/** Read from localStorage every time, so all open tabs always use the same account. */
export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  let token = memoryToken;
  if (!storageBlocked) {
    try {
      token = window.localStorage.getItem(TOKEN_KEY);
    } catch {
      storageBlocked = true;
    }
  }
  if (seenToken === undefined) seenToken = token;
  return token;
}

export function setToken(token: string | null) {
  memoryToken = token;
  seenToken = token;
  if (!storageBlocked) {
    try {
      if (token) window.localStorage.setItem(TOKEN_KEY, token);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      storageBlocked = true;
    }
  }
  for (const l of tokenListeners) l();
}

/** Another tab changed the account: tell everyone here. Safe to call at any time. */
function checkOtherTabs() {
  const before = seenToken;
  const token = getToken();
  if (before === undefined || token === before) return;
  seenToken = token;
  for (const l of otherTabListeners) l();
  for (const l of tokenListeners) l();
}

function watchOtherTabs() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  getToken(); // remember the account this tab starts with
  // A null key means storage was cleared.
  window.addEventListener("storage", (e) => {
    if (e.key === TOKEN_KEY || e.key === null) checkOtherTabs();
  });
  // Phones pause background tabs and can drop storage events: check again on return.
  window.addEventListener("pageshow", checkOtherTabs);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkOtherTabs();
  });
}

export function subscribeToken(listener: () => void) {
  watchOtherTabs();
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

/** Called when another tab signs in or out (not for changes made in this tab). */
export function onAccountChangedElsewhere(listener: () => void) {
  watchOtherTabs();
  otherTabListeners.add(listener);
}

// ---------- this browser's guest ----------

/** This browser's guest session, kept apart so signing out of an account goes back to it. */
const GUEST_KEY = "songmate:guest";
let guestMemory: string | null = null;

export function getGuestToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(GUEST_KEY);
  } catch {
    return guestMemory;
  }
}

export function setGuestToken(token: string | null) {
  guestMemory = token;
  try {
    if (token) window.localStorage.setItem(GUEST_KEY, token);
    else window.localStorage.removeItem(GUEST_KEY);
  } catch {
    // Private mode / blocked storage: this tab only.
  }
}

/** The token when it is an account's (not this browser's guest): what account-only features go by. */
export function accountToken(): string | null {
  const token = getToken();
  return token && token !== getGuestToken() ? token : null;
}

let guestStarting: Promise<void> | null = null;
/** False once the server says it has no private guest accounts (one shared guest instead). */
let privateGuests = true;

/** Makes sure there is a session: this browser's guest again, or a new guest the first time. Parallel requests share one. */
function ensureSession(): Promise<void> {
  if (getToken() || typeof window === "undefined") return Promise.resolve();
  const guest = getGuestToken();
  if (guest) {
    setToken(guest);
    return Promise.resolve();
  }
  if (!privateGuests) return Promise.resolve();
  guestStarting ??= request<AuthResponse>("POST", "/api/auth/guest", undefined, { auth: false })
    .then(
      (r) => {
        setGuestToken(r.token);
        // Signed in meanwhile: keep that session.
        if (!getToken()) setToken(r.token);
      },
      (err) => {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
        privateGuests = false;
      },
    )
    .finally(() => {
      guestStarting = null;
    });
  return guestStarting;
}

/** Called when a request with a token gets 401 (expired / revoked session). Set by the session module. */
let onUnauthorized: ((token: string) => void) | null = null;
export function setUnauthorizedHandler(fn: ((token: string) => void) | null) {
  onUnauthorized = fn;
}

// ---------- request ----------

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const FALLBACK_MESSAGE: Record<number, string> = {
  400: "Some of that didn't look right. Please check and try again.",
  401: "Please sign in again.",
  402: "You're out of song credits.",
  403: "You don't have access to that.",
  404: "We couldn't find that.",
  409: "That changed in the meantime. Refresh and try again.",
  413: "That's too much data to send at once.",
  429: "Too many requests. Wait a moment and try again.",
  500: "The server hit a problem. Please try again.",
  502: "The server hit a problem. Please try again.",
  503: "The server is busy right now. Please try again shortly.",
};

interface RequestOptions {
  signal?: AbortSignal;
  /** false: no token. "ifAny": the token this browser has, without making a guest first. Default: a guest is made if needed. */
  auth?: boolean | "ifAny";
  headers?: Record<string, string>;
}

/** Sends a request; throws an ApiError unless the answer is a good one. */
async function send(method: Method, path: string, body?: unknown, opts: RequestOptions = {}): Promise<Response> {
  if (opts.auth === undefined || opts.auth === true) await ensureSession();
  const token = opts.auth === false ? null : getToken();
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  // A Blob (take audio) goes up as the raw body with its own type; everything else is JSON.
  const raw = typeof Blob !== "undefined" && body instanceof Blob;
  if (body !== undefined) headers["Content-Type"] = raw ? body.type || "application/octet-stream" : "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      signal: opts.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "network_error", UNREACHABLE_MESSAGE);
  }

  if (!res.ok) throw await failure(res, token);
  return res;
}

async function readJson(res: Response): Promise<unknown> {
  let data: unknown = null;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  return data;
}

/** 401 codes that mean the session is gone (anything else: the sign-in attempt itself failed). */
const SESSION_ENDED = new Set(["invalid_token", "sign_in_required", "http_401"]);

async function failure(res: Response, token: string | null): Promise<ApiError> {
  const e = ((await readJson(res)) as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  const code = typeof e?.code === "string" ? e.code : `http_${res.status}`;
  const message = typeof e?.message === "string" && e.message ? e.message : (FALLBACK_MESSAGE[res.status] ?? "Something went wrong. Please try again.");
  const details = Array.isArray(e?.details) ? (e.details as ApiErrorDetail[]) : undefined;
  const info = e?.details && typeof e.details === "object" && !details ? (e.details as Record<string, unknown>) : undefined;
  const ra = res.headers.get("Retry-After");
  const retryAfterSec = ra && /^\d+$/.test(ra.trim()) ? Number(ra) : undefined;
  // The handler checks the token is still the current one: a late answer must not drop a newer session.
  // Only for an ended session: a Google token or passkey that didn't work says nothing about this one.
  if (res.status === 401 && token && onUnauthorized && SESSION_ENDED.has(code)) onUnauthorized(token);
  return new ApiError(res.status, code, message, details, retryAfterSec, info);
}

async function request<T>(method: Method, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const res = await send(method, path, body, opts);
  return (res.status === 204 ? undefined : await readJson(res)) as T;
}

// ---------- types not in @songmate/shared ----------

export interface ApiUser {
  id: string;
  email: string | null;
  displayName: string;
  plan: "free" | "pro";
  songCredits: number;
  streakDays: number;
  isGuest: boolean;
}

/** Plan and credits: `billing` on GET /api/me, GET /api/billing, and `details` of a 402 `out_of_credits`. */
export interface BillingInfo {
  plan: "free" | "pro";
  /**
   * False while everything is free (the server's BILLING_ENABLED is off): hide credit counts, plan
   * badges and upgrade prompts. Missing on servers that predate the flag: treat as false.
   */
  enabled?: boolean;
  /** Credits left now (after today's free top-up). Pro doesn't spend them. */
  songCredits: number;
  /** Pro: new songs cost no credits. */
  unlimited: boolean;
  /** Credits one new song costs on this plan (0 on Pro). */
  songCost: number;
  /** Whether creating a song (POST /api/songs/draft) is allowed right now. */
  canCreateSong: boolean;
  /** Free credits are topped up to this many every day. */
  dailyFreeCredits: number;
  /** Next top-up, ISO (00:00 UTC). */
  creditsResetAt: string;
}

export interface MeResponse {
  user: ApiUser;
  voiceProfile: VoiceProfile | null;
  /** Missing only on servers older than billing. */
  billing?: BillingInfo;
}

export interface AuthResponse {
  token: string;
  user: ApiUser;
  /** Sign-ups: this browser's guest became the account (it keeps its songs). */
  guestKept?: boolean;
  /** Email code: true when this sign-in made a new account. */
  created?: boolean;
  /** Email code: this session may set an MPIN now (for 30 minutes). */
  setPin?: boolean;
}

/** What the sign-in page can offer (GET /api/auth-options). */
export interface AuthOptions {
  google: { clientId: string } | null;
  passkeys: boolean;
  /** Sign in with a 6-digit code sent by email. Missing on older servers: treat as false. */
  emailCode?: boolean;
  /** Each of these only when the server has its keys. */
  apple?: { clientId: string };
  discord?: { clientId: string };
  facebook?: { clientId: string };
  microsoft?: { clientId: string };
  /** Sign in with a 6-digit code sent by SMS. */
  phone?: boolean;
}

/** POST /api/auth/email/start: where the code went and how long it works. */
export interface EmailCodeSent {
  sentTo: string;
  expiresInMinutes: number;
}

/** A WebAuthn ceremony started by the server: its options go to the browser, the id comes back with the answer. */
export interface PasskeyChallenge<O> {
  challengeId: string;
  options: O;
}

export interface PasskeyInfo {
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export type JobStatus = "queued" | "running" | "done" | "failed";
export type JobStep = "downloading" | "waiting_for_gpu" | "composing" | "recording_voices" | "splitting_parts" | "converting_voice" | "done";

export interface JobView {
  id: string;
  songId: string;
  status: JobStatus;
  progress: number;
  step: JobStep;
  error?: string;
  song?: Song;
}

export interface AudioVariant {
  transpose: number;
  tempo: number;
  audio: Pick<NonNullable<Song["audio"]>, "instrumental" | "maleVocal" | "femaleVocal">;
}

export interface GenerateResponse {
  jobId: string;
  status: JobStatus;
  existing: boolean;
}

export interface VoiceAnalysis {
  lowestMidi: number;
  highestMidi: number;
  comfortLowMidi: number;
  comfortHighMidi: number;
  voiceType: VoiceType;
  stability: number;
  rangeSemitones: number;
  notes: { lowest: string; highest: string; comfortLow: string; comfortHigh: string };
  heldNotes: number;
  voicedMs: number;
  profile: VoiceProfile;
}

export interface CreateTakeInput {
  songId: string;
  choice: SingChoice;
  transpose: number;
  /** Song timeline: ms from song start, before tempo changes. */
  samples: PitchSample[];
  durationMs?: number;
  voiceProfile?: VoiceProfile;
  audioUrl?: string;
}

/** Style → mood → the URL of a short sung sample. Styles and moods without one are left out. */
export type StyleSamples = Partial<Record<Genre, Partial<Record<Mood, string>>>>;

export type SongUpdate = Partial<Pick<Song, "title" | "key" | "bpm" | "mood" | "genre" | "language" | "isDuet" | "coverGradient" | "lyricsLocked">> & {
  lines?: { section: SectionKind; text: string; part: Song["lines"][number]["part"] }[];
};

/** PUT /api/ideas/:id. `baseUpdatedAt`: the version last synced, null when the server never had the idea. */
export type SaveIdeaInput = Omit<Idea, "id"> & { baseUpdatedAt: string | null };

export type VoiceProfileInput = Omit<VoiceProfile, "userId" | "updatedAt"> & Partial<Pick<VoiceProfile, "userId" | "updatedAt">>;

/** An AI singer to choose from. */
export interface AiVoiceChoice {
  id: string;
  name: string;
  description: string;
  url: string;
}

export interface ToolsInfo {
  tools: ToolStatus[];
  voices: AiVoiceChoice[];
  /** Whether stems can be split in 4 parts. */
  fourStems: boolean;
}

export type AudioFormat = "mp3" | "wav" | "flac";

/** Lists that hide archived items unless asked: `include` = everything, `only` = just the archived. */
export type ArchivedFilter = "include" | "only";

/** GET /api/history: what was asked of the AI and what it gave, newest first (100 a page). */
export interface HistoryQuery {
  kind?: Generation["kind"];
  archived?: ArchivedFilter;
  /** `createdAt` of the last generation already shown: the next page starts after it. */
  before?: string;
}

const enc = encodeURIComponent;

/** A file the server stores (photos, videos): its URL may be a path on the API, so it is made whole. */
export const mediaUrl = (url: string) => new URL(url, `${API_URL || (typeof window === "undefined" ? "http://localhost" : window.location.origin)}/`).href;
const withMediaUrl = (p: Photo): Photo => ({ ...p, url: mediaUrl(p.url) });
const withVideoUrl = (v: PhotoVideo): PhotoVideo => (v.url ? { ...v, url: mediaUrl(v.url) } : v);
const outputPath = (runId: string, output: string) => `/api/tools/runs/${enc(runId)}/outputs/${enc(output)}`;

/** PUT /api/dedications/:id */
export interface SaveDedicationInput {
  person: DedicationPerson;
  photoIds: string[];
  tribute: Tribute | null;
  songId?: string | null;
  credit: { show: boolean; creator: string };
}

// ---------- endpoints ----------

export const api = {
  // auth
  /** Sent as this browser's guest (made first if needed), which becomes the new account with its songs and takes. */
  authOptions: () => request<AuthOptions>("GET", "/api/auth-options", undefined, { auth: false }),
  /** Google's ID token. Sent with this browser's guest, if any, so a new account keeps what the guest made. */
  google: (credential: string) => request<AuthResponse>("POST", "/api/auth/google", { credential }, { auth: "ifAny" }),
  apple: (input: { idToken: string; name?: string }) => request<AuthResponse>("POST", "/api/auth/apple", input, { auth: "ifAny" }),
  /** Discord, Facebook, Microsoft: the code they sent the person back with. */
  oauth: (input: { provider: "discord" | "facebook" | "microsoft"; code: string; redirectUri: string; codeVerifier?: string }) =>
    request<AuthResponse>("POST", "/api/auth/oauth", input, { auth: "ifAny" }),
  phoneStart: (phone: string) => request<EmailCodeSent>("POST", "/api/auth/phone/start", { phone }, { auth: false }),
  phoneVerify: (input: { phone: string; code: string }) => request<AuthResponse>("POST", "/api/auth/phone/verify", input, { auth: "ifAny" }),
  /** Emails a 6-digit code. Works for new and existing people alike. */
  emailStart: (email: string) => request<EmailCodeSent>("POST", "/api/auth/email/start", { email }, { auth: false }),
  /** Signs in (or makes the account) with the emailed code. Sent with this browser's guest, if any, so a new account keeps its songs. */
  emailVerify: (input: { email: string; code: string; displayName?: string }) =>
    request<AuthResponse>("POST", "/api/auth/email/verify", input, { auth: "ifAny" }),
  /** Whether this email signs in with its MPIN or gets a code. */
  emailMethod: (email: string) => request<{ method: "pin" | "code" }>("POST", "/api/auth/email/method", { email }, { auth: false }),
  /** Signs in with email and MPIN. 401 pin_invalid (tries left in the message and in details.triesLeft), 423 pin_locked. */
  pinLogin: (input: { email: string; pin: string }) => request<AuthResponse>("POST", "/api/auth/pin/login", input, { auth: "ifAny" }),
  /** Sets the MPIN: only right after an email-code sign-in (403 pin_setup_expired otherwise). */
  setPin: (pin: string) => request<void>("POST", "/api/auth/pin", { pin }),
  /** Signed out: a new account (email optional). Signed in: a passkey for this account. */
  passkeyRegisterOptions: <O>(input: { email?: string; displayName?: string }) =>
    request<PasskeyChallenge<O>>("POST", "/api/auth/passkey/register/options", input, { auth: "ifAny" }),
  /** A new account's session, or `{ added: true }` when the passkey went to the signed-in account. */
  passkeyRegisterVerify: (challengeId: string, response: unknown) =>
    request<AuthResponse | { added: true }>("POST", "/api/auth/passkey/register/verify", { challengeId, response }, { auth: "ifAny" }),
  passkeyLoginOptions: <O>() => request<PasskeyChallenge<O>>("POST", "/api/auth/passkey/login/options", {}, { auth: false }),
  passkeyLoginVerify: (challengeId: string, response: unknown) =>
    request<AuthResponse>("POST", "/api/auth/passkey/login/verify", { challengeId, response }, { auth: false }),
  passkeys: () => request<PasskeyInfo[]>("GET", "/api/profile/passkeys"),
  deletePasskey: (id: string) => request<void>("DELETE", `/api/profile/passkeys/${encodeURIComponent(id)}`),
  logout: () => request<void>("POST", "/api/auth/logout"),
  me: () => request<MeResponse>("GET", "/api/me"),
  billing: () => request<BillingInfo>("GET", "/api/billing"),

  // catalog (existing songs for karaoke; 503 `catalog_unavailable` when the server has it off)
  catalogStatus: () => request<{ search: boolean }>("GET", "/api/catalog"),
  searchCatalog: (q: string, signal?: AbortSignal) => request<CatalogHit[]>("GET", `/api/catalog/search?q=${enc(q)}`, undefined, { signal }),
  /** Starts (or returns) the import. Poll `getJob(jobId)`; the song is `generating` until done. */
  importCatalogSong: (videoId: string) => request<CatalogImportResult>("POST", "/api/catalog/songs", { videoId }),
  /**
   * Fetches a ready catalog song again in place (fresh lyrics, times and audio; same id). It stays
   * `ready` with its old lines until the job is done. 409 `import_running` (`info.jobId`) while one runs.
   */
  reimportCatalogSong: (songId: string) => request<CatalogImportResult>("POST", `/api/catalog/songs/${enc(songId)}/reimport`),

  // songs
  /** What a thought means and the mood and style that suit it, before anything is written. Free; nothing is stored. */
  readThought: (input: ReadThoughtInput, signal?: AbortSignal): Promise<ReadThoughtResult["reading"]> =>
    request<ReadThoughtResult>("POST", "/api/thought/read", input, { signal }).then((r) => r.reading),
  /** 2–5 lyric suggestions for a thought (free: only creating the song costs a credit). */
  suggestLyrics: (input: SuggestLyricsInput, signal?: AbortSignal): Promise<SuggestLyricsResult> =>
    request<SuggestLyricsResult>("POST", "/api/songs/suggest", input, { signal }),
  /** The person's own lyrics in lines and sections, their words kept (the AI helps only with messy ones). Nothing is stored. */
  tidyLyrics: (input: { text: string; isDuet: boolean }, signal?: AbortSignal): Promise<TidyLyricsResult> =>
    request<TidyLyricsResult>("POST", "/api/lyrics/tidy", input, { signal }),
  /** Speech (raw audio body) to text, in the language that was spoken. `script`: how Hindi / Urdu is written (default Devanagari). Nothing is stored. */
  transcribe: (audio: Blob, signal?: AbortSignal, script?: "devanagari" | "urdu" | "auto"): Promise<string> =>
    request<{ text: string }>("POST", `/api/transcribe${script ? `?script=${script}` : ""}`, audio, { signal }).then((r) => r.text),
  /** Samples to listen to while choosing a style. The server sends paths on itself. */
  styleSamples: () =>
    request<{ samples: StyleSamples }>("GET", "/api/style-samples").then((r) => {
      const out: StyleSamples = {};
      for (const [genre, moods] of Object.entries(r.samples) as [Genre, Partial<Record<Mood, string>>][])
        out[genre] = Object.fromEntries(Object.entries(moods).map(([mood, path]) => [mood, new URL(path, `${API_URL}/`).href]));
      return out;
    }),
  /** Archived songs are left out unless `archived` says otherwise. */
  listSongs: (archived?: ArchivedFilter) => request<Song[]>("GET", archived ? `/api/songs?archived=${archived}` : "/api/songs"),
  getSong: (id: string) => request<Song>("GET", `/api/songs/${enc(id)}`),
  /**
   * Creates a song (spends 1 credit on the free plan; 402 `out_of_credits` when none are left).
   * Sent with an Idempotency-Key so a retry can't create or pay for a second song: pass the same key
   * when the user retries the same request. A dropped connection is retried once here with the same key.
   */
  draftSong: async (input: CreateSongInput & { voiceProfile?: VoiceProfile; generationId?: string }, opts: { idempotencyKey?: string; signal?: AbortSignal } = {}) => {
    const key = opts.idempotencyKey ?? newIdempotencyKey();
    const send = () => request<Song>("POST", "/api/songs/draft", input, { signal: opts.signal, headers: { "Idempotency-Key": key } });
    try {
      return await send();
    } catch (err) {
      if (err instanceof ApiError && err.unreachable && !opts.signal?.aborted) return send();
      throw err;
    }
  },
  updateSong: (id: string, patch: SongUpdate) => request<Song>("PUT", `/api/songs/${enc(id)}`, patch),
  deleteSong: (id: string) => request<void>("DELETE", `/api/songs/${enc(id)}`),
  /** Who sings each line of a song from search, in line order (PUT /api/songs/:id/parts). 403 `sign_in_required` for the old shared guest. */
  setSongParts: (id: string, parts: Part[]) => request<Song>("PUT", `/api/songs/${enc(id)}/parts`, { parts }),
  /**
   * New times for some lines (PUT /api/songs/:id/line-times): the studio's Fix timing. Without words, the server moves
   * the stored ones with the line. 400 when lines would overlap or leave the song; 403 `sign_in_required` for the old shared guest.
   */
  setLineTimes: (id: string, lines: LineTimeFix[]) => request<Song>("PUT", `/api/songs/${enc(id)}/line-times`, { lines }),
  /** Hides the song from the lists (or brings it back). Nothing is deleted. */
  archiveSong: (id: string, archived: boolean) => request<Song>("PUT", `/api/songs/${enc(id)}/archive`, { archived }),
  /** The lyric picture's design (the web app's own shape; the server only keeps it). null clears it. */
  saveSongPicture: (id: string, picture: Record<string, unknown> | null) => request<Song>("PUT", `/api/songs/${enc(id)}/picture`, { picture }),
  regenerateSection: (id: string, section: SectionKind, instruction?: string) =>
    request<Song>("POST", `/api/songs/${enc(id)}/regenerate-section`, instruction ? { section, instruction } : { section }),
  /** `alternative`: after a song's first music, another tune is made in the background (see `songTunes`). */
  generate: (id: string, opts: { alternative?: boolean } = {}) =>
    request<GenerateResponse>("POST", `/api/songs/${enc(id)}/generate`, opts.alternative ? { alternative: true } : undefined),
  /** The song's other tunes, newest first: alternatives and what it played before. */
  songTunes: (id: string) => request<{ tunes: SongTune[] }>("GET", `/api/songs/${enc(id)}/tunes`).then((r) => r.tunes),
  /** The song plays that tune from now on; the one it played joins the others. 409 `song_not_ready` for a draft. */
  useTune: (id: string, tuneId: string) => request<Song>("POST", `/api/songs/${enc(id)}/tunes/${enc(tuneId)}/use`),
  /** The generated stems at another key / speed (rendered on first request, which can take ~20 s). */
  audioVariant: (id: string, transpose: number, tempo: number, signal?: AbortSignal) =>
    request<AudioVariant>("POST", `/api/songs/${enc(id)}/audio/variant`, { transpose, tempo }, { signal }),
  getJob: (jobId: string, signal?: AbortSignal) => request<JobView>("GET", `/api/jobs/${enc(jobId)}`, undefined, { signal }),

  // photos added to an idea (403 `sign_in_required` for the old shared guest)
  /** A picture (raw JPEG, PNG or WebP body). The AI's description of it comes back with it ("" when there is none). */
  /** `takenAt`: the date the camera wrote in the original file (the scaled copy sent has none). */
  uploadPhoto: (image: Blob, opts: { signal?: AbortSignal; takenAt?: string } = {}) =>
    request<Photo>("POST", `/api/photos${opts.takenAt ? `?takenAt=${encodeURIComponent(opts.takenAt)}` : ""}`, image, { signal: opts.signal }).then(withMediaUrl),
  listPhotos: () => request<Photo[]>("GET", "/api/photos").then((list) => list.map(withMediaUrl)),
  /** The description the person edited; "" leaves the photo out of the idea's words. */
  updatePhoto: (id: string, description: string) => request<Photo>("PATCH", `/api/photos/${enc(id)}`, { description }).then(withMediaUrl),
  deletePhoto: (id: string) => request<void>("DELETE", `/api/photos/${enc(id)}`),
  /** The AI looks at the photos and writes the idea for a song or a shayari ("" when they show nothing it can use). */
  writeFromPhotos: (input: WriteFromPhotosInput, signal?: AbortSignal) => request<WriteFromPhotosResult>("POST", "/api/photos/write", input, { signal }),
  /** The photo behind a song's lyrics: one of `song.photos.list`, or null for none. */
  setSongBackground: (songId: string, background: string | null) => request<Song>("PUT", `/api/songs/${enc(songId)}/photos`, { background }),
  /** Photos added to a song after it was made, for its video (at most PHOTO_LIMITS.videoMax in all). */
  addSongPhotos: (songId: string, photoIds: string[]) => request<Song>("POST", `/api/songs/${enc(songId)}/photos`, { photoIds }),
  /** Takes a photo off a song (and from behind its lyrics); the photo stays among the person's photos. */
  removeSongPhoto: (songId: string, photoId: string) => request<Song>("DELETE", `/api/songs/${enc(songId)}/photos/${enc(photoId)}`),
  /** Pictures made from the song's lyrics and added to its photos (painted by an image model, or drawn from the AI's design). Takes up to a minute. */
  songPictures: (songId: string, count?: number) =>
    request<SongPicturesResult>("POST", `/api/songs/${enc(songId)}/pictures`, count ? { count } : {}),
  /** Starts a 9:16 video of the photos (1–8), with the song's music when it is ready. Poll `getPhotoVideo`. */
  makePhotoVideo: (input: MakePhotoVideoInput) => request<PhotoVideo>("POST", "/api/photo-videos", input).then(withVideoUrl),
  /** What `makePhotoVideo` would make with the same body: which photo shows when, on which part of the song. 404/405 on servers without it. */
  planPhotoVideo: (input: MakePhotoVideoInput, signal?: AbortSignal) => request<PhotoVideoPlan>("POST", "/api/photo-videos/plan", input, { signal }),
  /** A photo as the video's touch-up would show it (JPEG, longer side at most 900). Sent with the token, so shown through an object URL. */
  photoTouchUp: (id: string, signal?: AbortSignal): Promise<Blob> =>
    send("GET", `/api/photos/${enc(id)}/touch-up`, undefined, { signal, headers: { Accept: "image/jpeg" } }).then((r) => r.blob()),
  getPhotoVideo: (id: string, signal?: AbortSignal) => request<PhotoVideo>("GET", `/api/photo-videos/${enc(id)}`, undefined, { signal }).then(withVideoUrl),
  // dedications ("For someone")
  /** Name, relation, occasion and so on, read from what was written about them (POST /api/dedications/read). */
  readPerson: (details: string, signal?: AbortSignal): Promise<PersonReading> =>
    request<ReadPersonResult>("POST", "/api/dedications/read", { details }, { signal }).then((r) => r.reading),
  /** Two takes of the shayari for this person (POST /api/dedications/tribute). */
  suggestTribute: (body: { person: DedicationPerson; photoIds: string[]; count?: number }, signal?: AbortSignal) =>
    request<{ takes: Tribute[] }>("POST", "/api/dedications/tribute", body, { signal }),
  listDedications: () => request<Dedication[]>("GET", "/api/dedications"),
  getDedication: (id: string) => request<Dedication>("GET", `/api/dedications/${enc(id)}`),
  /** Creates or replaces it (the client makes the id). Changed spoken words drop the stored recitation on the server. */
  saveDedication: (id: string, body: SaveDedicationInput) => request<Dedication>("PUT", `/api/dedications/${enc(id)}`, body),
  /** Speaks the shayari (takes a while). 409 `tribute_changed` when it was edited meanwhile. */
  reciteDedication: (id: string, voice: ReciteVoice) => request<Dedication>("POST", `/api/dedications/${enc(id)}/recite`, { voice }),
  /** Starts the video (202). Poll `getPhotoVideo`. */
  makeDedicationVideo: (id: string, body: { frame?: "fill" | "framed"; font?: "sans" | "serif" } = {}) =>
    request<PhotoVideo>("POST", `/api/dedications/${enc(id)}/video`, body).then(withVideoUrl),
  /** Newest first; only the song's with `songId`. */
  listPhotoVideos: (songId?: string) =>
    request<PhotoVideo[]>("GET", songId ? `/api/photo-videos?songId=${enc(songId)}` : "/api/photo-videos").then((list) => list.map(withVideoUrl)),
  deletePhotoVideo: (id: string) => request<void>("DELETE", `/api/photo-videos/${enc(id)}`),

  // ideas (signed-in users only: 403 `sign_in_required`)
  listIdeas: () => request<Idea[]>("GET", "/api/ideas"),
  /** 409 `idea_changed` when the server has another version than `baseUpdatedAt`. */
  saveIdea: (id: string, input: SaveIdeaInput) => request<Idea>("PUT", `/api/ideas/${enc(id)}`, input),
  deleteIdea: (id: string) => request<void>("DELETE", `/api/ideas/${enc(id)}`),

  // shayari (saving needs a guest of this browser or an account: 403 `sign_in_required` for the old shared guest)
  /** Takes on a thought (3 unless `count` says otherwise). Nothing is stored. */
  suggestShayari: (input: SuggestShayariInput, signal?: AbortSignal): Promise<ShayariText[]> =>
    request<SuggestShayariResult>("POST", "/api/shayari/suggest", input, { signal }).then((r) => r.suggestions),
  /** Archived shayari are left out unless `archived` says otherwise. */
  listShayari: (archived?: ArchivedFilter) => request<Shayari[]>("GET", archived ? `/api/shayari?archived=${archived}` : "/api/shayari"),
  getShayari: (id: string) => request<Shayari>("GET", `/api/shayari/${enc(id)}`),
  /** Creates or replaces the whole shayari; the id is made here (a UUID). 413 `design_too_large` over 16 KB of design. */
  saveShayari: (id: string, input: SaveShayariInput) => request<Shayari>("PUT", `/api/shayari/${enc(id)}`, input),
  deleteShayari: (id: string) => request<void>("DELETE", `/api/shayari/${enc(id)}`),
  /** Hides the shayari from the lists (or brings it back). Nothing is deleted. */
  archiveShayari: (id: string, archived: boolean) => request<Shayari>("PUT", `/api/shayari/${enc(id)}/archive`, { archived }),

  // history: every suggestion asked for (lyrics and shayari), with what came back
  /** Newest first, 100 a page; archived ones only with `archived`. 403 `sign_in_required` for the old shared guest. */
  listHistory: (q: HistoryQuery = {}) => {
    const params = new URLSearchParams();
    if (q.kind) params.set("kind", q.kind);
    if (q.archived) params.set("archived", q.archived);
    if (q.before) params.set("before", q.before);
    const qs = params.toString();
    return request<{ generations: Generation[] }>("GET", `/api/history${qs ? `?${qs}` : ""}`).then((r) => r.generations);
  },
  archiveGeneration: (id: string, archived: boolean) => request<Generation>("PUT", `/api/history/${enc(id)}/archive`, { archived }),

  // push notifications (503 `push_unavailable` where the server has none; 403 `sign_in_required` for the shared guest)
  pushKey: () => request<{ publicKey: string }>("GET", "/api/push/key"),
  /** Saves this browser for the account's notifications (PushSubscription.toJSON()). */
  savePushSubscription: (sub: PushSubscriptionJSON) => request<void>("POST", "/api/push/subscriptions", sub),
  deletePushSubscription: (endpoint: string) => request<void>("DELETE", "/api/push/subscriptions", { endpoint }),
  /** Sends a test notification to all of the account's browsers; `sent` is how many took it. */
  testPush: () => request<{ sent: number }>("POST", "/api/push/test"),

  // voice
  analyzeVoice: (samples: PitchSample[]) => request<VoiceAnalysis>("POST", "/api/voice/analyze", { samples }),
  saveVoiceProfile: (profile: VoiceProfileInput) => request<VoiceProfile>("PUT", "/api/profile/voice", profile),
  /**
   * The voice test's recording (raw audio body), used as the reference for "in my voice" songs. Save the
   * profile first (409 `no_voice_profile`). Returns the profile with its new `consentAudioUrl`.
   */
  uploadConsentAudio: (audio: Blob) => request<VoiceProfile>("PUT", "/api/profile/voice/consent-audio", audio),
  deleteVoiceProfile: () => request<void>("DELETE", "/api/profile/voice"),

  // takes
  createTake: (input: CreateTakeInput) => request<Take>("POST", "/api/takes", input),
  listTakes: (songId?: string) => request<Take[]>("GET", songId ? `/api/takes?songId=${enc(songId)}` : "/api/takes"),
  getTake: (id: string) => request<Take>("GET", `/api/takes/${enc(id)}`),
  /** Raw audio body (e.g. a MediaRecorder blob, audio/webm). Returns the take with its new `audioUrl`. */
  uploadTakeAudio: (id: string, audio: Blob) => request<Take>("PUT", `/api/takes/${enc(id)}/audio`, audio),

  // studio tools (runs work in the background: poll `getToolRun`)
  toolsInfo: () =>
    request<ToolsInfo>("GET", "/api/tools").then((r) => ({ ...r, voices: r.voices.map((v) => ({ ...v, url: new URL(v.url, `${API_URL}/`).href })) })),
  /** A recording to work on (raw audio body). 403 `sign_in_required` for guests. */
  uploadToolAudio: (audio: Blob, name: string) => request<ToolUpload>("POST", `/api/tools/uploads?name=${enc(name)}`, audio),
  listToolRuns: () => request<{ runs: ToolRun[] }>("GET", "/api/tools/runs").then((r) => r.runs),
  getToolRun: (id: string) => request<ToolRun>("GET", `/api/tools/runs/${enc(id)}`),
  startTool: (tool: ToolId, source: ToolSource, params: Record<string, unknown>) => request<ToolRun>("POST", "/api/tools/runs", { tool, source, params }),
  deleteToolRun: (id: string) => request<void>("DELETE", `/api/tools/runs/${enc(id)}`),
  /** A result as a file; without a format, as it is stored. */
  downloadToolOutput: (runId: string, output: string, format?: AudioFormat): Promise<Blob> =>
    send("GET", `${outputPath(runId, output)}/download${format ? `?format=${format}` : ""}`).then((r) => r.blob()),
  getToolNotes: (runId: string, output: string) => request<MidiData>("GET", `${outputPath(runId, output)}/notes`),
  saveToolNotes: (runId: string, output: string, data: MidiData) => request<ToolRun>("PUT", `${outputPath(runId, output)}/notes`, data),

  // coach + progress
  getPlan: (refresh = false) => request<Exercise[]>("GET", refresh ? "/api/coach/plan?refresh=1" : "/api/coach/plan"),
  setExerciseDone: (id: string, done: boolean) => request<Exercise>("PATCH", `/api/exercises/${enc(id)}`, { done }),
  progress: (days = 14) => request<ProgressPoint[]>("GET", `/api/progress?days=${days}`),
};
