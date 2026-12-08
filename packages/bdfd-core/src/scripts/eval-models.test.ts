import { describe, expect, it } from 'vitest';
import { emptyUsage, usageOf } from '../ai/rag.service.js';
import { formatReport, rankSummaries, summarize, type EvalResult } from './eval-models.js';

const result = (model: string, questionId: string, outcome: EvalResult['outcome'], cost: number, extra = {}) =>
  ({
    model,
    questionId,
    outcome,
    ms: 2000,
    usage: { ...emptyUsage(), calls: 2, cost },
    answer: outcome === 'passed' ? 'Use:\n```\n$nomention\n```' : undefined,
    ...extra
  }) satisfies EvalResult;

describe('eval summaries', () => {
  const results: EvalResult[] = [
    result('cheap', 'q1', 'passed', 0.001),
    result('cheap', 'q2', 'validation', 0.002),
    result('good', 'q1', 'passed', 0.01, { usage: { ...emptyUsage(), cost: 0.01, repairCost: 0.004 } }),
    result('good', 'q2', 'passed', 0.02),
    result('cheap', 'q3', 'empty', 0.003, { answer: 'I could not generate a response.' })
  ];

  it('counts passes, repairs, code answers and cost per model', () => {
    const [cheap, good] = summarize(results);
    expect(cheap).toMatchObject({ model: 'cheap', questions: 3, passed: 1, repaired: 0, withCode: 1 });
    expect(cheap!.totalCost).toBeCloseTo(0.006);
    expect(cheap!.avgCost).toBeCloseTo(0.002);
    expect(good).toMatchObject({ model: 'good', passed: 2, repaired: 1, withCode: 2, avgSeconds: 2 });
  });

  it('ranks by pass rate, then by cost', () => {
    const ranked = rankSummaries(summarize([...results, result('cheaper', 'q1', 'passed', 0.0001)]));
    expect(ranked.map((s) => s.model)).toEqual(['cheaper', 'good', 'cheap']);
  });

  it('reports every question with each model and outcome', () => {
    const report = formatReport(summarize(results), results, [
      { id: 'q1', question: 'How do I\nban?' },
      { id: 'q2', question: 'Timers?' }
    ]);
    expect(report).toContain('| good | 2/2 | 1 | 2 |');
    expect(report).toContain('> How do I\n> ban?');
    expect(report).toContain('### cheap: validation');
  });
});

describe('usageOf', () => {
  it('reads usage attached to an error and defaults to zero', () => {
    const err = Object.assign(new Error('x'), { usage: { ...emptyUsage(), cost: 0.5 } });
    expect(usageOf(err).cost).toBe(0.5);
    expect(usageOf(new Error('y'))).toEqual(emptyUsage());
    expect(usageOf('nope')).toEqual(emptyUsage());
  });
});
