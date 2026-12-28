/**
 * Signing in with a phone number: the 6-digit code goes by SMS, through Twilio or MSG91, or, on a
 * local server, to the API's log. The code itself is made and checked like an email code.
 */

/** Codes sent to one number per hour: every SMS costs money. */
export const CODES_PER_PHONE_PER_HOUR = 3;
/** Codes sent to all numbers together per hour, so a script can't run up the bill (SMS_HOURLY_LIMIT). */
export const SMS_PER_HOUR = 200;

export interface SmsSender {
  /** What sends the SMS, for the startup log: never a secret. */
  name: string;
  /** Codes it may send per hour in all. */
  perHour: number;
  send(msg: { to: string; code: string; minutes: number }): Promise<void>;
}

type Fetch = typeof fetch;
type Send = SmsSender['send'];

const smsText = (code: string, minutes: number) => `${code} is your Melody code. It works for ${minutes} minutes.`;

/** `from`: a phone number in +... form, or a Messaging Service id (MG...). */
export function twilioSms(sid: string, token: string, from: string, http: Fetch = fetch): Send {
  return async ({ to, code, minutes }) => {
    const res = await http(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}` },
      body: new URLSearchParams({ To: to, [from.startsWith('MG') ? 'MessagingServiceSid' : 'From']: from, Body: smsText(code, minutes) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Twilio answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  };
}

/** MSG91's OTP API: the text is the DLT-approved template picked by `templateId`. */
export function msg91Sms(authKey: string, templateId: string, http: Fetch = fetch): Send {
  return async ({ to, code, minutes }) => {
    const query = new URLSearchParams({ template_id: templateId, mobile: to.replace(/^\+/, ''), otp: code, otp_length: String(code.length), otp_expiry: String(minutes) });
    const res = await http(`https://control.msg91.com/api/v5/otp?${query}`, { method: 'POST', headers: { authkey: authKey }, signal: AbortSignal.timeout(15_000) });
    // It answers 200 for some failures too: "type" says which it was.
    const body = (await res.json().catch(() => null)) as { type?: string; message?: string } | null;
    if (!res.ok || body?.type !== 'success') throw new Error(`MSG91 answered ${res.status}: ${String(body?.message ?? '').slice(0, 200)}`);
  };
}

/**
 * The sender from the environment:
 * - TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM;
 * - else MSG91_AUTH_KEY and MSG91_TEMPLATE_ID;
 * - else, only when not in production, the log (codes printed to the API's log);
 * - else none: sign-in by phone is off.
 */
export function loadSmsSender(env: NodeJS.ProcessEnv, opts: { production: boolean }): SmsSender | undefined {
  const v = (key: string) => env[key]?.trim() || undefined;
  const perHour = Number(v('SMS_HOURLY_LIMIT')) || SMS_PER_HOUR;
  const [sid, token, from] = [v('TWILIO_ACCOUNT_SID'), v('TWILIO_AUTH_TOKEN'), v('TWILIO_FROM')];
  if (sid && token && from) return { name: 'Twilio', perHour, send: twilioSms(sid, token, from) };
  const [authKey, templateId] = [v('MSG91_AUTH_KEY'), v('MSG91_TEMPLATE_ID')];
  if (authKey && templateId) return { name: 'MSG91', perHour, send: msg91Sms(authKey, templateId) };
  return opts.production ? undefined : logSms(perHour);
}

/** Local servers without an SMS service: the code goes to the API's log. Never used in production. */
export function logSms(perHour = SMS_PER_HOUR): SmsSender {
  return {
    name: 'log (codes are printed here; local only)',
    perHour,
    async send({ to, code }) {
      console.log(`[sms] code for ${to}: ${code}`);
    },
  };
}
