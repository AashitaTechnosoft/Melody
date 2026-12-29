import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, draftInput, makeApp, profile, sleep } from './helpers.ts';
import { linesForChoice, midiToHz, scoreTake } from '../src/shared.ts';
import type { PitchSample, Song } from '../src/shared.ts';
import type { MusicProvider } from '../src/music/provider.ts';
import { GUEST_USER_ID } from '../src/repo.ts';

/** Samples that sing `choice` perfectly (optionally detuned by `cents`, with some lines skipped). */
function singSong(song: Song, choice: 'male' | 'female' | 'both' | 'solo', opts: { transpose?: number; cents?: number; skip?: Set<string> } = {}): PitchSample[] {
  const out: PitchSample[] = [];
  for (const line of linesForChoice(song.lines, choice)) {
    for (const n of line.notes) {
      for (let t = n.startMs; t < n.startMs + n.durMs; t += 20) {
        out.push({ tMs: t, hz: opts.skip?.has(line.id) ? null : midiToHz(n.midi + (opts.transpose ?? 0) + (opts.cents ?? 0) / 100) });
      }
    }
  }
  return out;
}

async function draft(call: ReturnType<typeof makeApp>['call'], over: Record<string, unknown> = {}) {
  const r = await call('POST', '/api/songs/draft', { ...draftInput, ...over });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json as Song;
}

test('"both" sings every line of a duet, even when no line is marked both', () => {
  const line = (id: string, part: 'male' | 'female', startMs: number) =>
    ({ id, section: 'verse' as const, text: id, part, startMs, endMs: startMs + 1000, notes: [{ midi: 60, startMs, durMs: 1000 }] });
  const lines = [line('a', 'male', 0), line('b', 'female', 1000)];
  assert.deepEqual(linesForChoice(lines, 'both'), lines);
  assert.deepEqual(linesForChoice(lines, 'male'), [lines[0]]);
  const samples = Array.from({ length: 100 }, (_, i) => ({ tMs: i * 20, hz: midiToHz(60) }));
  assert.equal(scoreTake(lines, samples, 'both').pitch, 100);
});

test('GET /health reports mock mode', async () => {
  const { call } = makeApp();
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.aiMode, 'mock');
});

test('POST /api/songs/draft (mock) returns a draft Song with parts and timings', async () => {
  const { call } = makeApp();
  const song = await draft(call);
  assert.match(song.id, /^song-[0-9a-f-]{36}$/);
  assert.equal(song.status, 'draft');
  assert.equal(song.isDuet, true);
  // Medium pop: the middle of pop's 96–124 bpm.
  assert.equal(song.bpm, 110);
  assert.ok(song.lines.length >= 4);
  const parts = new Set(song.lines.map((l) => l.part));
  assert.ok(parts.has('male') && parts.has('female') && parts.has('both'));
  for (const [i, l] of song.lines.entries()) {
    assert.equal(l.id, `${song.id}-l${i}`);
    assert.ok(l.endMs > l.startMs && l.notes.length > 0);
  }
  assert.ok(song.durationMs > song.lines.at(-1)!.endMs);

  const list = await call('GET', '/api/songs');
  assert.deepEqual(list.json.map((s: Song) => s.id), [song.id]);
  assert.equal((await call('GET', `/api/songs/${song.id}`)).json.title, song.title);
});

test('draft: solo songs are all "both"; a voice profile moves the key into range', async () => {
  const { call } = makeApp();
  const solo = await draft(call, { isDuet: false });
  assert.ok(solo.lines.every((l) => l.part === 'both'));
  const plain = await draft(call);
  const fitted = await draft(call, { voiceProfile: profile });
  assert.equal(plain.key, 'C major');
  assert.notEqual(fitted.key, 'C major');
  assert.match(fitted.key, /^[A-G]#? major$/);
});

test('validation errors return 400 with details', async () => {
  const { call } = makeApp();
  const r1 = await call('POST', '/api/songs/draft', { ...draftInput, thoughts: '', mood: 'grumpy' });
  assert.equal(r1.status, 400);
  assert.equal(r1.json.error.code, 'validation_error');
  const paths = r1.json.error.details.map((d: { path: string }) => d.path);
  assert.ok(paths.includes('thoughts') && paths.includes('mood'), paths.join());

  const r2 = await call('POST', '/api/songs/draft', '{not json');
  assert.equal(r2.status, 400);
  assert.equal(r2.json.error.code, 'invalid_json');

  const r3 = await call('POST', '/api/takes', { songId: 'x', choice: 'alto', samples: [{ tMs: -1, hz: 'loud' }] });
  assert.equal(r3.status, 400);
  assert.ok(r3.json.error.details.length >= 3);

  const r4 = await call('POST', '/api/voice/analyze', { samples: [] });
  assert.equal(r4.status, 400);

  const r5 = await call('POST', '/api/coach/plan', { profile: { ...profile, lowestMidi: 80 } });
  assert.equal(r5.status, 400);
});

test('404s use the same error shape', async () => {
  const { call } = makeApp();
  for (const [m, p] of [
    ['GET', '/api/songs/nope'],
    ['PUT', '/api/songs/nope'],
    ['POST', '/api/songs/nope/generate'],
    ['GET', '/api/jobs/nope'],
    ['GET', '/api/nothing-here'],
  ] as const) {
    const r = await call(m, p, m === 'GET' ? undefined : {});
    assert.equal(r.status, 404, `${m} ${p}`);
    assert.equal(r.json.error.code, 'not_found');
  }
  const t = await call('POST', '/api/takes', { songId: 'nope', choice: 'male', samples: [] });
  assert.equal(t.status, 404);
});

test('PUT /api/songs/:id re-lays out edited lyrics and keeps locked fields', async () => {
  const { call } = makeApp();
  const song = await draft(call);
  const lines = song.lines.map((l) => ({ section: l.section, text: l.text, part: l.part }));
  lines.splice(1, 1); // delete a line
  lines[0] = { ...lines[0], text: 'A brand new first line', part: 'female' };
  const r = await call('PUT', `/api/songs/${song.id}`, { ...song, id: 'hacked', status: 'ready', title: 'New Title', lines });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s = r.json as Song;
  assert.equal(s.id, song.id);
  assert.equal(s.status, 'draft');
  assert.equal(s.title, 'New Title');
  assert.equal(s.lines.length, song.lines.length - 1);
  assert.equal(s.lines[0].text, 'A brand new first line');
  assert.equal(s.lines[0].part, 'female');
  assert.equal(s.lines[1].id, `${song.id}-l1`);
  assert.equal(s.lines[1].startMs, song.lines[1].startMs, 'timings recomputed for the shorter song');
  assert.ok(s.durationMs < song.durationMs);
});

test('a generated song gets the line times of its audio; saving it unchanged keeps them, new words drop them', async () => {
  const timing: MusicProvider = {
    name: 'timing',
    async generate(song, onProgress) {
      await onProgress({ step: 'splitting_parts', progress: 70 });
      return { audio: { full: 'http://x/f.mp3' }, lines: song.lines.map((l, i) => ({ ...l, startMs: 1000 + i * 4000, endMs: 4500 + i * 4000, notes: [{ midi: 60, startMs: 1000 + i * 4000, durMs: 500 }] })) };
    },
  };
  const { call } = makeApp({ provider: timing });
  const song = await draft(call);
  await call('POST', `/api/songs/${song.id}/generate`);
  await sleep(20);
  const ready = (await call('GET', `/api/songs/${song.id}`)).json as Song;
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.lines.map((l) => l.startMs), song.lines.map((_, i) => 1000 + i * 4000));
  assert.equal(ready.lines[0].notes.length, 1);

  const bare = ready.lines.map((l) => ({ section: l.section, text: l.text, part: l.part }));
  const same = (await call('PUT', `/api/songs/${song.id}`, { title: 'Renamed', lines: bare })).json as Song;
  assert.equal(same.status, 'ready');
  assert.deepEqual(same.lines, ready.lines);

  const changed = (await call('PUT', `/api/songs/${song.id}`, { lines: bare.map((l, i) => (i ? l : { ...l, text: 'Other words here' })) })).json as Song;
  assert.equal(changed.status, 'draft');
  assert.equal(changed.audio, undefined);
  assert.equal(changed.lines[1].startMs, song.lines[1].startMs, 'back to the planned times');
});

test('PUT /api/songs/:id keeps the tempo inside the genre range', async () => {
  const { call } = makeApp();
  const rock = await draft(call, { genre: 'rock', tempo: 'slow', mood: 'romantic' });
  assert.equal(rock.bpm, 122, 'slow rock is still rock');

  const slowed = (await call('PUT', `/api/songs/${rock.id}`, { bpm: 76 })).json as Song;
  assert.equal(slowed.bpm, 116, 'rock goes no slower than 116 bpm');
  assert.ok(slowed.lines[1].startMs > rock.lines[1].startMs, 'relaid out at the new tempo');

  const ghazal = (await call('PUT', `/api/songs/${rock.id}`, { genre: 'ghazal' })).json as Song;
  assert.equal(ghazal.bpm, 80, 'a new genre brings the tempo into its range');
  const same = (await call('PUT', `/api/songs/${rock.id}`, { title: 'Renamed' })).json as Song;
  assert.equal(same.bpm, 80);
});

test('PUT /api/songs/:id: a song made before the genre ranges keeps its tempo and audio when sent back whole', async () => {
  const { call, repo } = makeApp();
  const song = await draft(call, { genre: 'rock' });
  const old: Song = { ...song, bpm: 76, status: 'ready', audio: { full: 'https://example.test/full.mp3' } };
  await repo.saveSong(GUEST_USER_ID, old);
  const r = (await call('PUT', `/api/songs/${song.id}`, { ...old, title: 'Renamed' })).json as Song;
  assert.equal(r.bpm, 76);
  assert.equal(r.status, 'ready');
  assert.ok(r.audio?.full);
});

test('POST /api/songs/:id/regenerate-section replaces only that section', async () => {
  const { call } = makeApp();
  const song = await draft(call);
  const r = await call('POST', `/api/songs/${song.id}/regenerate-section`, { section: 'chorus', instruction: 'more hopeful' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s = r.json as Song;
  const before = song.lines.filter((l) => l.section === 'chorus');
  const after = s.lines.filter((l) => l.section === 'chorus');
  assert.equal(after.length, before.length);
  assert.notDeepEqual(after.map((l) => l.text), before.map((l) => l.text));
  assert.deepEqual(after.map((l) => l.part), before.map((l) => l.part), 'part pattern kept');
  assert.deepEqual(
    s.lines.filter((l) => l.section !== 'chorus').map((l) => l.text),
    song.lines.filter((l) => l.section !== 'chorus').map((l) => l.text),
  );
  const missing = await call('POST', `/api/songs/${song.id}/regenerate-section`, { section: 'bridge' });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'section_not_found');
});

test('generate → poll job → song ready with audio (mock provider)', async () => {
  const { call } = makeApp();
  const song = await draft(call);
  const g = await call('POST', `/api/songs/${song.id}/generate`);
  assert.equal(g.status, 202);
  assert.match(g.json.jobId, /^job-/);
  const again = await call('POST', `/api/songs/${song.id}/generate`);
  assert.equal(again.json.jobId, g.json.jobId, 'a second request joins the running job');
  assert.equal(again.json.existing, true);
  assert.equal((await call('GET', `/api/songs/${song.id}`)).json.status, 'generating');
  assert.equal((await call('PUT', `/api/songs/${song.id}`, { title: 'x' })).status, 409);

  const seenSteps = new Set<string>();
  let last = -1;
  let job: any;
  for (let i = 0; i < 100; i++) {
    job = (await call('GET', `/api/jobs/${g.json.jobId}`)).json;
    assert.ok(job.progress >= last, 'progress never goes backwards');
    last = job.progress;
    seenSteps.add(job.step);
    if (job.status === 'done' || job.status === 'failed') break;
    assert.equal(job.song, undefined);
    await sleep(10);
  }
  assert.equal(job.status, 'done');
  assert.equal(job.progress, 100);
  assert.equal(job.step, 'done');
  assert.ok(seenSteps.has('splitting_parts') || seenSteps.has('recording_voices'));
  assert.equal(job.song.status, 'ready');
  assert.equal(job.song.audio.maleVocal, `${BASE}/api/audio/mock/${song.id}/male.wav`);
  assert.ok(job.song.audio.instrumental && job.song.audio.femaleVocal && job.song.audio.full);

  // The mock audio URLs serve real WAV data.
  const { app } = makeApp({ songs: [job.song] });
  const wav = await app.request(`/api/audio/mock/${song.id}/female.wav`);
  assert.equal(wav.status, 200);
  assert.equal(wav.headers.get('content-type'), 'audio/wav');
  const bytes = new Uint8Array(await wav.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF');
  assert.equal((await app.request(`/api/audio/mock/${song.id}/drums.wav`)).status, 404);
});

test('a failing provider marks the job failed and puts the song back to draft', async () => {
  const broken: MusicProvider = {
    name: 'broken',
    async generate(_s, onProgress) {
      await onProgress({ step: 'composing', progress: 20 });
      throw new Error('provider exploded');
    },
  };
  const { call } = makeApp({ provider: broken });
  const song = await draft(call);
  const { json } = await call('POST', `/api/songs/${song.id}/generate`);
  await sleep(20);
  const job = (await call('GET', `/api/jobs/${json.jobId}`)).json;
  assert.equal(job.status, 'failed');
  assert.equal(job.error, 'provider exploded');
  assert.equal((await call('GET', `/api/songs/${song.id}`)).json.status, 'draft');
});

test('POST /api/takes scores the take and stores it', async () => {
  const { call } = makeApp();
  const song = await draft(call);

  const good = await call('POST', '/api/takes', { songId: song.id, choice: 'male', transpose: 2, samples: singSong(song, 'male', { transpose: 2 }) });
  assert.equal(good.status, 201, JSON.stringify(good.json));
  assert.match(good.json.id, /^take-/);
  assert.equal(good.json.choice, 'male');
  assert.ok(good.json.score.pitch >= 95, `pitch ${good.json.score.pitch}`);
  assert.ok(good.json.score.overall >= 85);
  const maleLines = song.lines.filter((l) => l.part !== 'female');
  assert.deepEqual(good.json.score.lines.map((l: any) => l.lineId), maleLines.map((l) => l.id));
  assert.ok(good.json.score.tips.length >= 1);
  assert.ok(good.json.durationMs > 0);

  // Flat everywhere and one line skipped.
  const skip = new Set([maleLines[0].id]);
  const bad = await call('POST', '/api/takes', { songId: song.id, choice: 'male', samples: singSong(song, 'male', { cents: -70, skip }) });
  assert.equal(bad.status, 201);
  const byId = Object.fromEntries(bad.json.score.lines.map((l: any) => [l.lineId, l]));
  assert.equal(byId[maleLines[0].id].verdict, 'missed');
  assert.equal(byId[maleLines[1].id].verdict, 'flat');
  assert.ok(bad.json.score.trickySpots.includes(maleLines[0].id));
  assert.ok(bad.json.score.overall < good.json.score.overall);

  const other = await draft(call);
  await call('POST', '/api/takes', { songId: other.id, choice: 'solo', samples: [] });
  const list = await call('GET', `/api/takes?songId=${song.id}`);
  assert.deepEqual(list.json.map((t: any) => t.id), [bad.json.id, good.json.id]);
  assert.equal((await call('GET', '/api/takes')).json.length, 3);
});

test('POST /api/takes keeps a take of a song that is still being prepared, without a score', async () => {
  const waiting: Song = { ...(await draft(makeApp().call)), id: 'song-waiting', source: 'catalog', status: 'generating', lines: [] };
  const { call, repo } = makeApp({ songs: [waiting] });
  await repo.saveVoiceProfile(GUEST_USER_ID, { ...profile, accuracy: 70 });
  const r = await call('POST', '/api/takes', { songId: waiting.id, choice: 'solo', samples: [{ tMs: 100, hz: 220 }], durationMs: 5000 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.score, undefined);
  assert.equal((await call('GET', `/api/takes/${r.json.id}`)).json.score, undefined);
  // A take without a score says nothing about how well the person sings.
  assert.equal((await repo.getVoiceProfile(GUEST_USER_ID))?.accuracy, 70);
});

test('POST /api/voice/analyze returns a range and a ready-to-use profile', async () => {
  const { call } = makeApp();
  const samples: PitchSample[] = [];
  let t = 0;
  for (const m of [45, 48, 52, 55, 59, 62, 66]) {
    for (let i = 0; i < 50; i++) samples.push({ tMs: (t += 10), hz: midiToHz(m) });
    for (let i = 0; i < 20; i++) samples.push({ tMs: (t += 10), hz: null });
  }
  const r = await call('POST', '/api/voice/analyze', { samples });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.lowestMidi, 45);
  assert.equal(r.json.highestMidi, 66);
  assert.equal(r.json.voiceType, r.json.profile.voiceType);
  assert.equal(r.json.profile.comfortLowMidi, r.json.comfortLowMidi);

  const tooLittle = await call('POST', '/api/voice/analyze', { samples: [{ tMs: 0, hz: 220 }] });
  assert.equal(tooLittle.status, 422);
  assert.equal(tooLittle.json.error.code, 'not_enough_voice');
});

test('POST /api/coach/plan (mock rules) drills the tricky spots from recent takes', async () => {
  const { call } = makeApp();
  const song = await draft(call);
  const male = song.lines.filter((l) => l.part !== 'female');
  const take = (await call('POST', '/api/takes', { songId: song.id, choice: 'male', samples: singSong(song, 'male', { cents: -70, skip: new Set([male[0].id, male[1].id]) }) })).json;

  const r = await call('POST', '/api/coach/plan', { profile, recentTakes: [take] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const kinds = r.json.map((e: any) => e.kind);
  assert.equal(kinds[0], 'warmup');
  assert.ok(kinds.includes('pitch') && kinds.includes('range') && kinds.includes('breath'));
  const spots = r.json.filter((e: any) => e.kind === 'tricky-spot');
  assert.equal(spots.length, 2);
  assert.equal(spots[0].songId, song.id);
  assert.ok(take.score.trickySpots.includes(spots[0].lineId));
  assert.ok(spots[0].notes.length > 0 && spots[0].notes[0].startMs === 0);
  // Exercise notes sit in the comfortable range (range work goes at most one semitone above).
  for (const e of r.json.filter((x: any) => x.kind === 'warmup' || x.kind === 'pitch')) {
    for (const n of e.notes) assert.ok(n.midi >= profile.comfortLowMidi && n.midi <= profile.comfortHighMidi, `${e.kind} ${n.midi}`);
  }
  assert.ok(Math.max(...r.json.find((x: any) => x.kind === 'range').notes.map((n: any) => n.midi)) === profile.comfortHighMidi + 1);

  const empty = await call('POST', '/api/coach/plan', { profile });
  assert.equal(empty.status, 200);
  assert.equal(empty.json.filter((e: any) => e.kind === 'tricky-spot').length, 0);
});

test('CORS allows localhost origins only', async () => {
  const { app } = makeApp();
  const ok = await app.request('/api/songs', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  const no = await app.request('/api/songs', { headers: { Origin: 'https://evil.example' } });
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});
