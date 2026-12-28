import { z } from 'zod';
import { HttpError } from '../errors.ts';
import type { StructuredCall } from './claude.ts';

/** Override with OPENAI_MODEL. Must support structured outputs and `reasoning.effort` (low/medium). gpt-6-luna is OpenAI's cheapest current model ($0.10 in / $0.50 out per 1M tokens, Dec 2026). */
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';

export interface OpenAiOptions {
  apiKey: string;
  model?: string;
  /** For calls marked `fast` (StructuredCall.fast); defaults to DEFAULT_OPENAI_MODEL, which answers in about 3 s. */
  fastModel?: string;
  /** Override for tests or a proxy; defaults to https://api.openai.com/v1. */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

/** The JSON shape we read from POST /v1/responses (only the fields we use). */
interface ResponsesReply {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { message?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
}

/**
 * Structured-output caller for the OpenAI Responses API, used when AI_PROVIDER=openai.
 * Same contract as `callStructured` in claude.ts: returns the schema-validated object or
 * throws an HttpError with the same codes, so routes and the UI don't care which provider ran.
 */
export function openAiCaller(opts: OpenAiOptions) {
  const mainModel = opts.model || DEFAULT_OPENAI_MODEL;
  const baseUrl = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const doFetch = opts.fetch ?? globalThis.fetch;

  return async function callStructured<S extends z.ZodType>(call: StructuredCall<S>): Promise<z.infer<S>> {
    const fastModel = opts.fastModel || DEFAULT_OPENAI_MODEL;
    if (!call.fast || fastModel === mainModel) return run(call, mainModel);
    try {
      return await run(call, fastModel);
    } catch (err) {
      // The key may not be allowed the fast model, or it is down: the main model still answers, only slower.
      if (!(err instanceof HttpError) || err.code === 'ai_refused' || err.code === 'ai_no_credit') throw err;
      console.warn(`[ai] ${call.label}: ${fastModel} failed (${err.code}), trying ${mainModel}`);
      return run(call, mainModel);
    }
  };

  async function run<S extends z.ZodType>(call: StructuredCall<S>, model: string): Promise<z.infer<S>> {
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}/responses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model,
          instructions: call.system,
          input: call.images?.length
            ? [{ role: 'user', content: [...call.images.map((i) => ({ type: 'input_image', image_url: `data:${i.mediaType};base64,${i.base64}`, detail: 'low' })), { type: 'input_text', text: call.user }] }]
            : call.user,
          max_output_tokens: call.maxTokens ?? 16000,
          reasoning: { effort: call.effort },
          store: false,
          text: { format: { type: 'json_schema', name: call.label.replace(/[^a-zA-Z0-9_-]/g, '_'), strict: true, schema: strictSchema(call.schema) } },
        }),
      });
    } catch (err) {
      console.error(`[ai] ${call.label}: connection error: ${(err as Error).message}`);
      throw new HttpError(503, 'ai_unavailable', "Couldn't reach the AI service. Please try again.");
    }

    if (!res.ok) throw await statusError(res, call.label, model);

    const body = (await res.json()) as ResponsesReply;
    if (body.model && !body.model.startsWith(model)) console.info(`[ai] ${call.label}: served by ${body.model}`);

    const content = (body.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
    const refusal = content.find((c) => c.type === 'refusal');
    if (refusal) {
      console.warn(`[ai] ${call.label}: refused (${refusal.refusal ?? 'no reason'})`);
      throw new HttpError(422, 'ai_refused', "We couldn't write this one. Try rephrasing your thoughts or leaving out anything sensitive.");
    }
    const text = content.filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join('');
    if (body.status === 'incomplete' || !text) {
      console.error(`[ai] ${call.label}: no parsable output (status=${body.status}, reason=${body.incomplete_details?.reason ?? '-'})`);
      throw new HttpError(502, 'ai_bad_output', 'The AI returned an incomplete answer. Please try again.');
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      console.error(`[ai] ${call.label}: output was not JSON`);
      throw new HttpError(502, 'ai_bad_output', 'The AI returned an answer we could not read. Please try again.');
    }
    const parsed = call.schema.safeParse(json);
    if (!parsed.success) {
      console.error(`[ai] ${call.label}: output failed schema validation: ${parsed.error.message}`);
      throw new HttpError(502, 'ai_bad_output', 'The AI returned an answer we could not read. Please try again.');
    }
    return parsed.data as z.infer<S>;
  }
}

export async function statusError(res: Response, label: string, model: string): Promise<HttpError> {
  const detail = await res.text().catch(() => '');
  const status = res.status;
  console.error(`[ai] ${label}: OpenAI error ${status} (request ${res.headers.get('x-request-id') ?? '?'}): ${detail.slice(0, 300)}`);
  // OpenAI also answers 429 when the account has nothing left to spend. Waiting won't help, so this must
  // not read as "busy, try again in a moment".
  if (status === 429 && detail.includes('insufficient_quota')) {
    console.error(`[ai] ${label}: the OpenAI account is out of credit, so AI features fail until it is topped up: https://platform.openai.com/settings/organization/billing/`);
    return new HttpError(503, 'ai_no_credit', "The AI is paused: this site's AI account has run out of credit. Please try again later.");
  }
  if (status === 429) {
    const retryAfter = res.headers.get('retry-after') ?? undefined;
    return new HttpError(503, 'ai_busy', 'The AI is busy right now. Please try again in a moment.', undefined, retryAfter ? { 'Retry-After': retryAfter } : undefined);
  }
  // The key works but may not use this model (403), or there is no such model (404).
  if (detail.includes('model_not_found')) {
    console.error(`[ai] ${label}: the key may not use model "${model}". Allow it in the OpenAI project (Limits > Model usage) or change OPENAI_MODEL.`);
    return new HttpError(502, 'ai_model', `The AI model set on this server (${model}) is not available to its key. Allow it in the AI account or choose another model.`);
  }
  if (status === 401 || status === 403) return new HttpError(502, 'ai_auth', 'The AI service is not configured correctly on the server.');
  if (status >= 500) return new HttpError(503, 'ai_unavailable', 'The AI service is having trouble. Please try again.');
  return new HttpError(502, 'ai_error', 'The AI request failed.');
}

/**
 * zod's JSON Schema already marks every property required and sets additionalProperties:false,
 * which is what OpenAI strict mode needs. Drop `$schema` and zod's ±MAX_SAFE_INTEGER bounds on ints.
 */
export function strictSchema(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
  delete out.$schema;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    if (o.minimum === Number.MIN_SAFE_INTEGER) delete o.minimum;
    if (o.maximum === Number.MAX_SAFE_INTEGER) delete o.maximum;
    Object.values(o).forEach(walk);
  };
  walk(out);
  return out;
}
