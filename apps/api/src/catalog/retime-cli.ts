/**
 * `npm run retime -w apps/api -- <songId …|--all> [--dry-run]`: times the lines and words of catalog
 * songs already imported again from their vocal (retime.ts), as imports now do. Needs DATABASE_URL,
 * STEM_SPLIT_URL (for the vocal's pitch) and Whisper (apps/lyrics-align/README.md); without Whisper
 * the stored times are only moved onto the singing. Prints each song's line times before and after.
 */
import pg from 'pg';
import { loadConfig, loadTimingConfig } from '../config.ts';
import { PgRepo } from '../db/pg-repo.ts';
import { StemSplitClient } from '../music/split.ts';
import { whisperHear } from '../music/timing.ts';
import type { LyricLine } from '../shared.ts';
import { createStorage } from '../storage/index.ts';
import { retimeSong } from './retime.ts';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env: use the process environment
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const all = args.includes('--all');
const ids = args.filter((a) => !a.startsWith('--'));
const config = loadConfig();
if (!config.databaseUrl || !config.stemSplitUrl || (!all && !ids.length)) {
  console.error('Usage: npm run retime -w apps/api -- <songId …|--all> [--dry-run]   (needs DATABASE_URL and STEM_SPLIT_URL)');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
const repo = new PgRepo(pool);
const timing = loadTimingConfig();
if (!timing.python) console.warn('[retime] Whisper is not set up: the stored times are only moved onto the singing.');
const deps = {
  storage: createStorage(config),
  splitter: new StemSplitClient({ baseUrl: config.stemSplitUrl, apiKey: config.stemSplitApiKey }),
  hear: timing.python ? whisperHear(timing.python, timing.script, timing, () => {}) : undefined,
};

const sec = (ms: number) => (ms / 1000).toFixed(2).padStart(7);
const row = (l: LyricLine | undefined) => (l ? `${sec(l.startMs)}-${sec(l.endMs)} ${l.words ? `${l.words.length}w` : '--'}` : ' '.repeat(20));

try {
  const { rows } = all
    ? await pool.query<{ id: string; user_id: string }>(`select id, user_id from songs where source = 'catalog' and status = 'ready' order by created_at`)
    : await pool.query<{ id: string; user_id: string }>('select id, user_id from songs where id = any($1)', [ids]);
  for (const id of ids) if (!rows.some((r) => r.id === id)) console.error(`[retime] no song ${id}`);
  let failed = 0;
  for (const { id, user_id: userId } of rows) {
    const song = await repo.getSongById(id);
    if (!song) continue;
    const started = Date.now();
    try {
      const { lines, sync } = await retimeSong(song, deps);
      console.log(`\n${id} "${song.title}": ${song.lines.length} -> ${lines.length} lines, sync ${Math.round(sync.before * 100)}% -> ${Math.round(sync.score * 100)}%, ${((Date.now() - started) / 1000).toFixed(0)} s${sync.heard ? '' : ' (without Whisper)'}`);
      console.log('  #      before                 after                 text');
      for (let i = 0; i < Math.max(song.lines.length, lines.length); i++) {
        console.log(`  ${String(i).padStart(3)} ${row(song.lines[i])}  ${row(lines[i])}  ${lines[i]?.text ?? song.lines[i]?.text ?? ''}`);
      }
      if (!dryRun) {
        // Whisper takes minutes: lines fixed meanwhile (Fix timing, parts) win over this run.
        const now = await repo.getSongById(id);
        if (!now || JSON.stringify(now.lines) !== JSON.stringify(song.lines)) throw new Error('its lines changed while it was timed; not saved, run it again');
        await repo.saveSong(userId, { ...now, lines });
      }
    } catch (err) {
      failed++;
      console.error(`[retime] ${id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (dryRun) console.log('\n--dry-run: nothing saved.');
  process.exitCode = failed ? 1 : 0;
} finally {
  await pool.end();
}
