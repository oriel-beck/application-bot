/**
 * Claude-style usage windows. A window starts with the first request after the previous one
 * ended and lasts a fixed time; usage is the billed cost (repair retries are free) since it started.
 */
export const SESSION_MS = 5 * 60 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type WindowKind = 'session' | 'week';
export const WINDOW_MS: Record<WindowKind, number> = { session: SESSION_MS, week: WEEK_MS };

/** The window that started at `startedAt`, if it is still running at `now`. */
export function activeWindow(
  startedAt: Date | null | undefined,
  now: Date,
  lengthMs: number
): { startedAt: Date; resetsAt: Date } | null {
  if (!startedAt) return null;
  const resetsAt = new Date(startedAt.getTime() + lengthMs);
  return resetsAt > now ? { startedAt, resetsAt } : null;
}

export interface WindowUsage {
  usedUsd: number;
  limitUsd: number;
  /** Null when no window is running (nothing used yet). */
  resetsAt: Date | null;
}

export type LimitCheck = { ok: true } | { ok: false; window: WindowKind; resetsAt: Date | null };

/** Costs are floats (0.015 - 0.005 = 0.00999…): compare with a millionth of a cent of slack. */
const EPSILON_USD = 1e-8;

/** A request may start while both windows are below their limits (one answer may go past them). */
export function checkLimits(usage: Record<WindowKind, WindowUsage>): LimitCheck {
  for (const window of ['week', 'session'] as const) {
    const { usedUsd, limitUsd, resetsAt } = usage[window];
    if (usedUsd >= limitUsd - EPSILON_USD) return { ok: false, window, resetsAt };
  }
  return { ok: true };
}

/** Start of the UTC day of `now`, for the global daily cap. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Cost a user is charged for an answer: repair retries are on us. */
export function billedCost(usage: { cost: number; repairCost: number }): number {
  return Math.max(0, usage.cost - usage.repairCost);
}
