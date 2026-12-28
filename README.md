# SongMate (working name)

Turn your thoughts into a song, sing it as a duet with an AI partner (pick the male or female part), and get coached by an AI that knows your voice.

See [PLAN.md](PLAN.md) for the market research, feature list, architecture and milestones.

## Repo layout

```
apps/web        Next.js 16 website + web app
apps/api        Backend API (Hono, Node) used by the web app
packages/shared Types, design tokens, pitch detection (YIN), music maths, scoring, mock data
```

## Run it

```bash
npm install            # once, from the repo root

npm run web            # http://localhost:3000
npm run api            # backend on http://localhost:8787

npm test -w @songmate/shared   # unit tests for pitch detection, scoring, etc.
```

The microphone needs `localhost` or HTTPS in the browser. Use headphones in the sing studio so the backing track doesn't leak into the mic.

## Status

Day 1: all screens on web, running on mock data. Real in-browser pitch detection and scoring.
Next: Supabase (auth, DB, storage), an LLM lyrics API, and a music-generation provider. See PLAN.md §6.
