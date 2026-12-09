import OpenAI from 'openai';

/**
 * The AI provider of the bot and the website: OpenRouter, one key for every chat model and for the
 * wiki embeddings (`text-embedding-3-small`).
 */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/**
 * Default answer model of the bot and the website. Best of the cheap models in the eval of the
 * bot's past failures (23/25 answered, fastest; `gpt-4o-mini`, the bot's earlier model, got 11/25).
 */
export const DEFAULT_ANSWER_MODEL = 'google/gemini-3.1-flash-lite';
/** Output token cap per model call for answers. */
export const DEFAULT_ANSWER_MAX_TOKENS = 4096;
/** Reasoning cap on the forced final answer (see `RagServiceOptions.finalReasoningTokens`). */
export const DEFAULT_FINAL_REASONING_TOKENS = 2048;

/** An OpenAI-compatible client for OpenRouter, or null without a key. */
export function createOpenRouterClient(apiKey = process.env.OPENROUTER_API_KEY): OpenAI | null {
  return apiKey ? new OpenAI({ baseURL: OPENROUTER_BASE_URL, apiKey }) : null;
}
