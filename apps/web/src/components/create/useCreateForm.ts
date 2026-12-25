"use client";

import { useSyncExternalStore } from "react";
import {
  cleanBlendGenres,
  cleanStyleText,
  GENRES,
  GHAZAL_GENRES,
  INSTRUMENTS,
  thoughtLanguage,
  LANGUAGES,
  looksLikeLyrics,
  MOODS,
  newTrack,
  PHOTO_LIMITS,
  RHYTHMS,
  splitInstructions,
  trackText,
  type CreateSongInput,
  type Genre,
  type Idea,
  type IdeaTrack,
  type Instrument,
  type Language,
  type LyricDraftLine,
  type Mood,
  type PasteKind,
  type Photo,
  type Rhythm,
  type SongLyrics,
  type ThoughtReading,
} from "@songmate/shared";
import { newIdempotencyKey } from "@/lib/api";
import { currentId, deleteIdea, getIdea, GUEST_OWNER, localVersion, newId, onlyInMemory, openIdeaId, ownerId, saveIdea, setOpen, subscribe, syncNow } from "@/lib/ideas";
import { cleanLyrics, LIMITS, thoughtsFor } from "@/lib/lyrics";
import { SECTION_LABEL } from "@/lib/songs";
import { parseChosen, parseReading, readingField, withChosen } from "@/lib/thought";

export type CreateStep = "idea" | "pick" | "edit" | "style";

/** What a reading of the thought sets, unless the person picked it: the mood, the style (genre and blend) and the tempo. */
export const AUTO_FIELDS = ["mood", "style", "tempo"] as const;
export type AutoField = (typeof AUTO_FIELDS)[number];
const AUTO_KEYS: Record<AutoField, readonly (keyof CreateForm)[]> = { mood: ["mood"], style: ["genre", "blendGenres"], tempo: ["tempo"] };

/** Which lyrics: the user's own, or the suggestion with this id. */
export type LyricsSource = "own" | (string & {});

export interface Suggestion {
  id: string;
  lyrics: SongLyrics;
  /** The user changed it, so writing afresh keeps it. */
  edited: boolean;
  /** Its entry in History (POST /api/songs/suggest's generationId), so the song made from it is linked there. */
  generationId?: string | null;
}

/** Everything the Create flow collects (port of apps/mobile/lib/state/create_song_form.dart). */
export interface CreateForm {
  step: CreateStep;
  /** The idea box: a thought, or the person's own lyrics (`readAs`). */
  thoughts: string;
  /** How the box is read: "auto" goes by what the text looks like; the user can say which. */
  readAs: "auto" | PasteKind;
  mood: Mood;
  genre: Genre;
  /** More styles mixed in with `genre`, in the order picked (CreateSongInput.blendGenres). */
  blendGenres: Genre[];
  /** The style in the person's own words, as typed (CreateSongInput.styleText). */
  styleText: string;
  language: Language;
  /** The user chose the language, so the idea's text no longer changes it. */
  languagePicked: boolean;
  isDuet: boolean;
  tempo: CreateSongInput["tempo"];
  rhythm: Rhythm;
  light: boolean;
  instruments: Instrument[];
  ownVoice: boolean;
  /** Photos added to the idea (POST /api/photos), in the person's order: what the AI saw in them goes into the lyrics. */
  photos: Photo[];
  /** The one of `photos` behind the lyrics; null: none. */
  backgroundPhotoId: string | null;
  /** What the thought was understood as (POST /api/thought/read); null until it is read. */
  reading: ThoughtReading | null;
  /** The trimmed thought `reading` was made from: a changed thought is read again. */
  readingFor: string | null;
  /** What the person picked themselves, so a reading leaves it alone. */
  chosen: AutoField[];
  /** Null until the first answer. Editing a suggestion changes it here, so it survives going back. */
  suggestions: Suggestion[] | null;
  /** Suggestions that writing afresh replaced, newest first. */
  older: Suggestion[];
  /** The inputs `suggestions` were asked for (suggestKey). */
  askedFor: string | null;
  /** The suggestion in view on the pick step. */
  shown: string | null;
  /** Lyrics typed from scratch, or tidied from the box; null until the user starts. */
  own: SongLyrics | null;
  /** The box text `own` was tidied from (pastedKey), so going back and on again keeps the user's edits. */
  ownFrom: string | null;
  editing: LyricsSource | null;
  /** The lyrics the song will use. */
  picked: LyricsSource | null;
}

export const EMPTY_FORM: CreateForm = {
  step: "idea",
  thoughts: "",
  readAs: "auto",
  mood: "romantic",
  genre: "pop",
  blendGenres: [],
  styleText: "",
  language: "hindi",
  languagePicked: false,
  isDuet: false,
  tempo: "medium",
  rhythm: "auto",
  light: false,
  instruments: [],
  ownVoice: false,
  photos: [],
  backgroundPhotoId: null,
  reading: null,
  readingFor: null,
  chosen: [],
  suggestions: null,
  older: [],
  askedFor: null,
  shown: null,
  own: null,
  ownFrom: null,
  editing: null,
  picked: null,
};

const NO_LYRICS: SongLyrics = { title: "", lines: [] };

/** Whether the box holds a thought or the person's own lyrics. */
export const readsAs = (f: Pick<CreateForm, "thoughts" | "readAs">): PasteKind => (f.readAs !== "auto" ? f.readAs : looksLikeLyrics(f.thoughts) ? "lyrics" : "thought");

/** A thought the AI can write lyrics from: long enough, and not longer than the API takes. */
export const canSuggest = (f: CreateForm) => {
  const n = f.thoughts.trim().length;
  return n >= LIMITS.thoughtsMin && n <= LIMITS.thoughtsMax;
};

/** The box's text was replaced, not typed into: emptied, or a big change that starts differently (a paste over it). */
function replaced(before: string, after: string): boolean {
  const a = before.trim();
  const b = after.trim();
  if (!b) return true;
  return Math.abs(b.length - a.length) > 30 && a.slice(0, 12) !== b.slice(0, 12);
}

/** A new idea text. The song is in the language of the text (Hindi when it can't tell), unless the user chose one. Replaced text is read afresh (idea or lyrics). */
export const withThoughts = (f: CreateForm, thoughts: string): Partial<CreateForm> => ({
  thoughts,
  ...(replaced(f.thoughts, thoughts) ? { readAs: "auto" as const } : {}),
  ...(f.languagePicked ? {} : { language: thoughtLanguage(thoughts) ?? EMPTY_FORM.language }),
});

/** A patch the person made: the mood, style or tempo in it are theirs from now on. */
export const choose = (f: CreateForm, p: Partial<CreateForm>): CreateForm => ({ ...f, ...p, chosen: withChosen(f.chosen, p, AUTO_KEYS) });

/** The reading of `thoughts`, with the mood, style and tempo it suggests where the person picked none. Nothing when the box says something else now. */
export function withReading(f: CreateForm, thoughts: string, reading: ThoughtReading): CreateForm {
  if (f.thoughts.trim() !== thoughts || readsAs(f) !== "thought") return f;
  const mine = (c: AutoField) => f.chosen.includes(c);
  return {
    ...f,
    reading,
    readingFor: thoughts,
    ...(mine("mood") ? {} : { mood: reading.mood }),
    ...(mine("style") ? {} : { genre: reading.genre, blendGenres: cleanBlendGenres(reading.genre, reading.blend) }),
    ...(mine("tempo") ? {} : { tempo: reading.tempo }),
  };
}

/** The photos to send: left out when there are none, so a body without photos stays as it was. */
const photoIdsOf = (f: Pick<CreateForm, "photos">) => (f.photos.length ? { photoIds: f.photos.map((p) => p.id) } : {});

/** The styles mixed in: left out when there are none, so a body with one style stays as it was. */
const blendOf = (f: Pick<CreateForm, "genre" | "blendGenres">) => (cleanBlendGenres(f.genre, f.blendGenres).length ? { blendGenres: cleanBlendGenres(f.genre, f.blendGenres) } : {});

/** The inputs the suggestions depend on. */
export const suggestInput = (f: CreateForm) => ({ thoughts: f.thoughts.trim(), mood: f.mood, genre: f.genre, ...blendOf(f), language: f.language, isDuet: f.isDuet, ...photoIdsOf(f) });
export const suggestKey = (f: CreateForm) => JSON.stringify(suggestInput(f));
/** The suggest request: the inputs, and the reading of the thought (not part of suggestKey: it follows from the thought). */
export const suggestBody = (f: CreateForm) => ({ ...suggestInput(f), ...readingField(f) });

/** What tidied lyrics depend on: the box's text, and duet or solo (who sings each line). */
export const pastedKey = (f: CreateForm) => JSON.stringify([f.thoughts.trim(), f.isDuet]);

export function lyricsOf(f: CreateForm, source: LyricsSource | null): SongLyrics | null {
  if (source === null) return null;
  if (source === "own") return f.own ?? NO_LYRICS;
  return f.suggestions?.find((s) => s.id === source)?.lyrics ?? null;
}

export function withLyrics(f: CreateForm, source: LyricsSource, lyrics: SongLyrics): CreateForm {
  if (source === "own") return { ...f, own: lyrics };
  return { ...f, suggestions: f.suggestions?.map((s) => (s.id === source ? { ...s, lyrics, edited: true } : s)) ?? null };
}

export const isGhazal = (g: Genre) => GHAZAL_GENRES.includes(g);

/** Instructions written in with the box's lyrics ("[COMPOSITION & VOICE INSTRUCTIONS] …"), when the song's own lyrics came from the box. */
export const ownInstructions = (f: Pick<CreateForm, "picked" | "ownFrom" | "thoughts">): string =>
  f.picked === "own" && f.ownFrom !== null ? splitInstructions(f.thoughts).instructions : "";

/** The POST /api/songs/draft body (without the voice profile). Own voice needs a voice recording. */
export function toInput(f: CreateForm, lyrics: SongLyrics, ownVoiceAllowed: boolean): CreateSongInput {
  const clean = cleanLyrics(lyrics, f.isDuet);
  return {
    thoughts: thoughtsFor(f.thoughts, clean),
    mood: f.mood,
    genre: f.genre,
    ...blendOf(f),
    language: f.language,
    isDuet: f.isDuet,
    tempo: f.tempo,
    rhythm: f.rhythm,
    light: f.light,
    lyrics: clean,
    // The person's own words are sung exactly as written (Song.lyricsLocked). Left out otherwise, so other songs send the same body as before.
    ...(f.picked === "own" ? { lyricsLocked: true } : {}),
    // Never sung: read for the music (tempo, voice, names, feeling). Left out when there are none.
    ...(ownInstructions(f) ? { instructions: ownInstructions(f) } : {}),
    // Always in the same order, so the same choices send the same body (and idempotency key).
    instruments: INSTRUMENTS.filter((i) => f.instruments.includes(i)),
    ownVoice: f.ownVoice && ownVoiceAllowed,
    // Left out when blank, so a song without one sends the same body as before.
    ...(cleanStyleText(f.styleText) ? { styleText: cleanStyleText(f.styleText) } : {}),
    ...photoIdsOf(f),
    ...(f.backgroundPhotoId && f.photos.some((p) => p.id === f.backgroundPhotoId) ? { backgroundPhotoId: f.backgroundPhotoId } : {}),
  };
}

/** Nothing is being asked for when a form is picked up again, so it can't wait on the pick step. */
export const settled = (f: CreateForm): CreateForm => (f.step === "pick" && !f.suggestions ? { ...f, step: "idea" } : f);

// ---------- saved ideas ----------
//
// Everything below keeps the form in one place outside React, so it survives leaving the page, and saves it
// (lib/ideas.ts) on every change. What is on screen (the step, the card in view) is only kept for this tab.

type SavedForm = Omit<CreateForm, "step" | "shown" | "editing"> & { draft?: DraftKey };

/** Idempotency-Key for POST /api/songs/draft: one per submitted body, so pressing Create again can't make or pay for a second song. */
interface DraftKey {
  hash: string;
  key: string;
}

const OLDER_MAX = 30;
/** The server takes 256 KB. */
const MAX_BYTES = 240 * 1024;
const VIEW = "songmate:idea-view";

const oneOf = <T extends string>(all: readonly T[], v: unknown, or: T): T => (all.includes(v as T) ? (v as T) : or);
const text = (v: unknown, max = Infinity) => (typeof v === "string" ? v.slice(0, max) : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function parseLyrics(v: unknown): SongLyrics | null {
  const o = obj(v);
  if (!Array.isArray(o.lines)) return null;
  const lines = o.lines.map((l): LyricDraftLine => {
    const x = obj(l);
    return { section: text(x.section) in SECTION_LABEL ? (x.section as LyricDraftLine["section"]) : "verse", text: text(x.text), part: oneOf(["male", "female", "both"], x.part, "both"), ...(x.spoken === true && { spoken: true }) };
  });
  return { title: text(o.title), lines };
}

/** Saved photos: only whole ones, at most PHOTO_LIMITS.perIdea, each once. */
export function parsePhotos(v: unknown): Photo[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v
    .flatMap((p): Photo[] => {
      const o = obj(p);
      const ok = typeof o.id === "string" && typeof o.url === "string" && typeof o.width === "number" && typeof o.height === "number" && !seen.has(o.id);
      if (!ok) return [];
      seen.add(o.id as string);
      return [{ id: o.id as string, url: o.url as string, width: o.width as number, height: o.height as number, description: text(o.description, PHOTO_LIMITS.descriptionMax), createdAt: text(o.createdAt) }];
    })
    .slice(0, PHOTO_LIMITS.perIdea);
}

function parseSuggestions(v: unknown): Suggestion[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((s) => {
    const o = obj(s);
    const lyrics = parseLyrics(o.lyrics);
    return lyrics && typeof o.id === "string" ? [{ id: o.id, lyrics, edited: o.edited === true }] : [];
  });
}

/** A saved form, checked field by field: it may be old, or from another app. */
export function parseForm(raw: Record<string, unknown>): CreateForm {
  const suggestions = parseSuggestions(raw.suggestions);
  const own = parseLyrics(raw.own);
  const picked = typeof raw.picked === "string" ? raw.picked : null;
  const photos = parsePhotos(raw.photos);
  return {
    ...EMPTY_FORM,
    thoughts: text(raw.thoughts, LIMITS.boxMax),
    readAs: oneOf(["auto", "thought", "lyrics"], raw.readAs, "auto"),
    mood: oneOf(MOODS, raw.mood, EMPTY_FORM.mood),
    genre: oneOf(GENRES, raw.genre, EMPTY_FORM.genre),
    blendGenres: Array.isArray(raw.blendGenres) ? cleanBlendGenres(oneOf(GENRES, raw.genre, EMPTY_FORM.genre), raw.blendGenres.filter((g): g is Genre => GENRES.includes(g as Genre))) : [],
    styleText: text(raw.styleText, LIMITS.styleMax),
    language: oneOf(LANGUAGES, raw.language, EMPTY_FORM.language),
    // It was seen with this language, so the text doesn't change it any more.
    languagePicked: true,
    isDuet: raw.isDuet === true,
    tempo: oneOf(["slow", "medium", "fast"], raw.tempo, EMPTY_FORM.tempo),
    rhythm: oneOf(RHYTHMS, raw.rhythm, EMPTY_FORM.rhythm),
    light: raw.light === true,
    instruments: Array.isArray(raw.instruments) ? INSTRUMENTS.filter((i) => (raw.instruments as unknown[]).includes(i)).slice(0, LIMITS.instrumentsMax) : [],
    ownVoice: raw.ownVoice === true,
    photos,
    backgroundPhotoId: typeof raw.backgroundPhotoId === "string" && photos.some((p) => p.id === raw.backgroundPhotoId) ? raw.backgroundPhotoId : null,
    ...readingOfSaved(raw),
    suggestions: suggestions.length ? suggestions : null,
    older: parseSuggestions(raw.older),
    askedFor: typeof raw.askedFor === "string" ? raw.askedFor : null,
    own,
    ownFrom: own && typeof raw.ownFrom === "string" ? raw.ownFrom : null,
    picked: picked === "own" ? (own ? picked : null) : suggestions.some((s) => s.id === picked) ? picked : null,
  };
}

/** A saved reading, and what the person picked. Ideas saved before readings existed keep what isn't the default as picked. */
function readingOfSaved(raw: Record<string, unknown>): Pick<CreateForm, "reading" | "readingFor" | "chosen"> {
  const reading = parseReading(raw.reading);
  const changed = (k: keyof CreateForm) => raw[k] !== undefined && JSON.stringify(raw[k]) !== JSON.stringify(EMPTY_FORM[k]);
  const before = AUTO_FIELDS.filter((c) => AUTO_KEYS[c].some(changed));
  return { reading, readingFor: reading && typeof raw.readingFor === "string" ? raw.readingFor : null, chosen: parseChosen(raw.chosen, AUTO_FIELDS, before) };
}

/** The form as it is now, outside React (after an await, the render's copy may be old). */
export function currentForm(): CreateForm {
  load();
  return form;
}

const typedLyrics = (l: SongLyrics | null) => !!l && (!!l.title.trim() || l.lines.some((x) => x.text.trim()));
const worthSaving = (f: CreateForm) => !!f.thoughts.trim() || f.photos.length > 0 || typedLyrics(f.own) || !!f.suggestions?.length || f.older.length > 0;

/** What is saved of a form. The oldest replaced lyrics go first when it gets too large. */
function toSaved(f: CreateForm): SavedForm {
  const saved: SavedForm & Partial<Pick<CreateForm, "step" | "shown" | "editing">> = { ...f, older: f.older.slice(0, OLDER_MAX), ...(draft ? { draft } : {}) };
  delete saved.step;
  delete saved.shown;
  delete saved.editing;
  const bytes = () => new TextEncoder().encode(JSON.stringify(saved)).length;
  while (saved.older.length && bytes() > MAX_BYTES) saved.older = saved.older.slice(0, -1);
  return saved;
}

let form: CreateForm = EMPTY_FORM;
let track: IdeaTrack = newTrack("");
/** The box holds only a piece of the idea just wiped (track.base): nothing new to save yet. */
let leftover = false;
let draft: DraftKey | null = null;
let owner = GUEST_OWNER;
/** The open idea, not fetched from the account yet. */
let pending: string | null = null;
/** The version of each idea this page has, and what it says. */
const seen = new Map<string, string>();
const savedJson = new Map<string, string>();
let saving = false;
let loaded = false;

interface Snapshot {
  form: CreateForm;
  /** The idea being written. */
  id: string;
}
const SERVER: Snapshot = { form: EMPTY_FORM, id: "" };
let snapshot: Snapshot = SERVER;
const listeners = new Set<() => void>();

/** The idea changes are saved to. */
const targetId = () => (leftover && track.base ? track.base.id : track.id);

function emit() {
  snapshot = { form, id: targetId() };
  for (const l of [...listeners]) l();
}

/** lib/ideas.ts calls back while it saves; those changes are our own. */
function quietly(fn: () => void) {
  const before = saving;
  saving = true;
  try {
    fn();
  } finally {
    saving = before;
  }
}

function save(id: string, f: CreateForm, songId?: string) {
  if (!worthSaving(f)) return;
  const body = toSaved(f);
  const json = JSON.stringify(body);
  if (json === savedJson.get(id) && songId === undefined) return;
  quietly(() => {
    const current = id === targetId();
    if (current && !songId) setOpen(id);
    const r = saveIdea(id, body as unknown as Record<string, unknown>, seen.get(id) ?? null, songId);
    seen.set(r.id, r.updatedAt);
    savedJson.set(r.id, json);
    // It had changed somewhere else, so this text was saved as an idea of its own.
    if (r.id !== id) rename(id, r.id);
  });
}

function rename(from: string, to: string) {
  if (track.id === from) track = { ...track, id: to };
  if (track.base?.id === from) track = { ...track, base: { ...track.base, id: to } };
}

function saveNow() {
  if (leftover && track.base) save(track.base.id, { ...form, ...withThoughts(form, track.base.text) });
  else save(track.id, form);
}

function keepView() {
  try {
    const { step, shown, editing } = form;
    window.sessionStorage.setItem(VIEW, JSON.stringify({ id: targetId(), step, shown, editing }));
  } catch {
    // The idea then opens at its first step.
  }
}

function readView(id: string): Partial<CreateForm> {
  try {
    const v = obj(JSON.parse(window.sessionStorage.getItem(VIEW) ?? "null"));
    if (v.id !== id) return {};
    const str = (x: unknown) => (typeof x === "string" ? x : null);
    return { step: oneOf<CreateStep>(["idea", "pick", "edit", "style"], v.step, "idea"), shown: str(v.shown), editing: str(v.editing) };
  } catch {
    return {};
  }
}

/** Shows a kept idea. */
function adopt(idea: Idea, view: Partial<CreateForm>) {
  form = { ...parseForm(idea.form), ...view };
  track = newTrack(idea.id, form.thoughts, Date.now());
  leftover = false;
  pending = null;
  const d = obj(obj(idea.form).draft);
  draft = typeof d.hash === "string" && typeof d.key === "string" ? { hash: d.hash, key: d.key } : null;
  seen.set(idea.id, idea.updatedAt);
  savedJson.set(idea.id, JSON.stringify(toSaved(form)));
}

function reset() {
  form = EMPTY_FORM;
  track = newTrack(newId());
  leftover = false;
  pending = null;
  draft = null;
}

/** Brings back the idea that was open here. */
function restore() {
  reset();
  owner = ownerId();
  const id = openIdeaId();
  if (!id) return;
  const idea = getIdea(id);
  if (!idea) {
    pending = id;
    return;
  }
  adopt(idea, readView(id));
  form = settled(form);
  quietly(() => setOpen(id, idea));
}

/** Ideas changed: another tab, another device, or signing in or out. */
function onIdeas() {
  if (saving) return;
  const before = snapshot;
  const untouched = () => !worthSaving(form);
  if (ownerId() !== owner) {
    const wasGuest = owner === GUEST_OWNER;
    owner = ownerId();
    // Signing in takes the guest's ideas along; any other change is somebody else's desk.
    if (!wasGuest || untouched()) {
      seen.clear();
      savedJson.clear();
      restore();
      emit();
      return;
    }
  }
  for (const id of [track.id, track.base?.id]) {
    const now = id ? currentId(id) : id;
    if (!id || !now || now === id) continue;
    if (seen.has(id)) seen.set(now, seen.get(id)!);
    if (savedJson.has(id)) savedJson.set(now, savedJson.get(id)!);
    rename(id, now);
  }
  if (pending) {
    const idea = untouched() ? getIdea(pending) : null;
    if (!untouched()) pending = null;
    if (idea) {
      adopt(idea, readView(idea.id));
      form = settled(form);
      quietly(() => setOpen(idea.id, idea));
      emit();
      return;
    }
  }
  const id = targetId();
  const version = localVersion(id);
  const idea = version && version !== seen.get(id) ? getIdea(id) : null;
  if (idea) {
    const { step, shown, editing } = form;
    adopt(idea, { step, shown, editing });
  }
  if (idea || targetId() !== before.id) emit();
}

/** Only an idea the browser could not keep is lost with the page. */
function warnBeforeUnload(e: BeforeUnloadEvent) {
  if (onlyInMemory(targetId())) e.preventDefault();
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  restore();
  snapshot = { form, id: targetId() };
  subscribe(onIdeas);
  window.addEventListener("beforeunload", warnBeforeUnload);
  // Not during a render, which may be where this is called.
  queueMicrotask(() => void syncNow());
}

function getSnapshot(): Snapshot {
  load();
  return snapshot;
}

export function setForm(update: CreateForm | ((f: CreateForm) => CreateForm)) {
  load();
  const before = form;
  const next = typeof update === "function" ? update(before) : update;
  if (next === before) return;
  pending = null;
  form = next;
  if (next.thoughts !== before.thoughts) {
    const r = trackText(track, next.thoughts, Date.now(), newId);
    // The old idea keeps the text it had.
    if (r.keep) save(r.keep.id, { ...before, ...withThoughts(before, r.keep.text) });
    // Saving can give it another id (it had changed somewhere else).
    const old = r.keep && track.id !== r.keep.id ? { from: r.keep.id, to: track.id } : null;
    track = r.track;
    leftover = r.leftover;
    if (old) rename(old.from, old.to);
    if (r.keep) draft = null;
  }
  saveNow();
  keepView();
  emit();
}

/** An empty form. The one before stays in the history. */
export function newIdea() {
  load();
  reset();
  quietly(() => setOpen(null));
  keepView();
  emit();
}

/** Opens a kept idea at its first step. False when it is gone. */
export function openIdea(id: string): boolean {
  load();
  const idea = getIdea(id);
  if (!idea) return false;
  if (id !== targetId()) {
    adopt(idea, {});
    quietly(() => setOpen(id, idea));
    keepView();
    emit();
  }
  return true;
}

export function removeIdea(id: string) {
  load();
  if (id === targetId()) newIdea();
  else if (track.base?.id === id) track = { ...track, base: null };
  deleteIdea(id);
}

/** The song was made from this idea: the next one starts empty. */
export function markSong(songId: string) {
  draft = null;
  const id = targetId();
  save(id, leftover && track.base ? { ...form, ...withThoughts(form, track.base.text) } : form, songId);
  quietly(() => setOpen(null));
}

/** cyrb53: short enough to save along, and two bodies practically never share one. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Saved with the idea before it is used, so a reload sends the same key again. */
export function keyFor(body: string): string {
  const h = hash(body);
  if (draft?.hash !== h) {
    draft = { hash: h, key: newIdempotencyKey() };
    saveNow();
  }
  return draft.key;
}

function listen(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The form of the idea being written, and the idea's id. */
export function useCreateForm() {
  const s = useSyncExternalStore(listen, getSnapshot, () => SERVER);
  return [s.form, setForm, s.id] as const;
}
