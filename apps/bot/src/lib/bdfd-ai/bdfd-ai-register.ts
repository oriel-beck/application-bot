import { container } from '@sapphire/framework';
import { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import {
  DEFAULT_ANSWER_MAX_TOKENS,
  DEFAULT_ANSWER_MODEL,
  DEFAULT_FINAL_REASONING_TOKENS
} from '@application-bot/bdfd-core/ai/openrouter.js';

/** Answers go through OpenRouter (`OPENROUTER_API_KEY`), with the website's default model unless `BOT_AI_MODEL` is set. */
const rag = new RagService({
  model: process.env.BOT_AI_MODEL || DEFAULT_ANSWER_MODEL,
  maxTokens: DEFAULT_ANSWER_MAX_TOKENS,
  finalReasoningTokens: DEFAULT_FINAL_REASONING_TOKENS
});
console.log(`[bdfd-ai] answer model: ${process.env.BOT_AI_MODEL || DEFAULT_ANSWER_MODEL}`);
container.rag = rag;

await rag.init();

console.log('registered bdfd-ai');

declare module '@sapphire/pieces' {
  interface Container {
    rag: RagService;
  }
}
