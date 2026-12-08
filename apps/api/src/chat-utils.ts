import OpenAI from 'openai';
import { BdscriptValidationError } from '@application-bot/bdfd-core/ai/bdscript-validation.js';
import { EmptyAnswerError } from '@application-bot/bdfd-core/ai/rag.service.js';
import type { ChatTurn } from '@application-bot/bdfd-core/ai/types.js';

export const QUESTION_MAX = 8000;
export const RESTRICTED_MESSAGE = 'Your account can read its chats and saved code, but cannot ask new questions.';
export const HISTORY_TURNS = 20;
const TITLE_MAX = 60;

/** A chat's title from its first question: the first line, shortened at a word. */
export function titleFrom(question: string): string {
  const line =
    question
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Code question';
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** The answer loop's history: finished turns only, newest `HISTORY_TURNS`, starting with a question. */
export function historyFrom(rows: { role: 'user' | 'assistant'; content: string; status: string }[]): ChatTurn[] {
  const turns = rows.filter((r) => r.status === 'complete').map((r) => ({ role: r.role, content: r.content }));
  const recent = turns.slice(-HISTORY_TURNS);
  while (recent[0]?.role === 'assistant') recent.shift();
  return recent;
}

export type FailureCode = 'stopped' | 'validation' | 'empty' | 'provider_refused' | 'rate_limited' | 'failed';

/** What to tell the user about a failed answer, and whether OpenRouter refused us (alert). */
export function classifyFailure(err: unknown, aborted: boolean): { code: FailureCode; message: string } {
  if (aborted) return { code: 'stopped', message: 'Stopped.' };
  if (err instanceof BdscriptValidationError) {
    return {
      code: 'validation',
      message: 'The model could not write code that passed the BDScript checks. Try rephrasing, or another model.'
    };
  }
  if (err instanceof EmptyAnswerError) {
    return { code: 'empty', message: 'The model returned no answer. Try again, or pick another model.' };
  }
  if (err instanceof OpenAI.APIError) {
    if (err.status === 402 || err.status === 403) {
      return { code: 'provider_refused', message: 'The AI provider is unavailable right now. Please try again later.' };
    }
    if (err.status === 429) {
      return {
        code: 'rate_limited',
        message: 'This model is busy right now. Try again in a minute, or pick another model.'
      };
    }
  }
  return { code: 'failed', message: 'Something went wrong while answering. Please try again.' };
}
