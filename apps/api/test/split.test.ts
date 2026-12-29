// The stem-split client's long calls go over node:http, as fetch gives up on an answer after about 300 s.
import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { isDroppedConnection, patientFetch, StemSplitClient } from '../src/music/split.ts';

async function serve(t: TestContext, handle: RequestListener): Promise<string> {
  const server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('a split is sent whole and its answer read back', async (t) => {
  let got: { url?: string; type?: string; length?: string; bytes: number; auth?: string } | undefined;
  const base = await serve(t, (req, res) => {
    let bytes = 0;
    req.on('data', (chunk: Buffer) => (bytes += chunk.length));
    req.on('end', () => {
      got = { url: req.url, type: req.headers['content-type'], length: req.headers['content-length'], bytes, auth: req.headers.authorization };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'abc', sampleRate: 44100, durationMs: 1000, tracks: { vocals: '/stems/abc/vocals.mp3' }, f0: { hopMs: 10, hz: [220, null] } }));
    });
  });
  const result = await new StemSplitClient({ baseUrl: base, apiKey: 'k' }).splitAudio(new Uint8Array(3_000_000), 'audio/flac', { f0: true });
  assert.deepEqual(got, { url: '/split-audio?f0=1', type: 'audio/flac', length: '3000000', bytes: 3_000_000, auth: 'Bearer k' });
  assert.equal(result.id, 'abc');
  assert.deepEqual(result.f0, { hopMs: 10, hz: [220, null] });
});

test('a form is sent as a form, and an error answer is still an answer', async (t) => {
  let type = '';
  const base = await serve(t, (req, res) => {
    type = req.headers['content-type'] ?? '';
    req.resume().on('end', () => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    });
  });
  await assert.rejects(new StemSplitClient({ baseUrl: base }).convert('abc', new Uint8Array([1, 2, 3])), /Voice conversion failed \(HTTP 500\): boom/);
  assert.match(type, /^multipart\/form-data; boundary=/);
});

test('it fails the way fetch does: a dropped connection is one, running out of time is not', async (t) => {
  const cut = await serve(t, (req, res) => {
    req.resume().on('end', () => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('half');
      setTimeout(() => res.destroy(), 20);
    });
  });
  await assert.rejects(patientFetch(`${cut}/split`, { method: 'POST', body: '{}' }), (err) => isDroppedConnection(err));

  const silent = await serve(t, () => {});
  await assert.rejects(patientFetch(`${silent}/split`, { signal: AbortSignal.timeout(50) }), { name: 'TimeoutError' });

  // A port nothing listens on any more.
  const gone = createServer();
  await new Promise<void>((resolve) => gone.listen(0, '127.0.0.1', resolve));
  const { port } = gone.address() as AddressInfo;
  await new Promise((resolve) => gone.close(resolve));
  await assert.rejects(patientFetch(`http://127.0.0.1:${port}/split`), (err) => isDroppedConnection(err));
});
