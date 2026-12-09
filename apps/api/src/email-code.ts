/**
 * Signing in with a 6-digit code sent by email: the code, its hash, the email itself, and the mailers
 * that send it (SMTP, e.g. Gmail with an app password; Resend; or, on a local server, the API's log).
 */
import { createHash, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';

/** How long a code works. */
export const CODE_MINUTES = 10;
/** Wrong codes allowed before the code is gone. */
export const CODE_TRIES = 5;
/** Codes sent to one email per hour. */
export const CODES_PER_EMAIL_PER_HOUR = 5;

/** A sign-in code email, ready to send. `code` is there for the log mailer (and tests). */
export interface CodeEmail {
  to: string;
  code: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends the sign-in code email. */
export interface Mailer {
  /** What sends the mail, for the startup log: never a password. */
  name: string;
  send(msg: CodeEmail): Promise<void>;
}

/** A new code: 6 digits, leading zeros kept. */
export const newEmailCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** What is stored for a code (never the code itself). There is no server secret to key it with. */
export const emailCodeHash = (email: string, code: string) => createHash('sha256').update(`${email.toLowerCase()}:${code}`).digest('hex');

export function codeEmail(to: string, code: string, minutes = CODE_MINUTES): CodeEmail {
  const note = `It works for ${minutes} minutes. If you didn't ask for it, you can ignore this email.`;
  return {
    to,
    code,
    subject: `${code} is your Melody code`,
    text: `Your Melody sign-in code is ${code}\n\n${note}`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#111"><p>Your Melody sign-in code is</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0 16px">${code}</p><p style="color:#555">${note}</p></div>`,
  };
}

const DEFAULT_FROM = 'Melody <no-reply@aashita.ai>';

/**
 * The mailer from the environment:
 * - SMTP_URL (smtps://name%40gmail.com:APP_PASSWORD@smtp.gmail.com:465) with EMAIL_FROM ("Melody <name@gmail.com>";
 *   default: the SMTP user when it is an email address);
 * - else RESEND_API_KEY with EMAIL_FROM;
 * - else, only when not in production, the log mailer (codes printed to the API's log);
 * - else none: sign-in by email code is off.
 */
export function loadMailer(env: NodeJS.ProcessEnv, opts: { production: boolean }): Mailer | undefined {
  const from = env.EMAIL_FROM?.trim();
  const smtp = env.SMTP_URL?.trim();
  if (smtp) {
    let url: URL | undefined;
    try {
      url = new URL(smtp);
    } catch {
      console.warn('[mail] SMTP_URL is not a valid address (smtps://user:password@host:465); not using it.');
    }
    if (url) {
      const user = decodeURIComponent(url.username);
      return smtpMailer(smtp, from || (user.includes('@') ? `Melody <${user}>` : DEFAULT_FROM), `SMTP (${url.host})`);
    }
  }
  const resendKey = env.RESEND_API_KEY?.trim();
  if (resendKey) return resendMailer(resendKey, from || DEFAULT_FROM);
  return opts.production ? undefined : logMailer();
}

function smtpMailer(url: string, from: string, name: string): Mailer {
  // Timeouts: a mail server that doesn't answer must not hold the request for minutes.
  const transport = nodemailer.createTransport({ url, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 });
  return {
    name,
    async send({ to, subject, text, html }) {
      await transport.sendMail({ from, to, subject, text, html });
    },
  };
}

function resendMailer(apiKey: string, from: string): Mailer {
  return {
    name: 'Resend',
    async send({ to, subject, text, html }) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject, text, html }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

/** Local servers without a mail service: the code goes to the API's log. Never used in production. */
export function logMailer(): Mailer {
  return {
    name: 'log (codes are printed here; local only)',
    async send({ to, code }) {
      console.log(`[mail] code for ${to}: ${code}`);
    },
  };
}
