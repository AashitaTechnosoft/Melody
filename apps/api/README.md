# SongMate API

Backend for SongMate (see `/PLAN.md`): Hono on Node, zod validation, and Claude for lyrics and coaching. All request and response bodies use the `@songmate/shared` types (`Song`, `LyricLine`, `Take`, `TakeScore`, `VoiceProfile`, `Exercise`, …).

```bash
npm install          # from the repo root
npm run api          # = npm run dev -w api → http://localhost:8787 (tsx watch)
npm test -w api      # node:test via tsx (Postgres tests need TEST_DATABASE_URL, see below)
npm run typecheck -w api
npm run db:migrate -w api   # apply db/migrations to DATABASE_URL (the server also does this on start)
```

**AI is off by default.** It makes no paid calls, and lyric endpoints answer 503 `ai_not_configured`: lyrics are only ever written from the user's thoughts by the AI (or by the user), there are no ready-made ones. See [Live mode](#live-mode).

## Environment

Copy `.env.example` to `.env`. The server loads it on start.

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Listen port |
| `PUBLIC_BASE_URL` | `http://localhost:$PORT` | Base for the mock audio URLs. Use your LAN IP for phones and emulators, e.g. `http://192.168.1.20:8787` (Android emulator: `http://10.0.2.2:8787`). |
| `AI_MODE` | `off` | `off`: lyric endpoints answer 503 `ai_not_configured`, coaching is rule-based. `live` uses the LLM picked by `AI_PROVIDER`. |
| `AI_PROVIDER` | `anthropic` | `anthropic` = Claude (`claude-opus-5-5`); `openai` = OpenAI Responses API with strict JSON-schema output (`src/ai/openai.ts`). |
| `ANTHROPIC_API_KEY` | – | Required for `live` with `anthropic`. Without credentials the server warns and AI stays off. |
| `OPENAI_API_KEY` | – | Required for `live` with `openai`. Without it the server warns and AI stays off. |
| `OPENAI_MODEL` | `gpt-6-luna` | Any OpenAI model that supports structured outputs and `reasoning.effort`. `gpt-6-luna` is the cheapest; `gpt-6.2-sol` writes better lyrics at 20x the price. The key's OpenAI project must allow the model, or calls fail with 502 `ai_model`. (OpenAI shuts down `gpt-5`, `gpt-5-mini`, `gpt-5-nano` and `gpt-5-pro` on 2026-12-11, and `gpt-4.1` and `gpt-4.1-mini` on 2027-01-14.) |
| `MUSIC_PROVIDER` | `mock` | `mock` simulates generation in about 6 s and serves synthesized WAVs. `acestep` renders real songs on a self-hosted GPU box (see [Music generation](#music-generation)); it needs `ACESTEP_URL` and `STEM_SPLIT_URL` or falls back to mock. `elevenlabs` is a skeleton: jobs fail with "not implemented". |
| `ACESTEP_URL` / `ACESTEP_API_KEY` | – | ACE-Step 1.5 API server (`acestep-api`), e.g. `http://gpu-box:8001`; the key only if the server runs with one |
| `ACESTEP_STYLE_LORAS` | – | Style LoRA per genre family, `family=path[@scale]` comma-separated, e.g. `rock=D:/songmate-style/output/rock/final,punjabi=punjabi@0.8`. Families: `rock`, `punjabi`, `romantic`, `dance`, `classical`. The path is on the GPU box. Empty: no LoRAs, renders as before. See [Style LoRAs](#style-loras). |
| `ACESTEP_STYLE_LORA_DIR` | – | Folder on the GPU box for LoRA paths given without a slash (`punjabi=punjabi` → `<dir>/punjabi`). |
| `ACESTEP_STYLE_LORA_SCALE` | `1` | LoRA strength (0..1) for those without their own `@scale`. |
| `STEM_SPLIT_URL` / `STEM_SPLIT_API_KEY` | – | Stem-split service (`apps/stem-split`) on the same box, e.g. `http://gpu-box:8002`. Also turns on [catalog songs](#catalog-songs). |
| `YTDLP_PATH` | `yt-dlp` | yt-dlp binary for catalog songs (search, download). |
| `CATALOG_DOWNLOAD` | `local` | `split`: catalog video lookups and downloads run on the stem-split service (`GET /youtube/<id>/info`, `/audio`), for a server whose address YouTube blocks ("Sign in to confirm you're not a bot"). Search stays on this machine. Either way the other place is tried next, then JioSaavn. |
| `CATALOG_SAAVN` | `1` | `0` turns off the last fallback: when YouTube gives no audio (it refuses this office's and the server's addresses), the same recording is looked up on JioSaavn by title and singer and its AAC file used. |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg on the API host, used for [own voice](#own-voice) songs (reference prep and duet gating) and catalog songs (audio → FLAC). Homebrew: `brew install ffmpeg`. |
| `LRCLIB_URL` | `https://lrclib.net` | Lyrics source for catalog songs. |
| `LYRICS_ALIGN_PYTHON` | `apps/lyrics-align/.venv/bin/python` if it exists | Python that times untimed lyrics for catalog songs (see `apps/lyrics-align/README.md`). Not set up: only songs with synced lyrics can be imported. |
| `WHISPER_ALIGN_PYTHON` | `apps/lyrics-align/.venv-whisper/bin/python` if it exists | Python that times the lines of generated songs from the singing (see `apps/lyrics-align/README.md`). Not set up: they keep their planned times. |
| `ELEVENLABS_API_KEY` | – | For the future ElevenLabs provider |
| `DATABASE_URL` | – | Postgres, e.g. `postgres://localhost:5432/songmate` (`createdb songmate` first). Empty: data lives in memory and resets on restart. |
| `SEED_DEMO_DATA` | `1` | Gives the guest user `song-1..3` from `mockSongs` (status `ready`, with mock audio URLs) when the guest has no songs. Set `0` to start empty. |
| `STORAGE` | `local` | Where uploaded take audio goes. `local` = files under `STORAGE_DIR`, served by `GET /api/media/*`. `s3` = S3 or Cloudflare R2 (needs the `S3_*` vars; if bucket or keys are missing the server warns and uses `local`). |
| `STORAGE_DIR` | `apps/api/data/uploads` | Directory for `local` storage (gitignored). |
| `CATALOG_ENABLED` | `1` | `0` turns catalog songs (YouTube) off even with `STEM_SPLIT_URL` set. Keep it off on public servers. |
| `MAX_AUDIO_MB` | `20` | Upload limit for one take recording. |
| `BILLING_ENABLED` | off | `1` enforces song credits (free plan: 3 a day). Off, everything is free: songs cost 0 and `billing.enabled` is `false`. |
| `S3_ENDPOINT` | – | S3-compatible endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com` for R2 (bucket goes in the path). Empty = AWS S3 (`https://<bucket>.s3.<region>.amazonaws.com`). |
| `S3_REGION` | `auto` with an endpoint, else `us-east-1` | SigV4 signing region (`auto` for R2). |
| `S3_BUCKET` | – | Bucket name |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | – | Credentials (R2: an API token with Object Read & Write on the bucket). |
| `S3_PUBLIC_BASE_URL` | – | Public prefix for objects (R2 custom domain or `https://pub-….r2.dev`, CloudFront). Empty: the bucket stays private and the API proxies objects at `<PUBLIC_BASE_URL>/api/media/<key>`. |

## On Vercel (inside the website)

The web app serves this API at its own `/api/*` (`apps/web/src/app/api/[[...path]]/route.ts` → `src/serverless.ts`). It needs only a Postgres database: `DATABASE_URL` (or `POSTGRES_URL`). Without one it answers 503 `no_database`. Migrations run during the build (`build:vercel` in `apps/web`).

- Every visitor gets a private guest account: `POST /api/auth/guest` → `{ token, user }`, with its own copy of the demo songs. Requests without a token get 401 `sign_in_required`. On other servers that route is 404 and no token means the one shared guest.
- Music and AI are the samples (`mock`), catalog songs are off.
- Recordings are stored in Postgres (`stored_audio`), up to 4 MB each.

Local development is unchanged: the web app talks to `http://localhost:8787`.

## Errors

Every error uses the same shape:

```json
{ "error": { "code": "validation_error", "message": "Some fields are missing or invalid.",
             "details": [{ "path": "thoughts", "message": "Tell us a little more (at least 3 characters)." }] } }
```

| Status | `code` | When |
|---|---|---|
| 400 | `validation_error` (with `details`), `invalid_json`, `section_not_found`, `no_lyrics` | Bad input |
| 401 | `invalid_credentials` | Wrong email or password |
| 402 | `out_of_credits` (`details`: the `billing` object) | `POST /api/songs/draft` on the free plan with no credits left today |
| 409 | `idempotency_key_used` | `POST /api/songs/draft` replayed with an `Idempotency-Key` whose song has since been deleted |
| 401 | `invalid_token` | Bearer token unknown, expired or logged out. Drop it and sign in again (or continue as guest). |
| 403 | `sign_in_required` | Any `/api/ideas`, `/api/shayari/*` (but suggest), `/api/history` call, archiving / picturing a song, or saving a browser for notifications, without a token (the old shared guest) |
| 404 | `not_found` | Unknown song, job, take, exercise or route, or one that belongs to another user |
| 409 | `song_generating` | Editing a song while its job runs |
| 409 | `email_taken` | Sign-up with an email that already has an account |
| 409 | `no_voice_profile` | `GET /api/coach/plan` or a consent audio upload before the voice test |
| 400 | `empty_audio` | Take or consent audio upload with an empty body |
| 413 | `payload_too_large` | Body over 5 MB (take and consent audio: over `MAX_AUDIO_MB`) |
| 409 | `idea_changed` (`details`: `{ current }`) | Saving an idea that was changed or deleted somewhere else |
| 413 | `idea_too_large` | An idea's `form` over 256 KB |
| 413 | `picture_too_large`, `design_too_large` | A song picture design or a shayari card design over 16 KB of JSON |
| 415 | `unsupported_media_type` | Take or consent audio upload that isn't an accepted audio type |
| 422 | `ai_refused` | Claude declined the request. The message is user-friendly and can be shown as is. |
| 422 | `not_enough_voice` | Voice test had fewer than 2 steady held notes |
| 502 | `ai_bad_output`, `ai_auth`, `ai_error` | Claude answer unusable, or server misconfigured |
| 502 | `storage_error` | Audio storage (disk / S3 / R2) failed. Retry later. |
| 503 | `ai_busy` (+ `Retry-After` header), `ai_unavailable` | Rate limited, overloaded or unreachable. Retry later. |

## Endpoints

### Users and auth
Send `Authorization: Bearer <token>` on every request. Before sign-up a client gets a **guest of its own** from `POST /api/auth/guest` (`isGuest: true`, no email), so nothing a guest makes is anyone else's. Signing up with the guest's token turns that guest into the account, keeping everything; signing in to another account leaves the guest as it was. Guests unseen for 90 days are deleted with their data and stored audio (src/accounts.ts, every 6 hours). **Without a token a request acts as the old shared guest user** (older app versions; the demo songs belong to it); it cannot store a voice recording or make own-voice songs (403 `sign_in_required`). All data (songs, takes, jobs, voice profile, plan) is per user: other users' ids return 404. Passwords are hashed with scrypt; only sha256(token) is stored; account sessions last 30 days, guest sessions 400.

- `POST /api/auth/guest` → 201 `{ token, user }`: a new guest. 429 `too_many_guests` (with `Retry-After`) after 30 from one address in an hour.

- `POST /api/auth/signup` `{ email, password (≥ 8), displayName? }` → 201 `{ token, user }`. With a guest's token the guest becomes the account (same id; the guest token stops working); with an account's token 409 `signed_in`.
- `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `POST /api/auth/logout` → 204 (ends the session of the token sent)
- `GET /api/me` → `{ user: { id, email, displayName, plan, songCredits, streakDays, isGuest }, voiceProfile: VoiceProfile | null, billing }`
- `GET /api/billing` → `billing` alone: `{ plan, songCredits, unlimited, songCost, canCreateSong, dailyFreeCredits, creditsResetAt }`
- `PUT /api/profile/voice` → `VoiceProfile`. Body: the `profile` from `/api/voice/analyze` (or any VoiceProfile fields; `userId` and `updatedAt` are set by the server). Draft, take and plan endpoints use the stored profile when the body has none. After each take, `accuracy` becomes the average pitch score of the last 10 takes.
- `DELETE /api/profile/voice` → 204. Also deletes the stored consent recording.
- `GET /api/progress?days=14` → `ProgressPoint[]`, one per day with takes (oldest first): `accuracy` = mean take pitch score, `minutes` = sung time, `rangeSemitones` from the voice profile.

### Billing (src/billing.ts)
**Off by default (`BILLING_ENABLED` unset): everything is free.** Songs cost 0, nobody gets a 402, and `billing.enabled` is `false` so clients hide credit counts and upgrade prompts. The rules below apply once `BILLING_ENABLED=1`.

No payment provider yet; the plan changes only in the database (`Repo.setPlan`, the hook for a future payment webhook).
- **Creating a song costs 1 credit on the free plan, 0 on Pro.** The credit is spent by `POST /api/songs/draft`, atomically with saving the song (Postgres: the user row is locked; a `credit_events` row ties the charge to the song). A failed AI call spends nothing.
- **One charge per song.** Editing, `regenerate-section` and (re)generating the song's music are free. Deleting a song doesn't refund it.
- **Retries:** send `Idempotency-Key: <uuid>` with the draft. A repeat with the same key (even concurrently, even at 0 credits) returns the first song with 200 and `Idempotent-Replayed: true`, without writing or paying again. Keys are per user.
- **Free credits top up to 3 at 00:00 UTC** (not cumulative: a bigger balance is kept as is). `songCredits` in responses is always the balance after today's top-up.

### `GET /health`
`{ "ok": true, "aiMode": "off", "musicProvider": "mock", "time": "…" }`

### `POST /api/songs/draft` → 201 `Song`
With billing on, spends a song credit (see Billing) and returns 402 `out_of_credits` when none are left. Optional `Idempotency-Key` header.
Body: `CreateSongInput`, plus an optional `voiceProfile` (`VoiceProfile`), which is used to pick the key.
```json
{ "thoughts": "Missing my best friend who moved to Toronto", "mood": "nostalgic", "genre": "bollywood",
  "language": "hinglish", "isDuet": true, "tempo": "slow", "rhythm": "dadra", "light": true,
  "voiceProfile": { "...": "optional" } }
```
`genre` is one of 36 styles (`GENRES` in `packages/shared`; `GENRE_GROUPS` groups them by music type): Pop and dance: `pop`, `dancePop`, `edm`, `house`, `disco`; Bollywood: `bollywood`, `bollywoodRomantic`, `bollywoodDance`, `bollywood90s`, `retroBollywood`; Ghazal and Sufi: `ghazal`, `filmiGhazal`, `modernGhazal`, `sufiGhazal`, `qawwali`, `sufiRock`; Folk and regional: `bhangra`, `punjabiPop`, `garba`, `rajasthaniFolk`, `baul`, `indieFolk`; Classical and devotional: `hindustani`, `thumri`, `bhajan`, `indianFusion`; Rock and acoustic: `rock`, `softRock`, `acoustic`, `country`, `blues`; Chill and urban: `lofi`, `rnb`, `hipHop`, `jazz`, `reggae`. `rhythm` (default `auto`) is `keherwa`, `dadra`, `rupak`, `teentaal`, `straight`, `swing` or `waltz`. `auto` picks dadra for classical and filmi ghazals, keherwa for modern and sufi ghazals, and plain 4/4 for everything else. `light: true` (default `false`) asks for a soft, sparse arrangement. All three go into the lyric prompt (ghazals are written as couplets with radif and qafia) and into the ACE-Step caption and time signature.
Returns a `Song` with `status: "draft"`, id `song-<uuid>`, and lines built with `buildLines` (ids `<songId>-l<i>`, timings, melody notes). Every line has `part`. Solo songs are all `"both"`.
In live mode Claude writes the title, the sectioned lyrics in the requested language (Hindi in Devanagari, Punjabi romanized, Hinglish in Latin script), the parts and the key. The whole story goes to the AI (up to 2000 characters) and it follows what the person asks of the song (one mukhda and two antaras, rhyme, dedication, …). With AI off: 503 `ai_not_configured`, unless the request brings its own `lyrics`.

Create-song options:
- `lyrics` (`{ title, lines: [{ section, text, part }] }`): what the user picked from `/api/songs/suggest`, edited or typed. The AI writes nothing; the title and lines are kept as sent and only get timings, melody and a key. `thoughts` is still required (send the title when there was no thought).
- `instruments` (up to 8 of `drums tabla dholak harmonium sitar santoor sarangi shehnai flute guitar piano strings bass synth`, default `[]`): replace the genre's default instruments in the ACE-Step caption ("…, featuring tabla, dholak and flute, …") and are mentioned in the lyric prompt. Empty: the genre decides, caption unchanged. With `light: true` the light wording stays, however many instruments.
- `ownVoice` (default `false`): generate the vocals in the user's voice (see [Own voice](#own-voice)). Without a stored consent recording on the voice profile: 409 `no_voice_recording`.

### `POST /api/songs/suggest` → `{ suggestions: SongLyrics[], generationId }`
`{ thoughts, mood, genre, language, isDuet, count?, songId? }` (`count` 2 to 5, default 4; `songId`: the song the lyrics are for, kept in the history). The answer is recorded in the [history](#generation-history); `generationId` is its id (null for the old shared guest, or if recording failed: that never fails the call). Free (no credit). Returns exactly `count` different takes on the thought, each `{ title, lines: [{ section, text, part }] }` with no timings; send the chosen one back as `lyrics` to `/api/songs/draft`.
Live mode makes one structured call (`src/ai/prompts.ts`, `SUGGEST_SYSTEM`): each take finds its own angle in the story, tells the whole story and follows what the person asked of the song, with its own title, hook and images, normally 12–28 lines (max 40), parts as in drafting (solo: all `"both"`). Ghazal styles come as couplets with a radif refrain, a different radif per take. Takes with fewer than 4 lines or a title / opening line repeated from an earlier take are dropped; if fewer than `count` remain the call fails with 502 `ai_bad_output` ("The AI returned only 3 of 4 lyric ideas…"). With AI off: 503 `ai_not_configured`.

### `POST /api/transcribe` → `{ text }`
Speech to text for the idea box. Body: raw audio (`audio/*`, max 5 MB) or multipart field `audio`. The text is in the language that was spoken (not translated). The recording goes to OpenAI and is not stored here. Needs `AI_MODE=live` and `OPENAI_API_KEY` with either `AI_PROVIDER`; otherwise 503 `transcribe_not_configured`. 422 `no_speech` when no words come back; clients should not send silence, the model makes up words for it.

### `GET /api/songs` → `Song[]` (newest first) · `GET /api/songs/:id` → `Song` · `DELETE /api/songs/:id` → 204 (its takes and jobs go too)
Archived songs are left out of the list; `?archived=include` lists all, `?archived=only` only the archived ones. `GET /api/songs/:id` returns a song either way.

### `PUT /api/songs/:id/archive` `{ archived: boolean }` → `Song` · `PUT /api/songs/:id/picture` `{ picture: object | null }` → `Song`
`Song.archived` (default `false`) and `Song.picture` (default `null`) change only through these two routes; `PUT /api/songs/:id` and generation keep them. `picture` is the song picture's design draft in the client's own shape, returned as sent; at most 16 KB of JSON (413 `picture_too_large`), never photos. Not for the old shared guest (403 `sign_in_required`); another user's song is 404.

### `PUT /api/songs/:id` → `Song`
Send any subset of `title, key, bpm, mood, genre, rhythm, light, language, isDuet, coverGradient, lines[{section,text,part}]`. Sending the whole `Song` back is fine: `id`, `status`, `audio` and `createdAt` are ignored, and so are line `id`/`startMs`/`notes`. When the words, parts or sections of `lines`, `bpm` or `isDuet` change, the server runs `relayoutSong`, so ids and timings are recomputed; unchanged lines keep their times. If a `ready` song's lyrics, parts, bpm or duet flag change, it goes back to `draft` and loses its `audio`, so generate again.

### `POST /api/songs/:id/regenerate-section` → `Song`
`{ "section": "chorus", "instruction": "more hopeful" }`. Rewrites the **first** contiguous block of that section kind and keeps its part pattern. The song becomes `draft`.

### `POST /api/songs/:id/generate` → 202 `{ jobId, status, existing }`
Starts music generation. The song becomes `generating`. If a job is already running for the song, its `jobId` comes back with `existing: true`.

### `GET /api/jobs/:id` → `JobView`
```json
{ "id": "job-…", "songId": "song-…", "status": "running", "progress": 63, "step": "recording_voices" }
{ "id": "job-…", "songId": "song-…", "status": "done", "progress": 100, "step": "done", "song": { "status": "ready", "audio": {
    "instrumental": "http://localhost:8787/api/audio/mock/song-…/instrumental.wav",
    "full": "…/full.wav", "maleVocal": "…/male.wav", "femaleVocal": "…/female.wav" } } }
```
`status`: `queued | running | done | failed` (with `error` when failed; the song returns to `draft`). `step`: `composing → recording_voices → splitting_parts → done` (own-voice songs: `… → splitting_parts → converting_voice → done`). When the AI singer left out much of the lyrics, the song is sung once more: `step` may go back to `recording_voices` (from about 88%) and then `splitting_parts` again. Progress only goes up. Poll about once a second.

### `POST /api/songs/:id/audio/variant` → `{ transpose, tempo, audio }`
`{ "transpose": -2, "tempo": 0.9 }` (`transpose` is an integer from -12 to 12; `tempo` runs from 0.5 to 2 and defaults to 1). Returns the song's `instrumental`, `maleVocal` and `femaleVocal` stems in that key and at that speed, with the pitch kept, so the studio's backing follows the singer. The first request for a combination renders it on the stem-split service (`POST /shift`). This takes a few seconds per stem, and the request waits. After that the files are stored next to the originals as `<stem>.k-2.t90.mp3` and listed in `songs/<id>/variants.json`. Concurrent requests share one render. With no change, the original URLs come back. Variants are deleted when the song is regenerated or deleted. Stretched audio runs on `songMs / tempo`. Errors:
- 409 `no_audio`: the song isn't `ready`.
- 409 `no_stored_audio`: the stems aren't in our storage (e.g. mock songs).
- 503 `variants_unavailable`: no `STEM_SPLIT_URL`.
- 502 `variant_failed`: the render failed.

### `GET /api/ideas` → `Idea[]` (last changed first) · `PUT /api/ideas/:id` → `Idea` · `DELETE /api/ideas/:id` → 204
What people write on the Create screen, saved as they type. Not for the shared guest (no token: 403 `sign_in_required`); the web keeps a guest's ideas on the device.
An `Idea` is `{ id, form, songId, createdAt, updatedAt }` (`packages/shared/src/ideas.ts`). `id` is a UUID the client makes, `form` is any JSON object up to 256 KB and is returned exactly as sent.
PUT sends `{ form, songId, createdAt, updatedAt, baseUpdatedAt }`. `baseUpdatedAt` is the `updatedAt` the client last synced, or `null` for an idea the server has never had. If the stored idea is not that version (or was deleted), nothing is saved: 409 `idea_changed` with `details.current` (the stored idea, or `null`). Sending the same save again is fine. `updatedAt` must be later than `baseUpdatedAt`, so use `max(now, base + 1 ms)`: device clocks differ. `createdAt` keeps its first value. DELETE answers 204 even when the idea is already gone.

### Shayari
- `POST /api/shayari/suggest` `{ thoughts, lines: 2|4|6|8, theme?, style?, language?, ghazal?, penName?, count? }` → `{ suggestions: ShayariText[], generationId }`. Open to everyone; recorded in the history like lyric suggestions. Each `ShayariText` is `{ title, lines, glossary, highlights }`: `highlights` are 1–3 words or short phrases the AI picked as carrying the feeling, each copied from one of the lines; the server drops any that are not in the lines (`pickShayari`).
- `GET /api/shayari` → `Shayari[]` (last changed first; archived ones left out unless `?archived=include|only`) · `GET /api/shayari/:id` → `Shayari` · `DELETE /api/shayari/:id` → 204.
- `PUT /api/shayari/:id` → `Shayari`: creates or replaces it (`id` a UUID the client makes). Body as `SaveShayariInput`; `highlights` default `[]`, `design` up to 16 KB (413 `design_too_large`). `status: 'draft' | 'final'` and `archived: boolean` are optional: left out, the stored values stay (a new one is `'final'`, not archived).
- `PUT /api/shayari/:id/archive` `{ archived: boolean }` → `Shayari` (only the flag changes; `updatedAt` stays).
- Shayari saved before these fields existed read as `status: 'final'`, `archived: false`, `highlights: []`.
- All but suggest: 403 `sign_in_required` for the old shared guest; device guests (`POST /api/auth/guest`) and accounts are fine.

### Generation history
Every successful `POST /api/songs/suggest` (`kind: 'lyrics'`) and `POST /api/shayari/suggest` (`kind: 'shayari'`) is kept as a `Generation` (`packages/shared/src/history.ts`): `{ id, kind, prompt, output, songId, archived, createdAt }`, where `prompt` is the validated request body and `output` exactly what the call answered (without `generationId`). Table `generations` (migration 0012).
- `GET /api/history?kind=lyrics|shayari&archived=include|only&before=<createdAt>` → `{ generations: Generation[] }`, newest first, at most 100; for the next page pass the last one's `createdAt` as `before`. Archived ones are left out unless asked for.
- `PUT /api/history/:id/archive` `{ archived: boolean }` → `Generation`. Another user's id: 404.
- Not for the old shared guest (403 `sign_in_required`), whose suggestions are not recorded (`generationId: null`); device guests and accounts have one.

### Push notifications (src/push.ts)
`GET /api/push/key` → `{ publicKey }` · `POST /api/push/subscriptions` (the browser's `PushSubscription.toJSON()`) → 204 · `DELETE /api/push/subscriptions` `{ endpoint }` → 204 · `POST /api/push/test` → `{ sent }`

The owner's browsers are told when a song is ready or failed, and when a catalog import finishes. The message is JSON `{ title, body, url, tag }` (`src/notify.ts`), shown by the website's service worker (`apps/web/public/sw.js`). A browser belongs to whoever saved it last (a new sign-in there takes it over); each user keeps their 10 newest. Only endpoints of the browsers' push services are accepted (FCM, Mozilla, Apple, Windows): the server posts to them. The shared guest can't subscribe (403). The test message is limited to 10 an hour. 503 `push_unavailable` where push is off (the serverless app).

Messages are signed with a VAPID key pair: `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` if set, else one made on the first start and kept in `app_settings`. Keep it: browsers subscribed with one key can't be reached with another. The subject is `VAPID_SUBJECT`, else `PUBLIC_BASE_URL` if https, else https://melody.aashita.ai (Apple refuses localhost).

### `GET /api/catalog/search?q=…` → `CatalogHit[]`
Up to 10 existing songs from YouTube for the query (2–120 characters; "song" is added unless the query already says song / lyrics / audio). Each hit: `{ videoId, title, artist, originalTitle, durationMs, thumbnailUrl }`, with the title cleaned of "Full Video", "Lyrical", label names and film credits. Videos over 12 minutes, under a minute, and live streams are left out. 503 `catalog_unavailable` without `STEM_SPLIT_URL`; 502 when yt-dlp fails. See [Catalog songs](#catalog-songs).

### `POST /api/catalog/songs` `{ videoId }` → 201 `{ song, jobId }`
Imports a hit (free, no credits). The song comes back at once with `source: "catalog"`, `catalog` info, `status: "generating"` and no lines; poll `GET /api/jobs/:jobId` (steps `downloading → splitting_parts → done`). 404 when the video is gone, 422 `too_long` over 12 minutes, 503 without the catalog. A catalog song's lines, `bpm` and `isDuet` can't be edited (409 `catalog_song`).

### `GET /api/audio/mock/:songId/{instrumental|full|male|female}.wav`
Small synthesized 8 kHz WAVs: a click track, plus sine-tone guide vocals that follow each line's melody. The male and female tracks are gated per part by the duet gating function. They are placeholders for the real audio.

### `POST /api/voice/analyze` → analysis + `profile`
`{ "samples": [{ "tMs": 0, "hz": 110.2 }, { "tMs": 10, "hz": null }, …] }` (raw pitch-detector output from the voice test, up to 90k samples).
```json
{ "lowestMidi": 43, "highestMidi": 64, "comfortLowMidi": 45, "comfortHighMidi": 61, "voiceType": "bass",
  "stability": 100, "rangeSemitones": 21,
  "notes": { "lowest": "G2", "highest": "E4", "comfortLow": "A2", "comfortHigh": "C#4" },
  "heldNotes": 7, "voicedMs": 4800,
  "profile": { "userId": "local", "lowestMidi": 43, "...": "a VoiceProfile with accuracy 0, consentVerified false" } }
```
Only steady held notes (≥ 200 ms, within ±0.75 semitone) count, so slides, cracks and blips are ignored. An isolated top or bottom note more than 9 semitones from the rest (octave errors) is dropped. The comfort range is inset about 8% at the bottom and 12% at the top. `voiceType` comes from `classifyVoice`.

### `POST /api/takes` → 201 `Take`
```json
{ "songId": "song-…", "choice": "male", "transpose": 0, "samples": [{ "tMs": 5100, "hz": 196.0 }],
  "durationMs": 61000, "voiceProfile": { "...": "optional, improves live tips" }, "audioUrl": "optional" }
```
`samples` use the song timeline (ms from song start, before tempo changes). The take is scored with the shared `scoreTake(song.lines, samples, choice, transpose)` and stored. In live mode Claude replaces `score.tips` with 2–3 personalised tips. If that call fails, the rule-based tips stay and the take is still saved.

### `GET /api/takes?songId=…` → `Take[]` (newest first; omit `songId` for all) · `GET /api/takes/:id` → `Take`
Stored takes also carry `transpose`.

### `PUT /api/takes/:id/audio` → `Take` (also `POST`)
Uploads (or replaces) the take's recording and sets its `audioUrl`. Same auth as the other take routes: another user's take is a 404. Send either
- the raw bytes with an audio `Content-Type` (`curl -X PUT --data-binary @take.webm -H 'Content-Type: audio/webm' …`), or
- `multipart/form-data` with the file in an `audio` (or `file`) field.

Accepted types (parameters like `;codecs=opus` are ignored): `audio/webm`, `audio/ogg`, `audio/opus`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/mpeg`, `audio/wav` (`audio/wave`, `audio/x-wav`), `audio/flac`. Limit `MAX_AUDIO_MB` (default 20 MB). Each upload gets a new key `takes/<takeId>-<stamp>.<ext>`; the previous object is deleted. Deleting a song deletes its takes' audio too.

### `PUT /api/profile/voice/consent-audio` → `VoiceProfile` (also `POST`)
Uploads (or replaces) the voice test's consent recording (the user reading the consent phrase) and sets the stored profile's `consentAudioUrl`. Same bodies (raw audio or multipart `audio`/`file` field), accepted types, `MAX_AUDIO_MB` limit and errors (400 `empty_audio`, 413, 415, 502 `storage_error`) as take audio. 409 `no_voice_profile` until `PUT /api/profile/voice` has saved a profile, so upload after saving it. Each upload gets a new key `consent/<userId>-<stamp>.<ext>` and the previous recording is deleted; `DELETE /api/profile/voice` deletes it too. `PUT /api/profile/voice` keeps the stored `consentAudioUrl` when the body has none (or `null`), so a re-test doesn't lose it.
```
curl -X PUT --data-binary @consent.wav -H 'Content-Type: audio/wav' -H "Authorization: Bearer $TOKEN" http://localhost:8787/api/profile/voice/consent-audio
```

### `GET /api/media/<key>`
Serves stored audio (local storage, or S3/R2 without `S3_PUBLIC_BASE_URL`) with its content type and single `Range` support (206 / 416), so `<audio>` can seek. Unscoped like the mock audio, because players send no token; take keys contain the take's random id, consent keys (`consent/…`) the user's id and an upload timestamp.

### `GET /api/coach/plan` → `Exercise[]` · `PATCH /api/exercises/:id` `{ done }` → `Exercise`
Today's plan for the signed-in user, built from the stored voice profile and the last 20 takes on the first request of the day and stored (`done: false`). Later requests return the same plan; `?refresh=1` rebuilds it. 409 `no_voice_profile` before the voice test.

### `POST /api/coach/plan` → `Exercise[]` (stateless)
`{ "profile": VoiceProfile, "recentTakes": Take[] }` (up to 50). The tricky spots come from the takes' `score.trickySpots`. With AI off it uses deterministic rules: warm-up, pitch match, breath work (if stability is below 70 or there are 2+ late or missed lines), up to 2 tricky-spot drills, and range work one semitone past the comfortable top. Live mode lets Claude write the plan; the server then drops invented line ids and attaches the `notes`. `notes` are always generated for the comfortable range; tricky-spot notes are the line's melody, starting at 0 ms.

## Live mode

1. Put `AI_MODE=live` and either `ANTHROPIC_API_KEY=…` or `AI_PROVIDER=openai` + `OPENAI_API_KEY=…` in `apps/api/.env`, then restart. `/health` should report `"aiMode": "live"`. **Every draft, section rewrite, take and plan is now a paid call.**
2. Calls go to `client.beta.messages.parse` with:
   - `model: "claude-opus-5-5"`
   - structured output from Zod (`betaZodOutputFormat`)
   - `output_config.effort`: medium for lyrics, lyric suggestions and plans, low for take tips
   - the `server-side-fallback-2026-07-01` beta with `fallbacks: "default"`
   - no `thinking` param and no prefill

   Prompts are in `src/ai/prompts.ts`. The user's text is wrapped in tags; the lyric prompts follow what it asks of the song and ignore anything else.
3. Errors map as in the table above. A refusal is a 422 `ai_refused` with a friendly message.

`test/live.test.ts` covers the live path with a real SDK client whose `fetch` is stubbed. No network calls are made.

## Music generation

`src/music/provider.ts` defines the `MusicProvider` interface. `MockMusicProvider` is the default.

`AceStepMusicProvider` (`src/music/acestep.ts`, `MUSIC_PROVIDER=acestep`) costs nothing per song:

1. ACE-Step 1.5 turbo `text2music` renders the full song with vocals from our caption (genre, rhythm, light feel, mood, voices, language), lyrics with `[Verse 1 - male]`-style tags, BPM, key and duration. Output is WAV, since MP3 would need ffmpeg on the GPU box.
2. The stem-split service (`apps/stem-split`, Demucs `htdemucs`) reads that WAV from ACE-Step on the box itself and splits it into backing and vocals. For duets the API sends `computePartGates` windows and gets back the vocal gated into a male track and a female track. All tracks come back as 192 kbps MP3s, about 1.8 MB for 74 s.
3. The lines are timed from the vocal (`src/music/timing.ts`): Whisper large-v3 says roughly where each line is and writes down the words it hears, and the vocal pitch moves each line to the sung phrase there and gives its melody notes. Lines found among the heard words move to them (`src/music/heard-words.ts`); a line that is not among them, with no singing left for it, is skipped and takes no time (`startMs` equals `endMs`). Duet parts are then cut again at those times. Lines Whisper did not find go to the sung phrases that are left, by their syllables; when it found hardly any line, the phrases and syllables decide alone. If there is too little singing for the words or anything fails, the song keeps its planned times (2 bars per line); timing never fails a generation.
4. The MP3s are stored with `AudioStorage` under `songs/<songId>/` as `full`, `instrumental`, `maleVocal` and `femaleVocal`. A solo song puts its whole vocal in `maleVocal` and leaves `femaleVocal` unset. The previous generation's files are deleted, and so are the files of a deleted song.
5. When a singer changes key or tempo in the studio, `StemVariants` (`src/music/variants.ts`) renders the stems in that key and at that speed through stem-split `/shift` and caches them (see `POST /api/songs/:id/audio/variant`). Until they arrive, the client plays the synth backing.

Measured on an RTX 5060 Ti: a 74 s Hinglish duet takes well under a minute end to end (split about 7 s). Line timing adds about two to three times the song's own length on an Apple M5, more on a busy machine. Known limitations: a line that is not in the heard words can still be given singing that is no line (humming, a repeated line), and a song whose timing fails drifts from its karaoke lyrics.
 `ElevenLabsMusicProvider` (`src/music/elevenlabs.ts`) builds the documented `/v1/music/detailed` composition-plan request and the `/v1/music/stem-separation` request but never sends them. The header comment lists what was verified in the ElevenLabs docs and the `TODO(elevenlabs)` items that still need checking. The duet split (`src/duet.ts`, `computePartGates`) turns the vocal stem duration and the line timings into male and female gate windows. "Both" lines go to both tracks, and padding never reaches into the other part's lines.

### Style LoRAs

With `ACESTEP_STYLE_LORAS` set, a song is rendered with the LoRA of its genre's family (`src/music/style-lora.ts`, `GENRE_FAMILY`):

| Family | Genres |
| --- | --- |
| `rock` | rock, sufiRock |
| `punjabi` | bhangra, punjabiPop |
| `romantic` | bollywoodRomantic, filmiGhazal, modernGhazal, acoustic, softRock, bollywood90s |
| `dance` | pop, dancePop, edm, house, disco, bollywoodDance, hipHop |
| `classical` | ghazal, sufiGhazal, qawwali, hindustani, thumri, bhajan, indianFusion |

Every other genre, and a family with no LoRA in the setting, is rendered on the plain model. The ACE-Step server has one LoRA for all jobs, not one per job: it is switched with `POST /v1/lora/unload` and `POST /v1/lora/load` (+ `/v1/lora/scale`), and the server does not hold a switch back while a job is rendering or queued. So `AceStepClient.render` orders the renders itself: a render that needs another LoRA waits until every render in flight has finished, then the LoRA is switched, then it is sent. Renders that need the same LoRA go together, first come first served. Before each group it reads `GET /v1/lora/status`, so nothing is reloaded when the right LoRA is already on. A LoRA that fails to load leaves the plain model and the song is still made; that LoRA is not tried again for 5 minutes. Song takes, the extend / remix / replace tools (the song's genre) and `npm run samples` (each style's genre) use it; `npm run voices` renders on the plain model.

- A LoRA is a PEFT folder with `adapter_config.json` (or a LoKr `.safetensors`), on the GPU box's disk; a relative path is from the server's folder (`D:\songmate-acestep\ACE-Step-1.5`). The trainer (`apps/style-lora/train`) writes one to `output\<family>\final`. Write Windows paths with forward slashes (`D:/songmate-style/loras/v1/rock`): systemd's `EnvironmentFile` drops an unquoted backslash, and the config warns about a path that lost them.
- A path is loaded under a name made from it, so new weights at the same path are not picked up while the old ones are loaded: put a retrained LoRA in a new folder (e.g. `loras/v2`), or restart the ACE-Step server. It must be trained on the turbo DiT the server runs. No server flag is needed; LoRAs do not work with an INT8-quantized DiT (ours is not).
- The ordering is per process. Don't run `npm run samples` against the same server while the API makes songs with LoRAs on, or use the ACE-Step web UI's LoRA controls then.
- A switch takes a few seconds (the 4.8 GB DiT is restored from a CPU copy, then the LoRA is loaded; the log line `style LoRA on … in N s` gives the time). While a render waits its turn, its progress bar stands still.

## Own voice

A song created with `ownVoice: true` is sung in the user's own voice. The reference is the voice test's consent recording (`VoiceProfile.consentAudioUrl`, uploaded with `PUT /api/profile/voice/consent-audio`). Only `MUSIC_PROVIDER=acestep` does this; the mock provider ignores it. The logic is in `src/music/own-voice.ts`.

1. Before any GPU work, the API reads the recording from its own storage (any other URL is refused, never fetched) and converts it with ffmpeg **on the API host** to a 44.1 kHz mono 16-bit WAV: silence stripped (`silenceremove`), cut to 30 s. Under 1.5 s of voice left fails the job. webm, ogg, m4a, wav and the other stored audio types all work.
2. ACE-Step renders and stem-split separates the song as usual, but only the `instrumental` is kept from the split.
3. The job reports step `converting_voice` while the stem-split service's `POST /convert` (Seed-VC, with the split id and the reference WAV) re-sings the vocals. The API downloads the converted vocals and the converted full mix and stores them under `songs/<songId>/` as `…-voice-full.mp3` and `…-voice-vocals.mp3`.
4. `audio.full` is the converted mix and `audio.maleVocal` the converted vocals; `instrumental` is unchanged. For a duet, ffmpeg cuts the converted vocals locally into `maleVocal` and `femaleVocal` with the same `computePartGates` windows the split used (both parts are in the user's voice; the studio mutes whichever part they sing).

Any failure fails the job with an error that starts with `Couldn't sing it in your voice:`, e.g. "…: the voice service failed (Stem split /convert failed (HTTP 503): …)" or "…: ffmpeg is not installed on the API server." Files stored by the failed run are deleted and the song keeps its previous audio. ffmpeg comes from `FFMPEG_PATH` (default `ffmpeg` on `PATH`).

## Catalog songs

> **Private testing only.** Downloading songs from YouTube breaks YouTube's terms of service and the songs' copyright. This exists to try the sing-along experience with songs people know; it must not ship to the public without licences (and a licensed source instead of YouTube).

Search any song (Bollywood first), pick a version, and sing along to its backing while the pitch is tracked. On when `STEM_SPLIT_URL` is set and the stem-split service has `POST /split-audio?f0=1`; this machine needs `yt-dlp` and `ffmpeg` on the PATH (or `YTDLP_PATH` / `FFMPEG_PATH`). Code: `src/catalog/`.

- **Search** (`youtube.ts`): `yt-dlp --flat-playlist -J "ytsearch10:<q> song"`, run without a shell, 20 s timeout. Titles are cleaned up and the artist comes from singers named in the title, else the channel. A hit whose title YouTube localised into Devanagari is looked up again on import (`yt-dlp -J <url>`) to get the romanised title LRCLIB knows.
- **Import job** (`importer.ts`, `import_catalog` in `jobs.ts`), in this order:
  1. Synced lyrics from LRCLIB (`lrclib.ts`; generic User-Agent, only title / artist / length are sent). No synced lyrics → untimed words from LRCLIB, timed after step 3 (`align.ts` runs `apps/lyrics-align` on the separated vocal; up to 3 texts, the best fit wins; a median score under 0.3 fails the job because the words are not what is sung). No words at all → the job fails with "No lyrics were found for …" before anything is downloaded.
  2. `yt-dlp -f bestaudio` into a temp folder, then ffmpeg to 16-bit 44.1 kHz stereo FLAC (~30 MB for 4½ min). The folder is always removed.
  3. Stem-split `POST /split-audio?f0=1`: full, instrumental and vocals MP3s plus the vocal pitch (f0).
  4. Analysis (`analysis.ts`): of up to 6 LRCLIB candidates, the one whose line starts fit the vocal best, shifted by up to ±20 s for videos with a longer intro. Line ends stop at the next line, at 12 s, or 250 ms after the singing stops. Repeated lines are `chorus`, others `verse` (a lone first / last line 8 s apart is `intro` / `outro`). Text is capped at 200 characters.
  5. Parts from the vocal pitch: a duet shows two clusters of line pitches (≥ 6 semitones apart and either side of 300 Hz, or ≥ 3.5 semitones when the title names a man and a woman). Low lines are `male`, high lines `female`, lines with plenty of both `both`. Duets are then gated (`/gate`, `computePartGates`) into `maleVocal` and `femaleVocal`.
     Solo songs get `part: "both"` on every line (so any singer choice scores them) and store the vocal as `maleVocal` **or** `femaleVocal` by the singer's gender: singers of one gender named in the title win (Arijit Singh → male), else the vocal's median pitch against 300 Hz. Film singing sits far above speech, so the usual 165 Hz split would call most male playback singers female. When the other gender sings, the key can be moved with `POST /api/songs/:id/audio/variant` like any stored song.
  6. Melody notes from the f0: stable runs of ≥ 120 ms rounded to semitones, 40 ms consonant gaps bridged, same notes merged, octave-error blips dropped. Key by Krumhansl–Schmuckler over the notes; BPM is a rough guess from note onsets (90 when unsure); language from the lyrics' script and common words; mood from lyric keywords.
  7. The MP3s go into `AudioStorage` under `songs/<id>/` like ACE-Step songs, so key / tempo variants and song delete work the same. The song becomes `ready` with genre `bollywood`.
- **Progress**: `downloading` 0–32, `splitting_parts` 35–99, `done` 100. Any failure leaves the song a `draft` without audio and the job `failed` with a message for the user; stored files of a failed or deleted import are removed.

Known limits: the gender thresholds are set from what playback singers usually sing and still need checking on real f0 from many songs. LRCLIB timings come from a different release than the video, and the alignment only fixes a constant shift. The BPM is rough. Lyrics may come back in Devanagari when LRCLIB has nothing romanised.

## Storage

`Repo` (`src/repo.ts`) is the storage boundary; every user-owned call takes the user id. `PgRepo` (`src/db/pg-repo.ts`) is used when `DATABASE_URL` is set, `MemoryRepo` otherwise (and in most tests). The schema is `db/migrations/0001_init.sql`: users, sessions, voice_profiles, songs + song_lines, takes, exercises, jobs. Migrations are plain SQL files applied in name order and recorded in `schema_migrations`; add `0002_….sql` for changes, never edit an applied one. (`supabase/` holds the earlier Supabase draft of the schema and is no longer used.)

Take recordings go through `AudioStorage` (`src/storage/`): `LocalDiskStorage` by default, `S3Storage` for S3 / Cloudflare R2 (SigV4 signed with `node:crypto` + `fetch`, no SDK; `src/storage/sigv4.ts`, checked against AWS's published examples in `test/storage.test.ts`, which stubs `fetch`). The URL is stored in `takes.audio_url` (already in `0001_init.sql`); voice-test consent recordings go to the same storage under `consent/` and their URL is in `voice_profiles.consent_audio_url` (`0003_consent_audio.sql`). Generated song tracks still use provider/mock URLs.

**Switching to R2:** create a bucket and an R2 API token (Object Read & Write), then set `STORAGE=s3`, `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and optionally `S3_PUBLIC_BASE_URL` (bucket's public r2.dev URL or custom domain), and restart. Without a public URL the API proxies `GET /api/media/*` from the bucket. Existing local uploads aren't migrated: their URLs keep pointing at `/api/media/…`, which then reads from the bucket, so copy `data/uploads/takes/` into the bucket under `takes/` if you need them.

Postgres tests: `createdb songmate_test && TEST_DATABASE_URL=postgres://localhost:5432/songmate_test npm test -w api`. **They drop and recreate the `public` schema of that database.**

## Layout

```
src/index.ts          server entry (env, provider choice, seeding)
src/app.ts            routes, auth middleware, CORS, error mapping
src/auth.ts           password hashing, session tokens
src/billing.ts        plan/credit rules, BillingInfo, out_of_credits error
src/repo.ts           Repo interface + MemoryRepo
src/db/               pg-repo.ts (Postgres Repo), migrate.ts, migrate-cli.ts
src/schemas.ts        zod request schemas
src/ai/               claude.ts (SDK call + error mapping), prompts.ts, service.ts (OffAi / LiveAi)
src/coach.ts          rule-based plan, exercise notes, tricky spots
src/voice.ts          voice-test analysis
src/duet.ts           per-part gating
src/jobs.ts           job runner (song generation, catalog imports)
src/catalog/          catalog songs (private testing): yt-dlp search/download, LRCLIB lyrics, f0 analysis, import pipeline
src/music/            provider interface, mock provider, WAV synth, ACE-Step provider + stem-split client, ElevenLabs skeleton
src/storage/          AudioStorage: local disk, S3/R2 (SigV4), in-memory for tests
src/shared.ts         re-exports @songmate/shared (see note below)
```

Note: `packages/shared/package.json` has no `"type": "module"`, so a bare `import { … } from '@songmate/shared'` fails under Node and tsx with "does not provide an export named …". `src/shared.ts` imports the package's `src/*.ts` subpaths instead. Adding `"type": "module"` to the shared package would allow the bare import.
