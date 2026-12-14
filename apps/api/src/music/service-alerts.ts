/**
 * Tells the owners (ALERT_EMAILS, by web push to their browsers) when songs are made differently
 * or not at all:
 *
 *  - the GPU box is off (songs are made with Lyria, own-voice songs wait),
 *  - Gemini's prepaid credits are used up (songs need the GPU box),
 *  - both (no song can be made until one comes back),
 *  - and once everything is back to normal.
 *
 * Every few minutes it asks gpu-watch.ts and a one-token Gemini request (geminiCreditsProbe); a 402
 * from a real Lyria song counts at once. A message goes out when the state changes, and again every
 * few hours while something is still wrong. Its answer about the credits also tells routed.ts
 * whether to try Lyria at all.
 */
import type { PushMessage } from '../notify.ts';

const CHECK_MS = 5 * 60_000;
const REMIND_MS = 6 * 60 * 60_000;
const TAG = 'service-status';
const TOP_UP = 'ai.studio/projects';

export interface ServiceAlertsOptions {
  /** The GPU box; leave out when there is none. */
  gpu?: { isOn(): Promise<boolean> };
  /** True: Gemini has credits; false: used up; undefined: no answer. Leave out without Gemini. */
  geminiCredits?: () => Promise<boolean | undefined>;
  /** Sends a message to the owners. */
  send: (message: PushMessage) => Promise<void>;
  checkMs?: number;
  remindMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

type State = 'ok' | 'gpu_off' | 'credits_out' | 'both';

export class ServiceAlerts {
  private gpuOn?: boolean;
  private creditsOk?: boolean;
  private shown?: State;
  private shownAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private checking?: Promise<void>;

  constructor(private opts: ServiceAlertsOptions) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  private log(message: string) {
    (this.opts.log ?? console.log)(message);
  }

  /** False only while Gemini's credits are known to be used up. */
  geminiReady(): boolean {
    return this.creditsOk !== false;
  }

  /** A real Gemini request was refused for want of credits. */
  geminiOut(): Promise<void> {
    if (this.creditsOk === false) return Promise.resolve();
    this.creditsOk = false;
    return this.update();
  }

  /** Asks both now (shared when already asking) and sends what changed. */
  check(): Promise<void> {
    this.checking ??= this.run().finally(() => (this.checking = undefined));
    return this.checking;
  }

  private async run() {
    const [gpuOn, creditsOk] = await Promise.all([this.opts.gpu?.isOn(), this.opts.geminiCredits?.()]);
    if (gpuOn !== undefined) this.gpuOn = gpuOn;
    if (creditsOk !== undefined) this.creditsOk = creditsOk;
    await this.update();
  }

  /** Checks now and then every few minutes, without keeping the process alive. */
  start() {
    void this.check().catch((err) => this.log(`[alerts] check failed: ${err}`));
    this.timer = setInterval(() => void this.check().catch((err) => this.log(`[alerts] check failed: ${err}`)), this.opts.checkMs ?? CHECK_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private state(): State {
    const gpuOff = this.gpuOn === false;
    const out = this.creditsOk === false;
    return gpuOff && out ? 'both' : gpuOff ? 'gpu_off' : out ? 'credits_out' : 'ok';
  }

  private async update() {
    const state = this.state();
    const now = this.now();
    if (state === 'ok') {
      // "Back to normal" only after something was reported.
      if (this.shown && this.shown !== 'ok') await this.send(messageFor('ok', !this.opts.geminiCredits));
      this.shown = 'ok';
      return;
    }
    if (state === this.shown && now - this.shownAt < (this.opts.remindMs ?? REMIND_MS)) return;
    this.shown = state;
    this.shownAt = now;
    await this.send(messageFor(state, !this.opts.geminiCredits));
  }

  private async send(message: PushMessage) {
    this.log(`[alerts] ${message.title}: ${message.body}`);
    try {
      await this.opts.send(message);
    } catch (err) {
      this.log(`[alerts] could not send: ${err instanceof Error ? err.message : err}`);
    }
  }
}

/** The message for a state. `noGemini`: Lyria is not set up, so a GPU box that is off stops songs. */
export function messageFor(state: State, noGemini = false): PushMessage {
  const base = { url: '/app', tag: TAG };
  switch (state) {
    case 'ok':
      return { ...base, title: 'Song making is back to normal', body: noGemini ? 'The GPU PC is on again.' : 'The GPU PC is on and Gemini has credits.' };
    case 'gpu_off':
      return noGemini
        ? { ...base, title: 'Songs cannot be made: the GPU PC is off', body: 'Turn the GPU PC on. Songs wait until it answers.' }
        : { ...base, title: 'The GPU PC is off', body: 'Songs are being made with Gemini Lyria. Own-voice songs wait until the GPU PC is back on.' };
    case 'credits_out':
      return { ...base, title: 'Gemini credits are used up', body: `Songs are still made on the GPU PC, but none can be made while it is off. Top up at ${TOP_UP}.` };
    case 'both':
      return { ...base, title: 'Songs cannot be made', body: `The GPU PC is off and Gemini credits are used up. Turn the GPU PC on or top up at ${TOP_UP}. Songs wait until then.` };
  }
}
