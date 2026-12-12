import { describe, expect, it } from 'vitest';
import type OpenAI from 'openai';
import { ChromaNotFoundError } from 'chromadb';
import type { BdfdApiArgument } from './bdfd-api.js';
import type { BdscriptFunctionIndex } from './bdscript-function-index.js';
import { BdscriptValidationError } from './bdscript-validation.js';
import {
  EmptyAnswerError,
  flattenToolHistory,
  LAST_TOOL_ROUND_NOTE,
  RagService,
  ReasoningDetails,
  type RagEvent,
  type RagServiceOptions
} from './rag.service.js';

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type Reply = {
  content?: string;
  toolCalls?: { name: string; args: unknown }[];
  /** OpenRouter's usage cost for this call (USD). */
  cost?: number;
  /** Streamed `reasoning_details` deltas, sent before the content. */
  reasoningDeltas?: unknown[][];
};

const arg = (name: string): BdfdApiArgument => ({ name, type: 'String', required: true });
const index: BdscriptFunctionIndex = new Map([
  ['nomention', { url: '', file: '', kind: 'function', variants: [null] }],
  ['charCount', { url: '', file: '', kind: 'function', variants: [[arg('Text')]] }],
  ['argsCheck', { url: '', file: '', kind: 'function', variants: [[arg('Argument count'), arg('Error message')]] }]
]);

/**
 * A RagService whose OpenAI client replays `replies` in order, recording every request. With
 * `stream: true` it streams each reply in small chunks, splitting tool call arguments across chunks
 * the way the API does.
 */
function serviceWith(replies: Reply[], options: RagServiceOptions = {}) {
  const requests: {
    messages: Message[];
    tools: boolean;
    stream: boolean;
    toolChoice?: string;
    maxTokens?: number;
    reasoning?: unknown;
  }[] = [];
  let n = 0;
  const toolCalls = (reply: Reply) =>
    reply.toolCalls?.map((call, i) => ({
      id: `call_${n}_${i}`,
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.args) }
    }));
  const usage = (reply: Reply) => ({ prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost: reply.cost });

  async function* streamReply(reply: Reply) {
    for (const parts of reply.reasoningDeltas ?? []) {
      yield { choices: [{ index: 0, delta: { reasoning_details: parts } }] };
    }
    const text = reply.content ?? '';
    for (let i = 0; i < text.length; i += 7) {
      yield { choices: [{ index: 0, delta: { content: text.slice(i, i + 7) } }] };
    }
    for (const [index, call] of (toolCalls(reply) ?? []).entries()) {
      const args = call.function.arguments;
      const half = Math.floor(args.length / 2);
      yield {
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                { index, id: call.id, function: { name: call.function.name, arguments: args.slice(0, half) } }
              ]
            }
          }
        ]
      };
      yield { choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: args.slice(half) } }] } }] };
    }
    yield { choices: [], usage: usage(reply) };
  }

  const openai = {
    chat: {
      completions: {
        create: async (params: {
          messages: Message[];
          tools?: unknown;
          stream?: boolean;
          tool_choice?: string;
          max_tokens?: number;
          reasoning?: unknown;
        }) => {
          requests.push({
            messages: structuredClone(params.messages),
            tools: !!params.tools,
            stream: !!params.stream,
            toolChoice: params.tool_choice,
            maxTokens: params.max_tokens,
            reasoning: params.reasoning
          });
          const reply = replies[n++];
          if (!reply) throw new Error('unexpected extra model call');
          if (params.stream) return streamReply(reply);
          return {
            choices: [{ message: { role: 'assistant', content: reply.content ?? null, tool_calls: toolCalls(reply) } }],
            usage: usage(reply)
          };
        }
      }
    }
  };

  const service = new RagService(options) as unknown as Record<string, unknown>;
  service.openai = openai;
  service.collection = {};
  service.functionIndex = index;
  const complete = (service.completeWithTools as (...a: unknown[]) => Promise<string>).bind(service);
  const newRun = (service.newRun as (...a: unknown[]) => { usage: Record<string, number> }).bind(service);
  const messages = (): Message[] => [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'q' }
  ];
  const context = () => ({
    systemPrompt: 'sys',
    wikiChunks: new Set(),
    apiFunctionChunks: new Set(),
    apiCallbackChunks: new Set()
  });
  const run = () => complete(messages(), context());
  /** Run with streaming on (or off): returns the answer, every event, and the usage totals. */
  const runStreaming = async (stream = true) => {
    const events: RagEvent[] = [];
    const state = newRun(stream ? { onEvent: (event: RagEvent) => events.push(event) } : {});
    const answer = await complete(messages(), context(), state);
    return { answer, events, usage: state.usage };
  };
  return { run, runStreaming, requests };
}

/** The text a streaming UI would show: deltas since the last reset. */
const shownText = (events: RagEvent[]) => {
  let text = '';
  for (const event of events) {
    if (event.type === 'reset') text = '';
    if (event.type === 'text') text += event.delta;
  }
  return text;
};

const fence = (code: string) => `Here you go:\n\`\`\`\n${code}\n\`\`\``;

/** `;` inside an argument: unescaped it's two arguments, escaped (`\;`) it's one. */
const BROKEN = '$charCount[a;b]';
const FIXED = String.raw`$charCount[a\;b]`;

describe('RagService answer loop', () => {
  it('runs check_bdscript_code for the model and returns its markdown answer', async () => {
    const { run, requests } = serviceWith([
      { toolCalls: [{ name: 'check_bdscript_code', args: { codes: [`$nomention\n${BROKEN}`] } }] },
      { toolCalls: [{ name: 'check_bdscript_code', args: { codes: [`$nomention\n${FIXED}`] } }] },
      { content: fence(`$nomention\n${FIXED}`) }
    ]);

    expect(await run()).toBe(fence(`$nomention\n${FIXED}`));
    const toolResults = requests[2]!.messages.filter((m) => m.role === 'tool').map((m) => m.content);
    expect(toolResults[0]).toContain('`$charCount` got 2 argument(s)');
    expect(toolResults[1]).toBe('Code 1: no problems found.');
  });

  it('sends problems the model skipped checking back to it, and accepts the fix', async () => {
    const { run, requests } = serviceWith([{ content: fence(BROKEN) }, { content: fence(FIXED) }]);

    expect(await run()).toBe(fence(FIXED));
    const repair = requests[1]!.messages.at(-1)!;
    expect(repair.role).toBe('user');
    expect(repair.content).toContain('wrong number of arguments');
    expect(repair.content).toContain('check_bdscript_code');
    expect(requests[1]!.tools).toBe(true);
  });

  it('escapes placeholder brackets itself, without a repair round trip', async () => {
    const { run, requests } = serviceWith([{ content: fence('$argsCheck[2;Use [@user] [amount]]') }]);
    expect(await run()).toBe(fence('$argsCheck[2;Use [@user\\] [amount\\]]'));
    expect(requests).toHaveLength(1);
  });

  it('accepts prose answers with no code', async () => {
    const { run } = serviceWith([{ content: 'Use `$charCount` to count characters.' }]);
    expect(await run()).toBe('Use `$charCount` to count characters.');
  });

  it('refuses to send code that still fails after the retries', async () => {
    const broken = { content: fence('$lenght[hi]') };
    const { run, requests } = serviceWith([broken, broken, broken]);
    await expect(run()).rejects.toBeInstanceOf(BdscriptValidationError);
    expect(requests).toHaveLength(3);
  });
});

describe('RagService streaming and usage', () => {
  it('streams the answer and assembles tool calls split across chunks', async () => {
    const { runStreaming, requests } = serviceWith([
      { toolCalls: [{ name: 'check_bdscript_code', args: { codes: [`$nomention\n${FIXED}`] } }], cost: 0.001 },
      { content: fence(`$nomention\n${FIXED}`), cost: 0.002 }
    ]);

    const { answer, events, usage } = await runStreaming();
    expect(answer).toBe(fence(`$nomention\n${FIXED}`));
    expect(requests.every((r) => r.stream)).toBe(true);
    // The tool ran with the reassembled arguments.
    const toolResult = requests[1]!.messages.find((m) => m.role === 'tool');
    expect(toolResult?.content).toBe('Code 1: no problems found.');
    expect(events).toContainEqual({ type: 'status', status: 'checking' });
    expect(shownText(events)).toBe(answer);
    expect(usage).toEqual({ calls: 2, promptTokens: 200, completionTokens: 20, cost: 0.003, repairCost: 0 });
  });

  it('resets text written alongside tool calls', async () => {
    const { runStreaming } = serviceWith([
      { content: 'Let me check that.', toolCalls: [{ name: 'check_bdscript_code', args: { codes: [FIXED] } }] },
      { content: fence(FIXED) }
    ]);

    const { events } = await runStreaming();
    expect(events.some((e) => e.type === 'reset')).toBe(true);
    expect(shownText(events)).toBe(fence(FIXED));
  });

  it('resets a rejected answer, streams the repair and counts its cost separately', async () => {
    const { runStreaming } = serviceWith([
      { content: fence(BROKEN), cost: 0.01 },
      { content: fence(FIXED), cost: 0.02 }
    ]);

    const { answer, events, usage } = await runStreaming();
    expect(answer).toBe(fence(FIXED));
    expect(events).toContainEqual({ type: 'status', status: 'repairing' });
    expect(shownText(events)).toBe(fence(FIXED));
    expect(usage.cost).toBeCloseTo(0.03);
    expect(usage.repairCost).toBeCloseTo(0.02);
  });

  it('counts usage without streaming too', async () => {
    const { runStreaming, requests } = serviceWith([{ content: 'Use `$charCount` to count characters.', cost: 0.005 }]);
    const { events, usage } = await runStreaming(false);
    expect(requests[0]!.stream).toBe(false);
    expect(events).toEqual([]);
    expect(usage).toEqual({ calls: 1, promptTokens: 100, completionTokens: 10, cost: 0.005, repairCost: 0 });
  });
});

describe('ReasoningDetails', () => {
  it('joins streamed text per index and keeps whole fields', () => {
    const details = new ReasoningDetails();
    details.add([{ type: 'reasoning.text', text: 'The', format: 'unknown', index: 0 }]);
    details.add([{ type: 'reasoning.text', text: ' user', index: 0 }]);
    details.add([{ type: 'reasoning.encrypted', data: 'abc', index: 1 }]);
    details.add([{ type: 'reasoning.text', signature: 'sig', index: 0 }]);
    details.add('not an array');
    expect(details.toArray()).toEqual([
      { type: 'reasoning.text', text: 'The user', format: 'unknown', index: 0, signature: 'sig' },
      { type: 'reasoning.encrypted', data: 'abc', index: 1 }
    ]);
  });

  it('sends streamed reasoning back with the tool call turn', async () => {
    const { runStreaming, requests } = serviceWith([
      {
        reasoningDeltas: [
          [{ type: 'reasoning.text', text: 'Check ', index: 0 }],
          [{ text: 'it.', signature: 's', index: 0 }]
        ],
        toolCalls: [{ name: 'check_bdscript_code', args: { codes: [FIXED] } }]
      },
      { content: fence(FIXED) }
    ]);

    await runStreaming();
    const assistant = requests[1]!.messages.find((m) => m.role === 'assistant') as unknown as Record<string, unknown>;
    expect(assistant.reasoning_details).toEqual([
      { type: 'reasoning.text', text: 'Check it.', index: 0, signature: 's' }
    ]);
  });
});

describe('RagService empty answers', () => {
  it('asks for a final answer when a round returns no text and no tools', async () => {
    const { run, requests } = serviceWith([{ content: '' }, { content: 'Use `$charCount`.' }]);
    expect(await run()).toBe('Use `$charCount`.');
    expect(requests).toHaveLength(2);
    expect(requests[1]!.tools).toBe(false);
    expect(requests[1]!.reasoning).toBeUndefined();
    expect(requests[1]!.maxTokens).toBe(1024);
  });

  it('gives the final call a capped reasoning budget when configured', async () => {
    const { run, requests } = serviceWith([{ content: '' }, { content: 'ok' }], { finalReasoningTokens: 2048 });
    await run();
    expect(requests[0]!.reasoning).toBeUndefined();
    expect(requests[1]!.reasoning).toEqual({ max_tokens: 2048 });
    expect(requests[1]!.maxTokens).toBe(1024 + 2048);
  });

  it('throws EmptyAnswerError when the final answer is empty too', async () => {
    const { run } = serviceWith([{ content: '' }, { content: '  ' }]);
    await expect(run()).rejects.toBeInstanceOf(EmptyAnswerError);
  });
});

describe('final answer after tool rounds', () => {
  it('rewrites tool calls and results as plain text', () => {
    const flat = flattenToolHistory([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        content: 'Checking.',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_wiki', arguments: '{"query":"x"}' } }]
      },
      { role: 'tool', tool_call_id: 'c1', content: 'Found 1 excerpt' }
    ]);
    expect(flat.slice(2)).toEqual([
      { role: 'assistant', content: 'Checking.\n[called search_wiki with {"query":"x"}]' },
      { role: 'user', content: '[search_wiki result]\nFound 1 excerpt' }
    ]);
  });

  it('warns after the last tool round and asks for the answer without tools or tool history', async () => {
    const check = { toolCalls: [{ name: 'check_bdscript_code', args: { codes: [FIXED] } }] };
    const { run, requests } = serviceWith([check, check, check, check, check, check, { content: 'done' }]);
    expect(await run()).toBe('done');
    const final = requests[6]!;
    expect(final.tools).toBe(false);
    expect(final.messages.some((m) => m.role === 'tool' || ('tool_calls' in m && m.tool_calls))).toBe(false);
    expect(final.messages.some((m) => m.content === LAST_TOOL_ROUND_NOTE)).toBe(true);
    expect(requests[5]!.messages.some((m) => m.content === LAST_TOOL_ROUND_NOTE)).toBe(false);
  });
});

describe('replaced Chroma collection', () => {
  it('re-fetches the collection once when another process replaced it, and retries', async () => {
    const service = new RagService() as unknown as Record<string, unknown>;
    const stale = { name: 'stale' };
    const fresh = { name: 'fresh' };
    service.collection = stale;
    let reloads = 0;
    service.reload = async () => {
      reloads++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      service.collection = fresh;
    };
    const withCollection = (service.withCollection as (fn: (c: unknown) => Promise<string>) => Promise<string>).bind(
      service
    );
    const search = async (c: unknown) => {
      if (c === stale) throw new ChromaNotFoundError('The requested resource could not be found');
      return (c as { name: string }).name;
    };

    expect(await Promise.all([withCollection(search), withCollection(search)])).toEqual(['fresh', 'fresh']);
    expect(reloads).toBe(1);
  });

  it('passes other errors through without reloading', async () => {
    const service = new RagService() as unknown as Record<string, unknown>;
    service.collection = {};
    let reloads = 0;
    service.reload = async () => void reloads++;
    const withCollection = (service.withCollection as (fn: () => Promise<never>) => Promise<never>).bind(service);

    await expect(withCollection(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(reloads).toBe(0);
  });
});
