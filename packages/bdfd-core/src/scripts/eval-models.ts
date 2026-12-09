/**
 * Compare chat models on a set of questions, through the real answer loop (wiki retrieval, tools,
 * validation and repair), to choose the web chat's recommended models.
 *
 *   node packages/bdfd-core/dist/scripts/eval-models.js \
 *     --questions eval/questions.json --models openai/gpt-4o-mini,anthropic/claude-haiku-5.5 [--out eval/report]
 *     [--limit 10] [--concurrency 3] [--max-tokens 4096] [--final-reasoning 2048]
 *
 * Needs OPENROUTER_API_KEY, CHROMA_URL, and `json/bdscript-functions.json` in the working directory.
 * `--questions` is a JSON array of `{ "id": string, "question": string }`. Questions from real users
 * must stay out of git (`eval/` is gitignored).
 *
 * Writes `<out>/results.json` (every answer) and `<out>/report.md` (summary + answers to review).
 * "Passed" means the answer's code passed validation, not that the answer is right: read the answers.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createOpenRouterClient } from '../ai/openrouter.js';
import { BdscriptValidationError } from '../ai/bdscript-validation.js';
import { extractCodeBlocks } from '../ai/code-check.js';
import { EmptyAnswerError, RagService, usageOf, type RagUsage } from '../ai/rag.service.js';

interface EvalQuestion {
  id: string;
  question: string;
}

/**
 * `empty`: the model wrote no answer (`EmptyAnswerError`, e.g. a reasoning model spent its whole
 * token budget thinking). `timeout`: no answer within `QUESTION_TIMEOUT_MS`.
 */
export type EvalOutcome = 'passed' | 'empty' | 'validation' | 'error' | 'timeout';

export interface EvalResult {
  model: string;
  questionId: string;
  outcome: EvalOutcome;
  ms: number;
  usage: RagUsage;
  answer?: string;
  error?: string;
}

export interface ModelSummary {
  model: string;
  questions: number;
  passed: number;
  /** Answers that needed at least one repair round. */
  repaired: number;
  withCode: number;
  avgCost: number;
  avgSeconds: number;
  totalCost: number;
}

const QUESTION_TIMEOUT_MS = 180_000;

export function summarize(results: EvalResult[]): ModelSummary[] {
  const byModel = new Map<string, EvalResult[]>();
  for (const result of results) {
    byModel.set(result.model, [...(byModel.get(result.model) ?? []), result]);
  }
  return [...byModel].map(([model, rows]) => {
    const totalCost = rows.reduce((sum, r) => sum + r.usage.cost, 0);
    return {
      model,
      questions: rows.length,
      passed: rows.filter((r) => r.outcome === 'passed').length,
      repaired: rows.filter((r) => r.usage.repairCost > 0).length,
      withCode: rows.filter((r) => r.outcome === 'passed' && r.answer && extractCodeBlocks(r.answer).length > 0).length,
      avgCost: rows.length ? totalCost / rows.length : 0,
      avgSeconds: rows.length ? rows.reduce((sum, r) => sum + r.ms, 0) / rows.length / 1000 : 0,
      totalCost
    };
  });
}

/** Best pass rate first, then cheapest. */
export function rankSummaries(summaries: ModelSummary[]): ModelSummary[] {
  return [...summaries].sort(
    (a, b) => b.passed / (b.questions || 1) - a.passed / (a.questions || 1) || a.avgCost - b.avgCost
  );
}

export function formatReport(summaries: ModelSummary[], results: EvalResult[], questions: EvalQuestion[]): string {
  const lines = [
    '# Model eval',
    '',
    '"Passed" = a non-empty answer whose code passed validation (after repairs, if any). It does not mean the answer is right: review the answers below. "With code" = passed answers that contain a code block.',
    '',
    '| Model | Passed | Repaired | With code | Avg cost | Avg time | Total cost |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rankSummaries(summaries).map(
      (s) =>
        `| ${s.model} | ${s.passed}/${s.questions} | ${s.repaired} | ${s.withCode} | $${s.avgCost.toFixed(4)} | ` +
        `${s.avgSeconds.toFixed(1)}s | $${s.totalCost.toFixed(3)} |`
    ),
    ''
  ];
  for (const question of questions) {
    const rows = results.filter((r) => r.questionId === question.id);
    if (!rows.length) continue;
    lines.push(`## ${question.id}`, '', '> ' + question.question.trim().split('\n').join('\n> '), '');
    for (const row of rows) {
      lines.push(
        `### ${row.model}: ${row.outcome} (${(row.ms / 1000).toFixed(1)}s, $${row.usage.cost.toFixed(4)})`,
        '',
        row.answer ?? `_${row.error ?? 'no answer'}_`,
        ''
      );
    }
  }
  return lines.join('\n');
}

async function runOne(rag: RagService, model: string, question: EvalQuestion, maxTokens: number) {
  const started = Date.now();
  try {
    const res = await rag.query(question.question, [], {
      mode: 'chat',
      model,
      maxTokens,
      signal: AbortSignal.timeout(QUESTION_TIMEOUT_MS)
    });
    return { outcome: 'passed' as const, usage: res.usage, answer: res.answer, ms: Date.now() - started };
  } catch (err) {
    const outcome: EvalOutcome =
      err instanceof BdscriptValidationError
        ? 'validation'
        : err instanceof EmptyAnswerError
          ? 'empty'
          : // Only our timeout aborts requests; the OpenAI SDK reports it as "Request was aborted."
            err instanceof Error && (err.name === 'TimeoutError' || /aborted/i.test(err.message))
            ? 'timeout'
            : 'error';
    const lastAttempt = err instanceof BdscriptValidationError ? err.attempts?.at(-1)?.answer : undefined;
    return {
      outcome,
      usage: usageOf(err),
      answer: lastAttempt,
      error: err instanceof Error ? err.message : String(err),
      ms: Date.now() - started
    };
  }
}

/** Run `tasks` with at most `limit` in flight. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]!();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

async function main() {
  const { values } = parseArgs({
    options: {
      questions: { type: 'string' },
      models: { type: 'string' },
      out: { type: 'string', default: 'eval/report' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '3' },
      'max-tokens': { type: 'string', default: '4096' },
      'final-reasoning': { type: 'string', default: '2048' }
    }
  });
  if (!values.questions || !values.models) {
    throw new Error('Usage: eval-models --questions <file.json> --models <a,b,...> [--out dir] [--limit n]');
  }
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set');

  let questions = JSON.parse(await readFile(values.questions, 'utf8')) as EvalQuestion[];
  if (values.limit) questions = questions.slice(0, Number(values.limit));
  const models = values.models
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const maxTokens = Number(values['max-tokens']);

  const client = createOpenRouterClient(apiKey)!;
  const rag = new RagService({ client, finalReasoningTokens: Number(values['final-reasoning']) || undefined });
  await rag.init();
  if (!rag.isReady) throw new Error('RAG service not ready (Chroma or the function index is missing)');

  console.log(`Evaluating ${models.length} model(s) on ${questions.length} question(s)...`);
  const results: EvalResult[] = [];
  // Models run in parallel; each model answers its questions `concurrency` at a time.
  await Promise.all(
    models.map((model) =>
      pool(
        questions.map((question) => async () => {
          const result = await runOne(rag, model, question, maxTokens);
          results.push({ model, questionId: question.id, ...result });
          console.log(`${model} ${question.id}: ${result.outcome} (${(result.ms / 1000).toFixed(1)}s)`);
        }),
        Number(values.concurrency)
      )
    )
  );

  const order = new Map(questions.map((q, i) => [q.id, i]));
  results.sort((a, b) => order.get(a.questionId)! - order.get(b.questionId)! || a.model.localeCompare(b.model));
  const summaries = summarize(results);
  await mkdir(values.out, { recursive: true });
  await writeFile(join(values.out, 'results.json'), JSON.stringify(results, null, 2));
  await writeFile(join(values.out, 'report.md'), formatReport(summaries, results, questions));

  console.table(
    rankSummaries(summaries).map((s) => ({
      model: s.model,
      passed: `${s.passed}/${s.questions}`,
      repaired: s.repaired,
      withCode: s.withCode,
      avgCost: s.avgCost.toFixed(4),
      avgSeconds: s.avgSeconds.toFixed(1)
    }))
  );
  console.log(`Report: ${join(values.out, 'report.md')}`);
}

// Only when run as a script, so tests can import the helpers.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
