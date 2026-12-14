/** AI clips for videos with motion 'animate' (src/photos/clips.ts): the requests sent, the answers read, the chain. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ClipModelUnavailable, clipChain, clipMakerFromEnv, clipPrompt, findVideo, omniClips, serviceAccountToken, veoClips, type ClipMaker } from '../src/photos/clips.ts';

const req = { image: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg', description: 'A lantern over a quiet lake', seconds: 10 };
const mp4 = Buffer.from('fake-mp4');

type Call = { url: string; init: RequestInit };
const fakeFetch = (answers: ((c: Call) => Response)[]) => {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init: RequestInit = {}) => {
    const c = { url: String(url), init };
    calls.push(c);
    const next = answers.shift();
    if (!next) throw new Error(`unexpected fetch ${url}`);
    return next(c);
  }) as typeof globalThis.fetch;
  return { f, calls };
};
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('the prompt carries the picture, gentle motion, and no text or new people', () => {
  const p = clipPrompt('  A lantern\n over a lake ', 10);
  assert.match(p, /10-second shot/);
  assert.match(p, /It shows: A lantern over a lake\./);
  assert.match(p, /No text/);
  assert.match(p, /no new people/i);
  assert.doesNotMatch(clipPrompt('', 8), /It shows/);
});

test('findVideo: inline data, Vertex bytes, or a URI, wherever they sit', () => {
  assert.deepEqual(findVideo({ steps: [{ type: 'thought', content: [] }, { type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: 'QQ==' }] }] }), { data: 'QQ==' });
  assert.deepEqual(findVideo({ videos: [{ mimeType: 'video/mp4', bytesBase64Encoded: 'Qg==' }] }), { data: 'Qg==' });
  assert.deepEqual(findVideo({ steps: [{ content: [{ type: 'video', uri: 'https://x/files/1:download' }] }] }), { uri: 'https://x/files/1:download' });
  assert.equal(findVideo({ steps: [{ content: [{ type: 'text', text: 'no' }] }] }), undefined);
});

test('Omni: one synchronous 9:16 interaction at 360p with the picture first; the clip comes back as bytes', async () => {
  const { f, calls } = fakeFetch([json({ steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: mp4.toString('base64') }] }] })]);
  const out = await omniClips({ apiKey: 'k', fetch: f }).make({ ...req, seconds: 40 });
  assert.equal(Buffer.from(out).toString(), 'fake-mp4');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal((calls[0].init.headers as Record<string, string>)['x-goog-api-key'], 'k');
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.model, 'gemini-omni-1.2-flash');
  assert.deepEqual(body.response_format, { type: 'video', aspect_ratio: '9:16', duration: '15s', resolution: '360p' });
  assert.equal(body.input[0].type, 'image');
  assert.equal(body.input[0].data, 'AQID');
  assert.equal(body.input[1].type, 'text');
  assert.equal(body.store, false);
  assert.equal(body.background, false);
});

test('Omni: a refused key is "unavailable"; another error is a plain failure', async () => {
  const refused = fakeFetch([json({ error: 'nope' }, 403)]);
  await assert.rejects(omniClips({ apiKey: 'k', fetch: refused.f }).make(req), ClipModelUnavailable);
  const busy = fakeFetch([json({ error: 'busy' }, 429)]);
  await assert.rejects(omniClips({ apiKey: 'k', fetch: busy.f }).make(req), (err: Error) => !(err instanceof ClipModelUnavailable) && /429/.test(err.message));
});

test('Veo: starts a long-running job, polls it, and reads the bytes', async () => {
  const { f, calls } = fakeFetch([
    json({ name: 'projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op1' }),
    json({ done: false }),
    json({ done: true, response: { videos: [{ mimeType: 'video/mp4', bytesBase64Encoded: mp4.toString('base64') }] } }),
  ]);
  const out = await veoClips({ project: 'p', token: async () => 't', fetch: f, pollMs: 1 }).make(req);
  assert.equal(Buffer.from(out).toString(), 'fake-mp4');
  assert.equal(calls[0].url, 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001:predictLongRunning');
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Bearer t');
  const body = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body.parameters, { aspectRatio: '9:16', durationSeconds: 8, resolution: '720p', sampleCount: 1, generateAudio: false, personGeneration: 'allow_adult' });
  assert.equal(body.instances[0].image.mimeType, 'image/jpeg');
  assert.ok(calls[1].url.endsWith(':fetchPredictOperation'));
  assert.equal(JSON.parse(String(calls[1].init.body)).operationName, 'projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op1');
});

test('a service-account key signs in once and keeps the token', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { f, calls } = fakeFetch([json({ access_token: 'tok', expires_in: 3600 })]);
  const token = serviceAccountToken({ client_email: 'a@b.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }, f);
  assert.equal(await token(), 'tok');
  assert.equal(await token(), 'tok');
  assert.equal(calls.length, 1);
  const form = new URLSearchParams(String(calls[0].init.body));
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  assert.equal(form.get('assertion')!.split('.').length, 3);
});

test('the chain asks the next model when one fails, and rests one that refused the key', async () => {
  let firstAsked = 0;
  const first: ClipMaker = { name: 'first', make: async () => (firstAsked++, Promise.reject(new ClipModelUnavailable('no access'))) };
  const second: ClipMaker = { name: 'second', make: async () => new Uint8Array([9]) };
  const chain = clipChain([first, second])!;
  assert.deepEqual([...(await chain.make(req))], [9]);
  assert.deepEqual([...(await chain.make(req))], [9]);
  assert.equal(firstAsked, 1);
  assert.equal(clipChain([]), undefined);
});

test('from the env: Omni with a Gemini key; off without one or when switched off', () => {
  assert.equal(clipMakerFromEnv({}), undefined);
  assert.match(clipMakerFromEnv({ GEMINI_API_KEY: 'k' })!.name, /^omni \(gemini-omni-1\.2-flash, 360p\)$/);
  assert.equal(clipMakerFromEnv({ GEMINI_API_KEY: 'k', VIDEO_CLIP_MODELS: 'off' }), undefined);
  // Veo without a readable key file stays off.
  assert.equal(clipMakerFromEnv({ VIDEO_CLIP_MODELS: 'veo', VEO_PROJECT: 'p', GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent.json' }), undefined);
});
