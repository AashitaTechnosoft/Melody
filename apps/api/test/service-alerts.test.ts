import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PushMessage } from '../src/notify.ts';
import { messageFor, ServiceAlerts } from '../src/music/service-alerts.ts';

function setup(opts: { gpu?: boolean[]; credits?: (boolean | undefined)[]; noGemini?: boolean; remindMs?: number }) {
  const sent: PushMessage[] = [];
  let now = 0;
  const gpu = opts.gpu ?? [true];
  const credits = opts.credits ?? [true];
  const alerts = new ServiceAlerts({
    gpu: { isOn: async () => (gpu.length > 1 ? gpu.shift()! : gpu[0]) },
    geminiCredits: opts.noGemini ? undefined : async () => (credits.length > 1 ? credits.shift() : credits[0]),
    send: async (m) => void sent.push(m),
    remindMs: opts.remindMs ?? 1000,
    now: () => now,
    log: () => {},
  });
  return { alerts, sent, advance: (ms: number) => (now += ms) };
}

test('ServiceAlerts says nothing while all is well, and tells each change once', async () => {
  const { alerts, sent } = setup({ gpu: [true, true, false, false, true], credits: [true] });
  await alerts.check();
  await alerts.check();
  assert.equal(sent.length, 0);
  await alerts.check(); // GPU off
  await alerts.check(); // still off, not yet time to remind
  assert.deepEqual(
    sent.map((m) => m.title),
    ['The GPU PC is off'],
  );
  await alerts.check(); // back on
  assert.deepEqual(
    sent.map((m) => m.title),
    ['The GPU PC is off', 'Song making is back to normal'],
  );
  assert.ok(sent.every((m) => m.tag === 'service-status' && m.url === '/app'));
});

test('ServiceAlerts reminds while a problem lasts, and tells when it gets worse', async () => {
  const { alerts, sent, advance } = setup({ gpu: [false], credits: [true, true, true, false] });
  await alerts.check();
  advance(500);
  await alerts.check();
  assert.equal(sent.length, 1);
  advance(600); // past remindMs
  await alerts.check();
  assert.equal(sent.length, 2);
  await alerts.check(); // credits gone too
  assert.deepEqual(
    sent.map((m) => m.title),
    ['The GPU PC is off', 'The GPU PC is off', 'Songs cannot be made'],
  );
  assert.match(sent[2].body, /top up at ai\.studio/);
});

test('ServiceAlerts: a 402 from a real song counts at once; an unanswered probe changes nothing', async () => {
  const { alerts, sent } = setup({ gpu: [true], credits: [undefined, true] });
  await alerts.check();
  assert.ok(alerts.geminiReady());
  await alerts.geminiOut();
  await alerts.geminiOut();
  assert.ok(!alerts.geminiReady());
  assert.deepEqual(
    sent.map((m) => m.title),
    ['Gemini credits are used up'],
  );
  await alerts.check(); // the probe says they are back
  assert.ok(alerts.geminiReady());
  assert.equal(sent.at(-1)!.title, 'Song making is back to normal');
});

test('ServiceAlerts without Gemini: a GPU box that is off stops songs', async () => {
  const { alerts, sent } = setup({ gpu: [false], noGemini: true });
  await alerts.check();
  assert.equal(sent[0].title, 'Songs cannot be made: the GPU PC is off');
  assert.equal(messageFor('ok', true).body, 'The GPU PC is on again.');
});

test('ServiceAlerts keeps going when sending fails', async () => {
  const alerts = new ServiceAlerts({
    gpu: { isOn: async () => false },
    send: async () => {
      throw new Error('push down');
    },
    log: () => {},
  });
  await alerts.check();
  assert.ok(alerts.geminiReady());
});
