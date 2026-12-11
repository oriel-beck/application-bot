import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { BdscriptValidationError } from '@application-bot/bdfd-core/ai/bdscript-validation.js';
import { EmptyAnswerError, UNANSWERED_TURN } from '@application-bot/bdfd-core/ai/rag.service.js';
import { classifyFailure, cleanCodeName, historyFrom, titleFrom, withCodeRefs } from './chat-utils.js';

describe('titleFrom', () => {
  it('uses the first words of the question, without code', () => {
    expect(titleFrom('How do I  make a\nban command?')).toBe('How do I make a ban command?');
    expect(titleFrom('Fix this ```\n$ban\n``` please')).toBe('Fix this please');
    expect(titleFrom('```\n$ban\n```')).toBe('Code question');
    const long = titleFrom('word '.repeat(40));
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith('word…')).toBe(true);
  });
});

describe('historyFrom', () => {
  it('keeps finished turns, marks failed answers as unanswered and starts with a question', () => {
    const rows = [
      { role: 'assistant' as const, content: 'a0', status: 'complete' },
      { role: 'user' as const, content: 'q1', status: 'complete' },
      { role: 'assistant' as const, content: 'err', status: 'error' },
      { role: 'user' as const, content: 'q2', status: 'complete' },
      { role: 'assistant' as const, content: 'half', status: 'stopped' },
      { role: 'assistant' as const, content: 'a2', status: 'complete' }
    ];
    expect(historyFrom(rows)).toEqual([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: UNANSWERED_TURN },
      { role: 'user', content: 'q2' },
      { role: 'assistant', content: 'a2' }
    ]);
  });
});

describe('classifyFailure', () => {
  it('maps errors to user-facing codes', () => {
    expect(classifyFailure(new Error('x'), true).code).toBe('stopped');
    expect(classifyFailure(new BdscriptValidationError(['bad'], []), false).code).toBe('validation');
    expect(classifyFailure(new EmptyAnswerError(), false).code).toBe('empty');
    const apiError = (status: number) =>
      OpenAI.APIError.generate(status, { error: { message: 'no' } }, 'no', new Headers());
    expect(classifyFailure(apiError(402), false).code).toBe('provider_refused');
    expect(classifyFailure(apiError(429), false).code).toBe('rate_limited');
    expect(classifyFailure(new Error('boom'), false).code).toBe('failed');
  });
});

describe('cleanCodeName', () => {
  it('keeps a plain name', () => {
    expect(cleanCodeName('Leveling system with XP')).toBe('Leveling system with XP');
  });
  it('strips quotes, labels, markdown and trailing punctuation', () => {
    expect(cleanCodeName('Name: "Ticket slash command".')).toBe('Ticket slash command');
    expect(cleanCodeName('**Welcome embed**\n\nThis names it because…')).toBe('Welcome embed');
    expect(cleanCodeName('<think>hmm</think>\nBan command')).toBe('Ban command');
  });
  it('rejects empty or rambling replies', () => {
    expect(cleanCodeName('')).toBeNull();
    expect(cleanCodeName(null)).toBeNull();
    expect(cleanCodeName('x'.repeat(100))).toBeNull();
  });
});

describe('withCodeRefs', () => {
  const ref = { title: 'Ban command', version: 2, language: 'bdscript', code: '$ban[$mentioned[1]]' };
  it('leaves a question without attachments alone', () => {
    expect(withCodeRefs('hi', [])).toBe('hi');
    expect(withCodeRefs('hi', null)).toBe('hi');
  });
  it('appends attached code in a fenced block', () => {
    const out = withCodeRefs('Fix this', [ref]);
    expect(out).toContain('Fix this');
    expect(out).toContain('Saved code "Ban command" (version 2):\n```bdscript\n$ban[$mentioned[1]]\n```');
  });
  it('names the command trigger when there is one', () => {
    expect(withCodeRefs('q', [{ ...ref, trigger: '!ban' }])).toContain(
      'Saved code "Ban command" (version 2) — command trigger: `!ban`:'
    );
  });
  it('uses another fence when the code contains backticks', () => {
    expect(withCodeRefs('q', [{ ...ref, code: '```' }])).toContain('~~~~bdscript\n```\n~~~~');
  });
  it('expands attachments in the history', () => {
    const history = historyFrom([{ role: 'user', content: 'Fix this', status: 'complete', refs: [ref] }]);
    expect(history[0]!.content).toContain('$ban[$mentioned[1]]');
  });
});
