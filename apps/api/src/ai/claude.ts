import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { HttpError } from '../errors.ts';

export const MODEL = 'claude-opus-5-5';
/**
 * Server-side refusal fallback. Verified in the installed SDK (@anthropic-ai/sdk 1.15):
 * `client.beta.messages.parse` takes `betas`, `fallbacks: 'default'` and an auto-parseable
 * `output_config.format` (from `betaZodOutputFormat`), so we use the beta endpoint.
 */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export type Effort = 'low' | 'medium' | 'high';

export interface StructuredCall<S extends z.ZodType> {
  /** Short name for logs, e.g. "draft". */
  label: string;
  system: string;
  user: string;
  schema: S;
  effort: Effort;
  maxTokens?: number;
  /** A quick call that the person waits on while typing: OpenAI runs it on the fast model (OPENAI_FAST_MODEL). */
  fast?: boolean;
  /** Pictures the model looks at, before the text of `user` (JPEG, PNG or WebP). */
  images?: CallImage[];
}

export interface CallImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** The file, base64-encoded. */
  base64: string;
}

/**
 * One structured-output request to Claude. Returns the parsed object or throws an HttpError.
 * Thinking is always on for this model, so no `thinking` param is sent; depth is set with `effort`.
 */
export async function callStructured<S extends z.ZodType>(client: Anthropic, call: StructuredCall<S>): Promise<z.infer<S>> {
  let res;
  try {
    res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: call.maxTokens ?? 16000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      system: call.system,
      messages: [
        {
          role: 'user',
          content: call.images?.length
            ? [...call.images.map((i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.base64 } })), { type: 'text' as const, text: call.user }]
            : call.user,
        },
      ],
      output_config: { effort: call.effort, format: betaZodOutputFormat(call.schema) },
    });
  } catch (err) {
    throw toHttpError(err, call.label);
  }

  if (res.model !== MODEL) console.info(`[ai] ${call.label}: served by fallback model ${res.model}`);

  if (res.stop_reason === 'refusal') {
    console.warn(`[ai] ${call.label}: refused (${res.stop_details?.category ?? 'no category'})`);
    throw new HttpError(
      422,
      'ai_refused',
      "We couldn't write this one. Try rephrasing your thoughts or leaving out anything sensitive.",
    );
  }
  if (res.stop_reason === 'max_tokens' || res.parsed_output == null) {
    console.error(`[ai] ${call.label}: no parsable output (stop_reason=${res.stop_reason})`);
    throw new HttpError(502, 'ai_bad_output', 'The AI returned an incomplete answer. Please try again.');
  }
  return res.parsed_output as z.infer<S>;
}

/**
 * Maps SDK errors to clean HTTP errors, most specific first.
 * (The TS SDK has no `APIStatusError`; its equivalent is `Anthropic.APIError`, which
 * `APIConnectionError` extends, so connection errors must be checked before it.)
 */
export function toHttpError(err: unknown, label = 'ai'): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof Anthropic.RateLimitError) {
    const retryAfter = err.headers?.get('retry-after') ?? undefined;
    console.warn(`[ai] ${label}: rate limited`);
    return new HttpError(503, 'ai_busy', 'The AI is busy right now. Please try again in a moment.', undefined, retryAfter ? { 'Retry-After': retryAfter } : undefined);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    console.error(`[ai] ${label}: connection error: ${err.message}`);
    return new HttpError(503, 'ai_unavailable', "Couldn't reach the AI service. Please try again.");
  }
  if (err instanceof Anthropic.APIError) {
    const status = err.status ?? 0;
    console.error(`[ai] ${label}: API error ${status} (request ${err.requestID ?? '?'}): ${err.message}`);
    if (status === 401 || status === 403) return new HttpError(502, 'ai_auth', 'The AI service is not configured correctly on the server.');
    if (status >= 500) return new HttpError(503, 'ai_unavailable', 'The AI service is having trouble. Please try again.');
    return new HttpError(502, 'ai_error', 'The AI request failed.');
  }
  if (err instanceof Anthropic.AnthropicError) {
    // e.g. structured output that failed schema validation in the SDK's parse helper.
    console.error(`[ai] ${label}: ${err.message}`);
    return new HttpError(502, 'ai_bad_output', 'The AI returned an answer we could not read. Please try again.');
  }
  console.error(`[ai] ${label}: unexpected error`, err);
  return new HttpError(500, 'internal', 'Something went wrong.');
}
