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

/** Prompt for naming saved code after what it does. */
export const CODE_NAME_PROMPT =
  'You name saved BDScript (Bot Designer for Discord) code for a list of snippets. Reply with ONLY the name: ' +
  '2 to 6 words saying what the code does (e.g. "Leveling system with XP", "Ticket slash command", ' +
  '"Welcome message embed"). No quotes, no trailing punctuation, no explanation.';

/** Clean a model's reply into a saved-code name, or `null` if nothing usable is left. */
export function cleanCodeName(reply: string | null | undefined): string | null {
  const line = (reply ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  const name = line
    .replace(/^(name|title)\s*:\s*/i, '')
    .replace(/^[*_#`"'“”‘’\s]+|[*_`"'“”‘’.!:;,\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name.length > 80) return null;
  return name;
}

/** Most code that can be attached to one question with @ (characters, all attachments together). */
export const REFS_MAX_CHARS = 40_000;
export const REFS_MAX = 5;

/** A question with its @-attached saved code appended, as the model sees it. */
export function withCodeRefs(
  content: string,
  refs: { title: string; version: number; language: string; code: string; trigger?: string | null }[] | null | undefined
): string {
  if (!refs?.length) return content;
  const blocks = refs.map((r) => {
    const fence = r.code.includes('```') ? '~~~~' : '```';
    const trigger = r.trigger ? ` — command trigger: \`${r.trigger}\`` : '';
    return `Saved code "${r.title}" (version ${r.version})${trigger}:\n${fence}${r.language || 'bdscript'}\n${r.code}\n${fence}`;
  });
  return `${content}\n\n---\nThe user attached this saved code ("@Name" in their message refers to the code named Name):\n\n${blocks.join('\n\n')}`;
}

/** The answer loop's history: finished turns only, newest `HISTORY_TURNS`, starting with a question. */
export function historyFrom(
  rows: {
    role: 'user' | 'assistant';
    content: string;
    status: string;
    refs?: Parameters<typeof withCodeRefs>[1];
  }[]
): ChatTurn[] {
  const turns = rows
    .filter((r) => r.status === 'complete')
    .map((r) => ({ role: r.role, content: r.role === 'user' ? withCodeRefs(r.content, r.refs) : r.content }));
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
