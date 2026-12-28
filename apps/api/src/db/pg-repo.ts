import pg from 'pg';
import type { ArchivedFilter, Dedication, Exercise, Generation, Idea, LyricLine, Photo, Shayari, Song, SongPhotos, TakeScore, VoiceProfile } from '../shared.ts';
import type { Job } from '../jobs.ts';
import { ActiveJobError, checkIdeaSave, EmailTakenError, GUEST_USER_ID, JobFinishedError, MAX_PUSH_SUBSCRIPTIONS, practiceDay, sessionExpiry, streakOf, withShayariDefaults } from '../repo.ts';
import { countUse } from './usage.ts';
import { sameHash } from '../auth.ts';
import type { AuthChallenge, DraftSongResult, GenerationQuery, Identity, NewAccount, Passkey, PushSubscriptionRecord, Repo, SaveIdeaResult, StoredPhotoVideo, StoredTake, StoredToolRun, StoredTune, User, UserWithSecret } from '../repo.ts';
import { effectiveCredits, OutOfCreditsError, songCost } from '../billing.ts';

// Return `date` columns as 'YYYY-MM-DD' strings instead of local-midnight Date objects.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

type Row = Record<string, any>;
type Db = pg.Pool | pg.PoolClient;

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : v);
/** Photo ids are uuids: anything else can't be one (and would make Postgres refuse the query). */
const INSERT_IDENTITY = 'insert into user_identities (provider, subject, user_id) values ($1, $2, $3)';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toUser(r: Row): UserWithSecret {
  return {
    id: r.id,
    email: r.email,
    passwordHash: r.password_hash,
    displayName: r.display_name,
    plan: r.plan,
    songCredits: r.song_credits,
    creditsDay: r.credits_day,
    streakDays: streakOf([...(r.sung_at ?? []).map(practiceDay), ...(r.exercise_days ?? [])], practiceDay(new Date())),
    isGuest: r.is_guest,
  };
}

function toPasskey(r: Row): Passkey {
  return {
    id: r.id,
    userId: r.user_id,
    publicKey: new Uint8Array(r.public_key),
    counter: Number(r.counter),
    transports: r.transports ?? [],
    createdAt: iso(r.created_at),
    lastUsedAt: r.last_used_at ? iso(r.last_used_at) : null,
  };
}

/** A user with when they sang and the days they finished an exercise, for the streak. */
const SELECT_USER = `select u.*,
    array(select created_at from takes where user_id = u.id) as sung_at,
    array(select distinct plan_date::text from exercises where user_id = u.id and done) as exercise_days
  from users u`;

function toVoice(r: Row): VoiceProfile {
  return {
    userId: r.user_id,
    lowestMidi: r.lowest_midi,
    highestMidi: r.highest_midi,
    comfortLowMidi: r.comfort_low_midi,
    comfortHighMidi: r.comfort_high_midi,
    voiceType: r.voice_type,
    stability: r.stability,
    accuracy: r.accuracy,
    consentVerified: r.consent_verified,
    ...(r.consent_audio_url ? { consentAudioUrl: r.consent_audio_url } : {}),
    updatedAt: iso(r.updated_at),
  };
}

function toSong(r: Row, lines: Row[]): Song {
  const audio: NonNullable<Song['audio']> = {};
  if (r.audio_instrumental) audio.instrumental = r.audio_instrumental;
  if (r.audio_male_vocal) audio.maleVocal = r.audio_male_vocal;
  if (r.audio_female_vocal) audio.femaleVocal = r.audio_female_vocal;
  if (r.audio_full) audio.full = r.audio_full;
  const song: Song = {
    id: r.id,
    title: r.title,
    thoughts: r.thoughts,
    mood: r.mood,
    genre: r.genre,
    language: r.language,
    bpm: r.bpm,
    key: r.key,
    durationMs: r.duration_ms,
    isDuet: r.is_duet,
    rhythm: r.rhythm ?? 'auto',
    light: r.light ?? false,
    source: r.source ?? 'ai',
    instruments: r.instruments ?? [],
    ownVoice: r.own_voice ?? false,
    ...(r.style_text ? { styleText: r.style_text } : {}),
    ...(r.blend_genres?.length ? { blendGenres: r.blend_genres } : {}),
    ...(r.lyrics_locked && { lyricsLocked: true }),
    ...(r.instructions ? { instructions: r.instructions } : {}),
    createdAt: iso(r.created_at),
    coverGradient: [r.cover_gradient[0], r.cover_gradient[1]],
    status: r.status,
    archived: r.archived ?? false,
    picture: r.picture ?? null,
    lines: lines.map(
      (l): LyricLine => ({ id: l.id, section: l.section, text: l.text, part: l.part, startMs: l.start_ms, endMs: l.end_ms, notes: l.notes, ...(l.spoken && { spoken: true }), ...(l.words ? { words: l.words } : {}) }),
    ),
  };
  if (r.catalog) song.catalog = r.catalog;
  if (r.photos) song.photos = r.photos;
  if (Object.keys(audio).length) song.audio = audio;
  return song;
}

function toTake(r: Row): StoredTake {
  const t: StoredTake = { id: r.id, songId: r.song_id, choice: r.choice, createdAt: iso(r.created_at), durationMs: r.duration_ms, transpose: r.transpose };
  if (r.score) t.score = r.score as TakeScore;
  if (r.audio_url) t.audioUrl = r.audio_url;
  return t;
}

function toIdea(r: Row): Idea {
  return { id: r.id, form: r.form, songId: r.song_id, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
}

function toShayari(r: Row): Shayari {
  return withShayariDefaults({ ...(r.data as Omit<Shayari, 'id' | 'songId' | 'createdAt' | 'updatedAt'>), id: r.id, songId: r.song_id, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) });
}

async function upsertDedication(db: pg.Pool | pg.PoolClient, userId: string, d: Dedication) {
  const { id, songId, videoId, createdAt, updatedAt, ...data } = d;
  await db.query(
    `insert into dedications (user_id, id, data, song_id, video_id, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (user_id, id) do update set data = excluded.data, song_id = excluded.song_id, video_id = excluded.video_id, updated_at = excluded.updated_at`,
    [userId, id, JSON.stringify(data), songId, videoId, createdAt, updatedAt],
  );
}

function toDedication(r: Row): Dedication {
  return {
    ...(r.data as Omit<Dedication, 'id' | 'songId' | 'videoId' | 'createdAt' | 'updatedAt'>),
    id: r.id,
    songId: r.song_id,
    videoId: r.video_id,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function toGeneration(r: Row): Generation {
  return { id: r.id, kind: r.kind, prompt: r.prompt, output: r.output, songId: r.song_id, archived: r.archived, createdAt: iso(r.created_at) };
}

/** SQL condition on a boolean `archived` expression for a list asked for with `filter`. */
function archivedWhere(filter: ArchivedFilter, expr: string): string {
  return filter === 'include' ? 'true' : filter === 'only' ? expr : `not ${expr}`;
}

function toExercise(r: Row): Exercise {
  const e: Exercise = { id: r.id, kind: r.kind, title: r.title, description: r.description, minutes: r.minutes, done: r.done };
  if (r.notes) e.notes = r.notes;
  if (r.song_id) e.songId = r.song_id;
  if (r.line_id) e.lineId = r.line_id;
  return e;
}

function toJob(r: Row): Job {
  const j: Job = {
    id: r.id,
    kind: r.kind,
    userId: r.user_id,
    songId: r.song_id,
    status: r.status,
    progress: r.progress,
    step: r.step,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
  if (r.error) j.error = r.error;
  return j;
}

function toToolRun(r: Row): StoredToolRun {
  const run: StoredToolRun = {
    id: r.id,
    userId: r.user_id,
    tool: r.tool,
    source: r.source,
    params: r.params,
    status: r.status,
    progress: r.progress,
    step: r.step,
    outputs: r.outputs,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
  if (r.error) run.error = r.error;
  if (r.info) run.info = r.info;
  if (r.song_id) run.songId = r.song_id;
  return run;
}

function toPhoto(r: Row): Photo {
  return {
    id: r.id,
    url: r.url,
    width: r.width,
    height: r.height,
    description: r.description,
    createdAt: iso(r.created_at),
    ...(r.taken_at && { takenAt: r.taken_at, takenFrom: r.taken_from ?? 'ai' }),
  };
}

function toPhotoVideo(r: Row): StoredPhotoVideo {
  const v: StoredPhotoVideo = {
    id: r.id,
    userId: r.user_id,
    songId: r.song_id ?? null,
    photoIds: r.photo_ids,
    status: r.status,
    progress: r.progress,
    step: r.step,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
  if (r.error) v.error = r.error;
  if (r.url) v.url = r.url;
  if (r.duration_ms != null) v.durationMs = r.duration_ms;
  return v;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export class PgRepo implements Repo {
  constructor(private pool: pg.Pool) {}

  private async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      const out = await fn(c);
      await c.query('commit');
      return out;
    } catch (err) {
      await c.query('rollback');
      throw err;
    } finally {
      c.release();
    }
  }

  // ---------- users & sessions ----------

  async getUser(id: string): Promise<User | undefined> {
    const { rows } = await this.pool.query(`${SELECT_USER} where u.id = $1`, [id]);
    if (!rows[0]) return undefined;
    const { passwordHash: _, ...user } = toUser(rows[0]);
    return user;
  }

  async getUserByEmail(email: string) {
    const { rows } = await this.pool.query(`${SELECT_USER} where u.email = $1`, [email]);
    return rows[0] ? toUser(rows[0]) : undefined;
  }

  async createUser(input: NewAccount) {
    try {
      const row = await this.tx(async (c) => {
        const { rows } = await c.query('insert into users (email, password_hash, display_name, google_sub) values ($1, $2, $3, $4) returning *', [
          input.email ?? null,
          input.passwordHash,
          input.displayName,
          input.googleSub ?? null,
        ]);
        if (input.identity) await c.query(INSERT_IDENTITY, [input.identity.provider, input.identity.subject, rows[0].id]);
        return rows[0];
      });
      const { passwordHash: _, ...user } = toUser(row);
      return user;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
      throw err;
    }
  }

  async createGuest() {
    const { rows } = await this.pool.query("insert into users (display_name, is_guest) values ('Guest', true) returning *");
    const { passwordHash: _, ...user } = toUser(rows[0]);
    return user;
  }

  async upgradeGuest(userId: string, input: NewAccount) {
    try {
      const upgraded = await this.tx(async (c) => {
        const { rowCount } = await c.query(
          'update users set email = $3, password_hash = $4, display_name = $5, google_sub = $6, is_guest = false where id = $1 and is_guest and id <> $2',
          [userId, GUEST_USER_ID, input.email ?? null, input.passwordHash, input.displayName, input.googleSub ?? null],
        );
        if (!rowCount) return false;
        if (input.identity) await c.query(INSERT_IDENTITY, [input.identity.provider, input.identity.subject, userId]);
        await c.query('delete from sessions where user_id = $1', [userId]);
        return true;
      });
      return upgraded ? await this.getUser(userId) : undefined;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
      throw err;
    }
  }

  async getUserByGoogleSub(sub: string) {
    const { rows } = await this.pool.query('select id from users where google_sub = $1', [sub]);
    return rows[0] ? this.getUser(rows[0].id) : undefined;
  }

  async linkGoogle(userId: string, sub: string) {
    await this.pool.query('update users set google_sub = $2 where id = $1', [userId, sub]);
  }

  async getUserByIdentity({ provider, subject }: Identity) {
    const { rows } = await this.pool.query('select user_id from user_identities where provider = $1 and subject = $2', [provider, subject]);
    return rows[0] ? this.getUser(rows[0].user_id) : undefined;
  }

  async linkIdentity(userId: string, { provider, subject }: Identity) {
    await this.pool.query(`${INSERT_IDENTITY} on conflict (provider, subject) do nothing`, [provider, subject, userId]);
  }

  async hasIdentity(userId: string) {
    const { rowCount } = await this.pool.query('select 1 from user_identities where user_id = $1 limit 1', [userId]);
    return !!rowCount;
  }

  async dropPassword(userId: string) {
    await this.tx(async (c) => {
      await c.query('update users set password_hash = null where id = $1', [userId]);
      await c.query('delete from sessions where user_id = $1', [userId]);
    });
  }

  async savePasskey(p: Omit<Passkey, 'createdAt' | 'lastUsedAt'>) {
    await this.pool.query('insert into passkeys (id, user_id, public_key, counter, transports) values ($1, $2, $3, $4, $5)', [
      p.id,
      p.userId,
      Buffer.from(p.publicKey),
      p.counter,
      p.transports,
    ]);
  }

  async getPasskey(id: string) {
    const { rows } = await this.pool.query('select * from passkeys where id = $1', [id]);
    return rows[0] ? toPasskey(rows[0]) : undefined;
  }

  async listPasskeys(userId: string) {
    const { rows } = await this.pool.query('select * from passkeys where user_id = $1 order by created_at', [userId]);
    return rows.map(toPasskey);
  }

  async usedPasskey(id: string, counter: number) {
    await this.pool.query('update passkeys set counter = $2, last_used_at = now() where id = $1', [id, counter]);
  }

  async deletePasskey(userId: string, id: string) {
    const { rowCount } = await this.pool.query('delete from passkeys where id = $1 and user_id = $2', [id, userId]);
    return !!rowCount;
  }

  async saveChallenge(c: AuthChallenge) {
    await this.pool.query('delete from auth_challenges where expires_at <= now()');
    await this.pool.query(
      'insert into auth_challenges (id, challenge, purpose, user_id, email, display_name, expires_at) values ($1, $2, $3, $4, $5, $6, $7)',
      [c.id, c.challenge, c.purpose, c.userId ?? null, c.email ?? null, c.displayName ?? null, c.expiresAt],
    );
  }

  async takeChallenge(id: string) {
    const { rows } = await this.pool.query('delete from auth_challenges where id = $1 returning *', [id]);
    const r = rows[0];
    if (!r || new Date(r.expires_at) <= new Date()) return undefined;
    return {
      id: r.id,
      challenge: r.challenge,
      purpose: r.purpose,
      ...(r.user_id ? { userId: r.user_id } : {}),
      ...(r.email ? { email: r.email } : {}),
      ...(r.display_name ? { displayName: r.display_name } : {}),
      expiresAt: new Date(r.expires_at),
    } satisfies AuthChallenge;
  }

  async saveEmailCode(email: string, codeHash: string, expiresAt: Date) {
    await this.pool.query('delete from email_codes where expires_at <= now()');
    await this.pool.query(
      `insert into email_codes (email, code_hash, expires_at) values ($1, $2, $3)
       on conflict (email) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0, created_at = now()`,
      [email, codeHash, expiresAt],
    );
  }

  async useEmailCode(email: string, codeHash: string, maxTries: number) {
    return this.tx(async (c) => {
      const { rows } = await c.query('select code_hash, expires_at > now() as live, tries from email_codes where email = $1 for update', [email]);
      const code = rows[0];
      if (!code) return false;
      const right = code.live && sameHash(code.code_hash, codeHash);
      if (right || !code.live || code.tries + 1 >= maxTries) await c.query('delete from email_codes where email = $1', [email]);
      else await c.query('update email_codes set tries = tries + 1 where email = $1', [email]);
      return right;
    });
  }

  async touchUser(userId: string) {
    await this.pool.query("update users set last_seen_at = now() where id = $1 and last_seen_at < now() - interval '1 minute'", [userId]);
  }

  async staleGuests(before: Date, limit: number) {
    const { rows } = await this.pool.query('select id from users where is_guest and id <> $1 and last_seen_at < $2 order by last_seen_at limit $3', [GUEST_USER_ID, before, limit]);
    return rows.map((r) => r.id as string);
  }

  async deleteUser(userId: string) {
    await this.pool.query('delete from users where id = $1', [userId]);
  }

  async deleteExpiredGuests() {
    await this.pool.query('delete from sessions where expires_at <= now()');
    await this.pool.query('delete from usage_counters where expires_at <= now()');
    // Songs, takes, recordings, … go with the user. A few at a time; a day old, so never one just being created.
    const { rowCount } = await this.pool.query(
      `delete from users where is_guest and id in (
         select u.id from users u
          where u.is_guest and u.id <> $1 and u.created_at < now() - interval '1 day'
            and not exists (select 1 from sessions s where s.user_id = u.id)
          limit 50)`,
      [GUEST_USER_ID],
    );
    return rowCount ?? 0;
  }

  countUse(key: string, windowMs: number) {
    return countUse(this.pool, key, 1, windowMs);
  }

  async countSongs(userId: string) {
    return (await this.pool.query('select count(*)::int as n from songs where user_id = $1', [userId])).rows[0].n as number;
  }

  async countTakes(userId: string) {
    return (await this.pool.query('select count(*)::int as n from takes where user_id = $1', [userId])).rows[0].n as number;
  }

  async createSession(tokenHash: string, userId: string, expiresAt: Date) {
    await this.pool.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)', [tokenHash, userId, expiresAt]);
  }

  async userIdForSession(tokenHash: string) {
    const { rows } = await this.pool.query('select user_id, expires_at from sessions where token_hash = $1 and expires_at > now()', [tokenHash]);
    if (!rows[0]) return undefined;
    const until = sessionExpiry();
    // Once a day is enough.
    if (until.getTime() - rows[0].expires_at.getTime() > 86_400_000) {
      await this.pool.query('update sessions set expires_at = greatest(expires_at, $2) where token_hash = $1', [tokenHash, until]);
    }
    return rows[0].user_id as string;
  }

  async deleteSession(tokenHash: string) {
    await this.pool.query('delete from sessions where token_hash = $1', [tokenHash]);
  }

  async getPin(userId: string) {
    const { rows } = await this.pool.query('select pin_hash, pin_failures from users where id = $1 and pin_hash is not null', [userId]);
    return rows[0] ? { hash: rows[0].pin_hash as string, failures: rows[0].pin_failures as number } : undefined;
  }

  async setPin(userId: string, hash: string) {
    await this.pool.query('update users set pin_hash = $2, pin_failures = 0 where id = $1', [userId, hash]);
  }

  async takePinTry(userId: string, max: number) {
    const { rows } = await this.pool.query(
      'update users set pin_failures = pin_failures + 1 where id = $1 and pin_hash is not null and pin_failures < $2 returning pin_hash, pin_failures',
      [userId, max],
    );
    return rows[0] ? { hash: rows[0].pin_hash as string, failures: rows[0].pin_failures as number } : undefined;
  }

  async resetPinFailures(userId: string) {
    await this.pool.query('update users set pin_failures = 0 where id = $1', [userId]);
  }

  async allowPinSetup(tokenHash: string, until: Date) {
    await this.pool.query('update sessions set pin_setup_until = $2 where token_hash = $1', [tokenHash, until]);
  }

  async pinSetupUntil(tokenHash: string) {
    const { rows } = await this.pool.query('select pin_setup_until from sessions where token_hash = $1', [tokenHash]);
    return (rows[0]?.pin_setup_until as Date | null | undefined) ?? undefined;
  }

  async setPlan(userId: string, plan: User['plan']) {
    await this.pool.query('update users set plan = $2 where id = $1', [userId, plan]);
    return this.getUser(userId);
  }

  // ---------- voice ----------

  async getVoiceProfile(userId: string) {
    const { rows } = await this.pool.query('select * from voice_profiles where user_id = $1', [userId]);
    return rows[0] ? toVoice(rows[0]) : undefined;
  }

  async saveVoiceProfile(userId: string, p: VoiceProfile) {
    const { rows } = await this.pool.query(
      `insert into voice_profiles (user_id, lowest_midi, highest_midi, comfort_low_midi, comfort_high_midi, voice_type, stability, accuracy, consent_verified, consent_audio_url, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       on conflict (user_id) do update set
         lowest_midi = excluded.lowest_midi, highest_midi = excluded.highest_midi,
         comfort_low_midi = excluded.comfort_low_midi, comfort_high_midi = excluded.comfort_high_midi,
         voice_type = excluded.voice_type, stability = excluded.stability, accuracy = excluded.accuracy,
         consent_verified = excluded.consent_verified, consent_audio_url = excluded.consent_audio_url, updated_at = now()
       returning *`,
      [
        userId,
        Math.round(p.lowestMidi),
        Math.round(p.highestMidi),
        Math.round(p.comfortLowMidi),
        Math.round(p.comfortHighMidi),
        p.voiceType,
        clamp(p.stability, 0, 100),
        clamp(p.accuracy, 0, 100),
        p.consentVerified,
        p.consentAudioUrl ?? null,
      ],
    );
    return toVoice(rows[0]);
  }

  async deleteVoiceProfile(userId: string) {
    await this.pool.query('delete from voice_profiles where user_id = $1', [userId]);
  }

  // ---------- songs ----------

  private async loadSongs(db: Db, where: string, params: unknown[]): Promise<Song[]> {
    const { rows } = await db.query(`select * from songs where ${where} order by created_at desc`, params);
    if (!rows.length) return [];
    const { rows: lines } = await db.query('select * from song_lines where song_id = any($1) order by song_id, position', [rows.map((r) => r.id)]);
    const bySong = new Map<string, Row[]>();
    for (const l of lines) bySong.set(l.song_id, [...(bySong.get(l.song_id) ?? []), l]);
    return rows.map((r) => toSong(r, bySong.get(r.id) ?? []));
  }

  listSongs(userId: string, archived: ArchivedFilter = 'include') {
    return this.loadSongs(this.pool, `user_id = $1 and ${archivedWhere(archived, 'archived')}`, [userId]);
  }

  async setLineTimes(userId: string, songId: string, lines: Pick<LyricLine, 'id' | 'startMs' | 'endMs' | 'notes' | 'words'>[]) {
    // One statement: the lines change together or not at all, and only on the user's own song.
    await this.pool.query(
      `update song_lines l set start_ms = u.start_ms, end_ms = u.end_ms, notes = u.notes, words = u.words
       from unnest($3::text[], $4::int[], $5::int[], $6::jsonb[], $7::jsonb[]) as u (id, start_ms, end_ms, notes, words), songs s
       where l.id = u.id and l.song_id = $2 and s.id = l.song_id and s.user_id = $1`,
      [
        userId,
        songId,
        lines.map((l) => l.id),
        lines.map((l) => Math.round(l.startMs)),
        lines.map((l) => Math.round(l.endMs)),
        lines.map((l) => JSON.stringify(l.notes)),
        lines.map((l) => (l.words ? JSON.stringify(l.words) : null)),
      ],
    );
    return this.getSong(userId, songId);
  }

  async setSongArchived(userId: string, id: string, archived: boolean) {
    const { rowCount } = await this.pool.query('update songs set archived = $3 where user_id = $1 and id = $2', [userId, id, archived]);
    return rowCount ? this.getSong(userId, id) : undefined;
  }

  async setSongPicture(userId: string, id: string, picture: Record<string, unknown> | null) {
    const { rowCount } = await this.pool.query('update songs set picture = $3 where user_id = $1 and id = $2', [
      userId,
      id,
      picture === null ? null : JSON.stringify(picture),
    ]);
    return rowCount ? this.getSong(userId, id) : undefined;
  }

  async setSongPhotos(userId: string, id: string, photos: SongPhotos) {
    const { rowCount } = await this.pool.query('update songs set photos = $3 where user_id = $1 and id = $2', [userId, id, JSON.stringify(photos)]);
    return rowCount ? this.getSong(userId, id) : undefined;
  }

  async getSong(userId: string, id: string) {
    return (await this.loadSongs(this.pool, 'user_id = $1 and id = $2', [userId, id]))[0];
  }

  async getSongById(id: string) {
    return (await this.loadSongs(this.pool, 'id = $1', [id]))[0];
  }

  saveSong(userId: string, song: Song) {
    return this.tx((c) => this.writeSong(c, userId, song));
  }

  async createDraftSong(userId: string, song: Song, opts: { day: string; idempotencyKey?: string }): Promise<DraftSongResult> {
    return this.tx(async (c) => {
      // Lock the user row: concurrent drafts by the same user (and retries with the same key) run one at a time.
      const { rows } = await c.query('select plan, song_credits, credits_day from users where id = $1 for update', [userId]);
      if (!rows[0]) throw new Error(`User ${userId} not found.`);
      if (opts.idempotencyKey) {
        const prev = await c.query('select song_id from credit_events where user_id = $1 and idempotency_key = $2', [userId, opts.idempotencyKey]);
        if (prev.rows[0]) return { status: 'replayed', songId: prev.rows[0].song_id };
      }
      const balance = effectiveCredits({ songCredits: rows[0].song_credits, creditsDay: rows[0].credits_day }, opts.day);
      const cost = songCost(rows[0].plan);
      if (balance < cost) throw new OutOfCreditsError();
      await c.query('update users set song_credits = $2, credits_day = greatest(credits_day, $3::date) where id = $1', [userId, balance - cost, opts.day]);
      const saved = await this.writeSong(c, userId, song);
      await c.query(`insert into credit_events (user_id, song_id, delta, reason, idempotency_key) values ($1, $2, $3, 'song_draft', $4)`, [
        userId,
        song.id,
        -cost,
        opts.idempotencyKey ?? null,
      ]);
      return { status: 'created', song: saved };
    });
  }

  async songForIdempotencyKey(userId: string, key: string) {
    const { rows } = await this.pool.query('select song_id from credit_events where user_id = $1 and idempotency_key = $2', [userId, key]);
    return rows[0] ? { songId: rows[0].song_id as string | null } : undefined;
  }

  private async writeSong(c: pg.PoolClient, userId: string, song: Song): Promise<Song> {
    const a = song.audio ?? {};
    const { rowCount } = await c.query(
      `insert into songs (id, user_id, title, thoughts, mood, genre, language, bpm, key, duration_ms, is_duet, status, cover_gradient,
                          audio_instrumental, audio_male_vocal, audio_female_vocal, audio_full, created_at, rhythm, light,
                          source, catalog, instruments, own_voice, archived, picture, style_text, photos, blend_genres, lyrics_locked, instructions)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)
       on conflict (id) do update set
         title = excluded.title, thoughts = excluded.thoughts, mood = excluded.mood, genre = excluded.genre,
         language = excluded.language, bpm = excluded.bpm, key = excluded.key, duration_ms = excluded.duration_ms,
         is_duet = excluded.is_duet, status = excluded.status, cover_gradient = excluded.cover_gradient,
         audio_instrumental = excluded.audio_instrumental, audio_male_vocal = excluded.audio_male_vocal,
         audio_female_vocal = excluded.audio_female_vocal, audio_full = excluded.audio_full,
         rhythm = excluded.rhythm, light = excluded.light, source = excluded.source, catalog = excluded.catalog,
         instruments = excluded.instruments, own_voice = excluded.own_voice, style_text = excluded.style_text,
         blend_genres = excluded.blend_genres, lyrics_locked = excluded.lyrics_locked, instructions = excluded.instructions
       -- archived and picture keep what is stored: only setSongArchived / setSongPicture change them.
       -- photos are only set when the song is made.
       where songs.user_id = excluded.user_id`,
      [
        song.id,
        userId,
        song.title,
        song.thoughts,
        song.mood,
        song.genre,
        song.language,
        song.bpm,
        song.key,
        Math.round(song.durationMs),
        song.isDuet,
        song.status,
        song.coverGradient,
        a.instrumental ?? null,
        a.maleVocal ?? null,
        a.femaleVocal ?? null,
        a.full ?? null,
        song.createdAt,
        song.rhythm ?? 'auto',
        song.light ?? false,
        song.source ?? 'ai',
        song.catalog ? JSON.stringify(song.catalog) : null,
        song.instruments ?? [],
        song.ownVoice ?? false,
        song.archived ?? false,
        song.picture ? JSON.stringify(song.picture) : null,
        song.styleText || null,
        song.photos ? JSON.stringify(song.photos) : null,
        song.blendGenres?.length ? song.blendGenres : null,
        song.lyricsLocked ?? false,
        song.instructions || null,
      ],
    );
    if (!rowCount) throw new Error(`Song ${song.id} belongs to another user.`);
    await c.query('delete from song_lines where song_id = $1', [song.id]);
    if (song.lines.length) {
      await c.query(
        `insert into song_lines (id, song_id, position, section, text, part, start_ms, end_ms, notes, words, spoken)
         select * from unnest($1::text[], $2::text[], $3::smallint[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[], $9::jsonb[], $10::jsonb[], $11::boolean[])`,
        [
          song.lines.map((l) => l.id),
          song.lines.map(() => song.id),
          song.lines.map((_, i) => i),
          song.lines.map((l) => l.section),
          song.lines.map((l) => l.text),
          song.lines.map((l) => l.part),
          song.lines.map((l) => Math.round(l.startMs)),
          song.lines.map((l) => Math.round(l.endMs)),
          song.lines.map((l) => JSON.stringify(l.notes)),
          song.lines.map((l) => (l.words ? JSON.stringify(l.words) : null)),
          song.lines.map((l) => !!l.spoken),
        ],
      );
    }
    return (await this.loadSongs(c, 'id = $1', [song.id]))[0];
  }

  async deleteSong(userId: string, id: string) {
    const { rowCount } = await this.pool.query('delete from songs where user_id = $1 and id = $2', [userId, id]);
    return (rowCount ?? 0) > 0;
  }

  // ---------- takes ----------

  async listTakes(userId: string, filter: { songId?: string; limit?: number } = {}) {
    const { rows } = await this.pool.query(
      `select * from takes where user_id = $1 and ($2::text is null or song_id = $2) order by created_at desc limit $3`,
      [userId, filter.songId ?? null, filter.limit ?? null],
    );
    return rows.map(toTake);
  }

  async getTake(userId: string, id: string) {
    const { rows } = await this.pool.query('select * from takes where user_id = $1 and id = $2', [userId, id]);
    return rows[0] ? toTake(rows[0]) : undefined;
  }

  async saveTake(userId: string, t: StoredTake) {
    const s = t.score;
    const { rows } = await this.pool.query(
      `insert into takes (id, user_id, song_id, choice, transpose, duration_ms, overall, pitch, timing, stability, score, audio_url, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       on conflict (id) do update set score = excluded.score, overall = excluded.overall, pitch = excluded.pitch,
         timing = excluded.timing, stability = excluded.stability, audio_url = excluded.audio_url
       where takes.user_id = excluded.user_id
       returning *`,
      [
        t.id,
        userId,
        t.songId,
        t.choice,
        t.transpose ?? 0,
        Math.round(t.durationMs),
        s ? clamp(s.overall, 0, 100) : null,
        s ? clamp(s.pitch, 0, 100) : null,
        s ? clamp(s.timing, 0, 100) : null,
        s ? clamp(s.stability, 0, 100) : null,
        s ? JSON.stringify(s) : null,
        t.audioUrl ?? null,
        t.createdAt,
      ],
    );
    if (!rows[0]) throw new Error(`Take ${t.id} belongs to another user.`);
    return toTake(rows[0]);
  }

  // ---------- ideas ----------

  async listIdeas(userId: string) {
    const { rows } = await this.pool.query('select * from ideas where user_id = $1 order by updated_at desc', [userId]);
    return rows.map(toIdea);
  }

  saveIdea(userId: string, idea: Idea, base: string | null): Promise<SaveIdeaResult> {
    return this.tx(async (c) => {
      const values = [userId, idea.id, JSON.stringify(idea.form), idea.songId, idea.updatedAt];
      if (base === null) {
        const { rows } = await c.query(
          `insert into ideas (user_id, id, form, song_id, updated_at, created_at) values ($1, $2, $3, $4, $5, $6)
           on conflict do nothing returning *`,
          [...values, idea.createdAt],
        );
        if (rows[0]) return { status: 'saved', idea: toIdea(rows[0]) };
      }
      // Locked, so two devices saving at once are checked one after the other.
      const { rows } = await c.query('select * from ideas where user_id = $1 and id = $2 for update', [userId, idea.id]);
      const stored = rows[0] ? toIdea(rows[0]) : null;
      // Deleted between the insert and the select: refuse, like any other change made elsewhere.
      if (!stored) return { status: 'conflict', current: null };
      const check = checkIdeaSave(stored, idea, base);
      if (check === 'conflict') return { status: 'conflict', current: stored };
      if (check === 'repeat') return { status: 'saved', idea: stored };
      const saved = await c.query('update ideas set form = $3, song_id = $4, updated_at = $5 where user_id = $1 and id = $2 returning *', values);
      return { status: 'saved', idea: toIdea(saved.rows[0]) };
    });
  }

  async deleteIdea(userId: string, id: string) {
    await this.pool.query('delete from ideas where user_id = $1 and id = $2', [userId, id]);
  }

  // ---------- shayari ----------

  async listShayari(userId: string, archived: ArchivedFilter = 'include') {
    const flag = "coalesce((data->>'archived')::boolean, false)";
    const { rows } = await this.pool.query(`select * from shayari where user_id = $1 and ${archivedWhere(archived, flag)} order by updated_at desc`, [userId]);
    return rows.map(toShayari);
  }

  async getShayari(userId: string, id: string) {
    const { rows } = await this.pool.query('select * from shayari where user_id = $1 and id = $2', [userId, id]);
    return rows[0] ? toShayari(rows[0]) : undefined;
  }

  async saveShayari(userId: string, shayari: Shayari) {
    const { id, songId, createdAt, updatedAt, ...data } = shayari;
    const { rows } = await this.pool.query(
      `insert into shayari (user_id, id, data, song_id, created_at, updated_at) values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id, id) do update set data = excluded.data, song_id = excluded.song_id, updated_at = excluded.updated_at
       returning *`,
      [userId, id, JSON.stringify(data), songId, createdAt, updatedAt],
    );
    return toShayari(rows[0]);
  }

  async deleteShayari(userId: string, id: string) {
    await this.pool.query('delete from shayari where user_id = $1 and id = $2', [userId, id]);
  }

  // data is json (not jsonb), so the flag is changed here rather than in SQL.
  setShayariArchived(userId: string, id: string, archived: boolean) {
    return this.tx(async (c) => {
      const { rows } = await c.query('select data from shayari where user_id = $1 and id = $2 for update', [userId, id]);
      if (!rows[0]) return undefined;
      const { rows: saved } = await c.query('update shayari set data = $3 where user_id = $1 and id = $2 returning *', [
        userId,
        id,
        JSON.stringify({ ...rows[0].data, archived }),
      ]);
      return toShayari(saved[0]);
    });
  }

  // ---------- dedications ----------

  async listTunes(userId: string, songId: string): Promise<StoredTune[]> {
    const { rows } = await this.pool.query('select * from song_tunes where user_id = $1 and song_id = $2 order by created_at desc, id', [userId, songId]);
    return rows.map((r) => ({ id: r.id, songId: r.song_id, status: r.status, data: r.data, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) }));
  }

  async addTune(userId: string, t: StoredTune) {
    const { rowCount } = await this.pool.query(
      `insert into song_tunes (id, user_id, song_id, status, data, created_at, updated_at)
       select $1, s.user_id, s.id, $4, $5, $6, $7 from songs s where s.id = $3 and s.user_id = $2
       on conflict (song_id) where status = 'making' do nothing`,
      [t.id, userId, t.songId, t.status, t.data && JSON.stringify(t.data), t.createdAt, t.updatedAt],
    );
    return (rowCount ?? 0) > 0;
  }

  async updateTune(userId: string, t: StoredTune) {
    const { rowCount } = await this.pool.query('update song_tunes set status = $3, data = $4, updated_at = $5 where user_id = $1 and id = $2', [
      userId,
      t.id,
      t.status,
      t.data && JSON.stringify(t.data),
      t.updatedAt,
    ]);
    return (rowCount ?? 0) > 0;
  }

  async deleteTune(userId: string, id: string) {
    await this.pool.query('delete from song_tunes where user_id = $1 and id = $2', [userId, id]);
  }

  async listDedications(userId: string) {
    const { rows } = await this.pool.query('select * from dedications where user_id = $1 order by updated_at desc', [userId]);
    return rows.map(toDedication);
  }

  async getDedication(userId: string, id: string) {
    const { rows } = await this.pool.query('select * from dedications where user_id = $1 and id = $2', [userId, id]);
    return rows[0] ? toDedication(rows[0]) : undefined;
  }

  async saveDedication(userId: string, d: Dedication) {
    await upsertDedication(this.pool, userId, d);
  }

  updateDedication(userId: string, id: string, change: (d: Dedication | undefined) => Dedication | undefined) {
    return this.tx(async (c) => {
      const { rows } = await c.query('select * from dedications where user_id = $1 and id = $2 for update', [userId, id]);
      const next = change(rows[0] ? toDedication(rows[0]) : undefined);
      if (!next) return undefined;
      await upsertDedication(c, userId, next);
      return next;
    });
  }

  async deleteDedication(userId: string, id: string) {
    const r = await this.pool.query('delete from dedications where user_id = $1 and id = $2', [userId, id]);
    return (r.rowCount ?? 0) > 0;
  }

  // ---------- generations (history) ----------

  async addGeneration(userId: string, g: Generation) {
    await this.pool.query(
      'insert into generations (user_id, id, kind, prompt, output, song_id, archived, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [userId, g.id, g.kind, JSON.stringify(g.prompt), JSON.stringify(g.output ?? null), g.songId, g.archived, g.createdAt],
    );
  }

  async listGenerations(userId: string, q: GenerationQuery) {
    const { rows } = await this.pool.query(
      `select * from generations
       where user_id = $1 and ($2::text is null or kind = $2) and ($3::timestamptz is null or created_at < $3) and ${archivedWhere(q.archived, 'archived')}
       order by created_at desc, id desc limit $4`,
      [userId, q.kind ?? null, q.before ?? null, q.limit],
    );
    return rows.map(toGeneration);
  }

  async linkGenerationSong(userId: string, id: string, songId: string) {
    await this.pool.query('update generations set song_id = $3 where user_id = $1 and id = $2 and song_id is null', [userId, id, songId]);
  }

  async setGenerationArchived(userId: string, id: string, archived: boolean) {
    const { rows } = await this.pool.query('update generations set archived = $3 where user_id = $1 and id = $2 returning *', [userId, id, archived]);
    return rows[0] ? toGeneration(rows[0]) : undefined;
  }

  // ---------- exercises ----------

  async listExercises(userId: string, date: string) {
    const { rows } = await this.pool.query('select * from exercises where user_id = $1 and plan_date = $2 order by position', [userId, date]);
    return rows.map(toExercise);
  }

  async replaceExercises(userId: string, date: string, exercises: Exercise[]) {
    await this.tx(async (c) => {
      await c.query('delete from exercises where user_id = $1 and plan_date = $2', [userId, date]);
      for (const [i, e] of exercises.entries()) {
        await c.query(
          `insert into exercises (id, user_id, plan_date, position, kind, title, description, minutes, notes, song_id, line_id, done)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            e.id,
            userId,
            date,
            i,
            e.kind,
            e.title,
            e.description,
            clamp(e.minutes, 1, 60),
            e.notes ? JSON.stringify(e.notes) : null,
            e.songId ?? null,
            e.lineId ?? null,
            e.done ?? false,
          ],
        );
      }
    });
    return this.listExercises(userId, date);
  }

  async setExerciseDone(userId: string, id: string, done: boolean) {
    const { rows } = await this.pool.query('update exercises set done = $3 where user_id = $1 and id = $2 returning *', [userId, id, done]);
    return rows[0] ? toExercise(rows[0]) : undefined;
  }

  // ---------- jobs ----------

  async getJob(id: string) {
    const { rows } = await this.pool.query('select * from jobs where id = $1', [id]);
    return rows[0] ? toJob(rows[0]) : undefined;
  }

  async saveJob(j: Job) {
    try {
      const { rows } = await this.pool.query(
        `insert into jobs (id, user_id, kind, song_id, status, progress, step, error, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (id) do update set status = excluded.status, progress = excluded.progress, step = excluded.step, error = excluded.error
         where jobs.status in ('queued', 'running')
         returning *`,
        [j.id, j.userId, j.kind, j.songId, j.status, clamp(j.progress, 0, 100), j.step, j.error ?? null, j.createdAt],
      );
      if (!rows[0]) throw new JobFinishedError(j.id);
      return toJob(rows[0]);
    } catch (err) {
      if ((err as { constraint?: string }).constraint === 'jobs_one_active_per_song') throw new ActiveJobError(j.songId);
      throw err;
    }
  }

  async recoverStuckSong(songId: string, idleMs: number, error: string) {
    await this.tx(async (c) => {
      // The song first, as deleting it does: the other way round the two could deadlock.
      const { rows } = await c.query('select status from songs where id = $1 for update', [songId]);
      if (!rows[0]) return;
      // A ready song's job was finished but for its own last write.
      await c.query(
        `update jobs set status = case when $4 then 'done' else 'failed' end, error = case when $4 then null else $3 end,
                step = case when $4 then 'done' else step end, progress = case when $4 then 100 else progress end
          where song_id = $1 and status in ('queued', 'running') and updated_at < now() - $2 * interval '1 millisecond'`,
        [songId, idleMs, error, rows[0].status === 'ready'],
      );
      await c.query(
        `update songs set status = case when audio_full is not null or audio_instrumental is not null then 'ready' else 'draft' end
          where id = $1 and status = 'generating'
            and not exists (select 1 from jobs where song_id = $1 and status in ('queued', 'running'))`,
        [songId],
      );
    });
  }

  async activeJobForSong(songId: string) {
    const { rows } = await this.pool.query(`select * from jobs where song_id = $1 and status in ('queued', 'running') limit 1`, [songId]);
    return rows[0] ? toJob(rows[0]) : undefined;
  }

  // ---------- tool runs ----------

  async listToolRuns(userId: string, limit = 100) {
    const { rows } = await this.pool.query('select * from tool_runs where user_id = $1 order by created_at desc limit $2', [userId, limit]);
    return rows.map(toToolRun);
  }

  async getToolRun(userId: string, id: string) {
    const { rows } = await this.pool.query('select * from tool_runs where user_id = $1 and id = $2', [userId, id]);
    return rows[0] ? toToolRun(rows[0]) : undefined;
  }

  async createToolRun(r: StoredToolRun) {
    await this.pool.query(
      `insert into tool_runs (id, user_id, tool, source, params, status, progress, step, error, outputs, info, song_id, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        r.id,
        r.userId,
        r.tool,
        JSON.stringify(r.source),
        JSON.stringify(r.params),
        r.status,
        clamp(r.progress, 0, 100),
        r.step,
        r.error ?? null,
        JSON.stringify(r.outputs),
        r.info ? JSON.stringify(r.info) : null,
        r.songId ?? null,
        r.createdAt,
        r.updatedAt,
      ],
    );
  }

  async updateToolRun(r: StoredToolRun) {
    const { rowCount } = await this.pool.query(
      `update tool_runs set status = $2, progress = $3, step = $4, error = $5, outputs = $6, info = $7, song_id = $8, updated_at = $9, params = $10 where id = $1`,
      [r.id, r.status, clamp(r.progress, 0, 100), r.step, r.error ?? null, JSON.stringify(r.outputs), r.info ? JSON.stringify(r.info) : null, r.songId ?? null, r.updatedAt, JSON.stringify(r.params)],
    );
    return rowCount === 1;
  }

  async deleteToolRun(userId: string, id: string) {
    await this.pool.query('delete from tool_runs where user_id = $1 and id = $2', [userId, id]);
  }

  // ---------- photos ----------

  async listPhotos(userId: string, limit = 100) {
    const { rows } = await this.pool.query('select * from photos where user_id = $1 order by created_at desc limit $2', [userId, limit]);
    return rows.map(toPhoto);
  }

  async getPhotos(userId: string, ids: string[]) {
    const wanted = ids.filter((id) => UUID_RE.test(id));
    if (!wanted.length) return [];
    const { rows } = await this.pool.query('select * from photos where user_id = $1 and id = any($2::uuid[])', [userId, wanted]);
    const byId = new Map(rows.map((r) => [String(r.id).toLowerCase(), toPhoto(r)]));
    return wanted.flatMap((id) => byId.get(id.toLowerCase()) ?? []);
  }

  async savePhoto(userId: string, p: Photo) {
    await this.pool.query(
      `insert into photos (id, user_id, url, width, height, description, created_at, taken_at, taken_from) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (id) do update set url = excluded.url, width = excluded.width, height = excluded.height, description = excluded.description,
         taken_at = excluded.taken_at, taken_from = excluded.taken_from
       where photos.user_id = excluded.user_id`,
      [p.id, userId, p.url, p.width, p.height, p.description, p.createdAt, p.takenAt ?? null, p.takenAt ? (p.takenFrom ?? 'ai') : null],
    );
  }

  async setPhotoDescription(userId: string, id: string, description: string) {
    if (!UUID_RE.test(id)) return undefined;
    const { rows } = await this.pool.query('update photos set description = $3 where user_id = $1 and id = $2 returning *', [userId, id, description]);
    return rows[0] ? toPhoto(rows[0]) : undefined;
  }

  async deletePhoto(userId: string, id: string) {
    if (!UUID_RE.test(id)) return false;
    const { rowCount } = await this.pool.query('delete from photos where user_id = $1 and id = $2', [userId, id]);
    return (rowCount ?? 0) > 0;
  }

  async countPhotos(userId: string) {
    const { rows } = await this.pool.query('select count(*)::int as n from photos where user_id = $1', [userId]);
    return rows[0].n as number;
  }

  async photoInSong(userId: string, id: string) {
    const { rows } = await this.pool.query(
      `select 1 from songs where user_id = $1 and photos is not null
          and exists (select 1 from json_array_elements(photos -> 'list') p where p ->> 'id' = $2) limit 1`,
      [userId, id],
    );
    return rows.length > 0;
  }

  // ---------- photo videos ----------

  async listPhotoVideos(userId: string, limit = 100) {
    const { rows } = await this.pool.query('select * from photo_videos where user_id = $1 order by created_at desc limit $2', [userId, limit]);
    return rows.map(toPhotoVideo);
  }

  async getPhotoVideo(userId: string, id: string) {
    const { rows } = await this.pool.query('select * from photo_videos where user_id = $1 and id = $2', [userId, id]);
    return rows[0] ? toPhotoVideo(rows[0]) : undefined;
  }

  async createPhotoVideo(v: StoredPhotoVideo) {
    await this.pool.query(
      `insert into photo_videos (id, user_id, song_id, photo_ids, status, progress, step, error, url, duration_ms, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [v.id, v.userId, v.songId, JSON.stringify(v.photoIds), v.status, clamp(v.progress, 0, 100), v.step, v.error ?? null, v.url ?? null, v.durationMs ?? null, v.createdAt, v.updatedAt],
    );
  }

  async updatePhotoVideo(v: StoredPhotoVideo) {
    const { rowCount } = await this.pool.query(
      `update photo_videos set status = $2, progress = $3, step = $4, error = $5, url = $6, duration_ms = $7, updated_at = $8 where id = $1`,
      [v.id, v.status, clamp(v.progress, 0, 100), v.step, v.error ?? null, v.url ?? null, v.durationMs ?? null, v.updatedAt],
    );
    return rowCount === 1;
  }

  async deletePhotoVideo(userId: string, id: string) {
    await this.pool.query('delete from photo_videos where user_id = $1 and id = $2', [userId, id]);
  }

  async savePushSubscription(userId: string, sub: PushSubscriptionRecord) {
    await this.pool.query(
      `insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ($1, $2, $3, $4)
       on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now()`,
      [sub.endpoint, userId, sub.p256dh, sub.auth],
    );
    await this.pool.query(
      `delete from push_subscriptions where user_id = $1 and endpoint not in
         (select endpoint from push_subscriptions where user_id = $1 order by updated_at desc, endpoint limit $2)`,
      [userId, MAX_PUSH_SUBSCRIPTIONS],
    );
  }

  async listPushSubscriptions(userId: string) {
    const { rows } = await this.pool.query('select endpoint, p256dh, auth from push_subscriptions where user_id = $1 order by updated_at desc, endpoint', [userId]);
    return rows.map((r): PushSubscriptionRecord => ({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }));
  }

  async deletePushSubscription(endpoint: string, userId?: string) {
    if (userId === undefined) await this.pool.query('delete from push_subscriptions where endpoint = $1', [endpoint]);
    else await this.pool.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [endpoint, userId]);
  }

  async getSetting(name: string) {
    const { rows } = await this.pool.query('select value from app_settings where name = $1', [name]);
    return rows[0]?.value;
  }

  async initSetting(name: string, value: unknown) {
    await this.pool.query('insert into app_settings (name, value) values ($1, $2) on conflict (name) do nothing', [name, JSON.stringify(value)]);
    return this.getSetting(name);
  }
}
