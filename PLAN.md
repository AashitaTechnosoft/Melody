# SongMate — Product & Build Plan

> Working name: **SongMate** (placeholder, easy to rename later).
> One app where a person turns their thoughts into a song, sings it with an AI partner (picking the male or female part), and gets coached by an AI that knows *their* voice.
> Platform: **website**, which also works on phones and can be installed as a web app.

---

## 1. Market analysis — what exists today (Dec 2026)

No single product covers the whole flow. Each competitor owns one slice:

| App | What it does well | What it lacks for us |
|---|---|---|
| **Suno** (v5.5) | Text/idea → full song with vocals. "Voices" (Mar 2026) lets Pro users upload 15 s–4 min of their own voice, with a consent check (match a prompted phrase). Custom models from own tracks. | No sing-along, no duet part selection, no coaching. No official public API. |
| **Udio / ElevenLabs Music / Mureka / MiniMax / Google Lyria 3** | Song generation; ElevenLabs has an API with section *inpainting* (edit lyrics of one part) and stem separation (2/4/6 stems). | Pure generation tools, not a singing experience. |
| **Smule / StarMaker** | Karaoke, duets (sing "your part" of a song, join others' duets), effects, social feed, live singing. | Fixed catalog only — you can't sing *your own* song. Coaching is minimal. |
| **Dueto / Wondera / Tunee** | AI duet creation: add a second AI voice next to your vocal; text-to-duet. | No lesson/coaching layer, no live sing-along. |
| **Yousician (Singing) / Vanido** | Structured lessons, real-time pitch detection, games. | Lessons are on their catalog, not your song. |
| **Sing Sharp / Singing Carrots / VOIS / Singing Coach AI** | Vocal range test, pitch accuracy, exercises adapted to range, a "vocal profile", "tricky spots" practice loops. | No song creation, no duets. |
| **BandLab** | Free multitrack recording, mixing, AI SongStarter, voice cleaner. | No duet parts, no coaching. |

**Our gap / USP:** *Create → Sing → Learn* in one loop, all centred on the user's **stored voice profile**:
the song is generated in the user's key/range, the user picks the male/female part, the AI sings the other part, and coaching is based on how the user actually sang *that* song.

---

## 2. Core features (the user's requirements)

### F1. Idea → Song (AI songwriting)
- User types or speaks their "thoughts" (a feeling, a story, a memory), then picks: **mood**, **genre**, **language** (English, Hindi, Hinglish, Punjabi, …), **tempo**, **duet or solo**.
- AI writes lyrics with structure (verse / pre-chorus / chorus / bridge) and **assigns each line to a part: Male, Female, or Both**.
- User can edit lyrics, regenerate one section, or swap which lines belong to which part.
- AI generates the full track: instrumental + guide vocals for each part.
- The song key is picked from the user's **voice profile**, so the song sits inside their range.

### F2. Voice profile (record and store your voice)
- **Onboarding voice test** (~2 min): sing a slide low→high, hold notes, read and sing a short phrase.
- Stored: lowest/highest comfortable note, **voice type** (bass / baritone / tenor / alto / mezzo / soprano), pitch stability, tone sample.
- **Consent step** (as Suno does): the user records a prompted phrase so we know the voice is theirs before any voice modelling.
- The profile updates automatically after every practice session.

### F3. Sing-along studio (play music + sing)
- Plays the instrumental plus the **AI partner vocal**. Karaoke lyrics scroll with line highlighting, coloured by part (blue = male, pink = female, purple = both).
- **Live pitch line**: target melody vs. the user's live pitch (like Yousician/Smule).
- Headphone detection and a latency calibration step.
- Records the user's vocal track, then mixes it with the music (volume, reverb, echo).
- Controls: transpose key (±6 semitones), tempo (0.75×–1.25×), A-B loop of a section.

### F4. Duet part selection (Male / Female)
- Before singing: **"I'll sing: Male part | Female part | Both | Solo full song"**.
- The AI sings the other part; the user's part is muted in the guide (or kept quiet with "guide vocal" on).
- Works in both directions: a female user can sing the female part with an AI male partner, and vice versa.
- *Later:* invite a friend to record the other part (open duet, like Smule).

### F5. AI vocal coach (personalised to the stored voice)
- After every take: **score** (pitch accuracy %, timing, stability), plus a per-line heatmap of where you were sharp, flat or late.
- **"Tricky spots"**: the AI finds the worst 2–3 phrases and builds loop drills for them, slowed down if needed.
- **Daily plan** generated from the voice profile: warm-ups, range-extension exercises, breath control, pitch-matching games.
- **"Hear it in your voice"** (phase 2): the AI demonstrates the correct phrase using the user's own consented voice model.
- Progress dashboard: range growth over time, accuracy trend, streaks.

### Extra features (from competitor research)
- Library: my songs, my takes, drafts.
- Share/export: audio (MP3/WAV) and short lyric video for Reels/Shorts.
- Stems download (vocals / instrumental) for creators.
- Vocal effects presets (studio, hall, auto-tune lite).
- Social (phase 3): public profile, open duets, likes, comments.
- Freemium: free daily song credits + paid plan (more songs, voice model, HD export).

---

## 3. Key user flows

1. **Onboarding** → sign up → voice test (range + consent) → "You're a Tenor, comfortable range C3–A4".
2. **Create** → write your thoughts → choose mood/genre/language/duet → AI drafts lyrics with parts → edit → generate music → song ready.
3. **Sing** → open the song → choose "I sing Male / Female" → headphones check → countdown → sing with live pitch → review take.
4. **Learn** → score + feedback → practise tricky spots → daily exercises → progress.

---

## 4. Screens

| # | Screen | Web |
|---|---|---|
| 1 | Welcome / sign in | ✅ (landing page + sign in) |
| 2 | Voice test (range + consent) | ✅ |
| 3 | Home (continue, daily plan, my songs) | ✅ (dashboard) |
| 4 | Create song (thoughts → options) | ✅ |
| 5 | Lyrics editor with part tags (M/F/Both) | ✅ |
| 6 | Generating / song ready | ✅ |
| 7 | Song detail + part picker | ✅ |
| 8 | Sing studio (karaoke + live pitch + record) | ✅ |
| 9 | Take review / score + feedback | ✅ |
| 10 | Coach (daily plan, exercises, tricky spots) | ✅ |
| 11 | Voice profile & progress | ✅ |
| 12 | Library | ✅ |
| 13 | Settings / plan | ✅ |

---

## 5. Technical architecture

```
music/                      (npm workspaces monorepo)
├── apps/
│   └── web/                Next.js (App Router) + Tailwind, TypeScript
│                           └── app/api/*  → backend API (phase 1)
├── packages/
│   └── shared/             types, design tokens, mock data,
│                           pitch detection (YIN), note/range maths, scoring
└── PLAN.md
```

### Frontend
- **Web:** Next.js + Tailwind, **Web Audio API** (`getUserMedia` + `AnalyserNode`) with the shared YIN pitch detector, so live pitch works in the browser today.
- **Shared package:** all business logic is plain TypeScript and used by the web app and the API: note↔frequency, voice-type classification, key selection, take scoring, mock data.

### Backend (phase 1 → 2)
- Start with **Next.js route handlers** as the API; split into a separate service when audio jobs grow.
- **Database + auth + file storage:** Supabase (Postgres, Auth, Storage for audio). Tables: `users`, `voice_profiles`, `songs`, `song_lines` (with `part`, start/end ms, target notes), `takes`, `take_scores`, `exercises`, `progress_events`.
- **Job queue** for long AI tasks (song generation, stems, analysis): Supabase queue / Inngest / BullMQ.

### AI services (to evaluate in week 1)
| Job | Option A | Option B |
|---|---|---|
| Lyrics + part assignment + coaching text | Claude (`claude-opus-5-5`), structured JSON output | — |
| Music generation with vocals | **ElevenLabs Music API** (has inpainting + stems) | MiniMax Music / Mureka / Lyria 3 |
| Stem separation (vocals / instrumental) | ElevenLabs stems endpoint | Demucs (self-hosted) |
| Melody / note extraction for the pitch line | Spotify **basic-pitch** (self-hosted) | CREPE |
| Pitch during singing | YIN in TypeScript (client side) | — |
| Voice model "hear it in your voice" (phase 2, with consent) | ElevenLabs voice cloning | RVC (self-hosted) |

**How the duet split works:**
1. The LLM writes lyrics and tags every line `male | female | both`.
2. The music model generates a duet using those tags in its prompt.
3. Stem separation gives `vocals` + `instrumental`.
4. Line timestamps (from the lyrics alignment) let us build **per-part vocal tracks** by gating the vocal stem by time window. That's enough because duet parts mostly alternate; "both" lines go to both tracks.
5. Sing mode plays `instrumental + other part's vocals (+ quiet guide of own part, optional)`.

### Safety & legal
- Voice data is personal: explicit consent, voice verification, delete-my-voice button, encrypted storage.
- No cloning of other people's or celebrity voices.
- Generated-music licence terms from the provider must allow commercial use by the user.

---

## 6. Milestones

| Phase | Scope | Status |
|---|---|---|
| **Day 1 (today)** | Plan + monorepo + **complete UI for all screens on web** with mock data; working **mic recording + live pitch detection on web**; voice range test logic; scoring logic in shared package | 🚧 in progress |
| Week 1 | Supabase auth + DB + storage; LLM lyrics API (real); pick a music provider and generate real songs; save takes | ⏳ |
| Week 2 | Duet split pipeline (stems + part gating); real take analysis + coach feedback | ⏳ |
| Week 3 | Coach daily plans, tricky-spot drills, progress charts; export/share | ⏳ |
| Week 4 | Payments, polish, beta + web deploy | ⏳ |
| Later | Voice model ("hear it in your voice"), open duets with friends, social feed | ⏳ |

**Realistic note on "80% today":** today we can finish the whole *front end* (every screen) and the in-browser audio core. Real AI song generation needs provider accounts and API keys, plus a backend, and takes a few days to integrate and tune.

---

## 7. Design direction
- Dark, stage-like theme (deep navy/black) with a warm accent gradient (pink → violet → orange).
- Part colours used everywhere: **Male = blue `#4F8CFF`**, **Female = pink `#FF5FA2`**, **Both = violet `#9B6BFF`**.
- Big, thumb-friendly controls in the sing studio. Lyrics are large and high contrast.
- Every screen works in portrait mobile and in a desktop layout (sidebar navigation on web).

---

## Sources (research, Dec 2026)
- Suno Voices (v5.5): https://help.suno.com/en/articles/11362369 · https://www.musicbusinessworldwide.com/suno-launches-v5-5-ai-model-with-voice-capture-and-personalization-features
- Smule: https://apps.apple.com/app/id509993510
- AI duet apps: https://apps.apple.com/nz/app/dueto-ai-duet-song-creator/id6630387692 · https://www.wondera.ai/tools/en/ai-duet-generator-tools · https://www.tunee.ai/music-generator/duet
- Vocal coach comparisons: https://singingcarrots.com/blog/top-7-ai-vocal-coaches/ · https://aitoolsbakery.com/blog/best-ai-vocal-coach-apps/ · https://preply.com/en/blog/best-singing-learning-apps/
- Music APIs: https://elevenlabs.io/blog/eleven-music-new-tools-for-exploring-editing-and-producing-music-with-ai · https://fal.ai/learn/tools/best-text-to-music-apis-2026 · https://musicgpt.com/blog/best-ai-music-apis-2026/
