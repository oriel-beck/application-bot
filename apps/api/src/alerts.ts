import type { Redis } from 'ioredis';

export interface Alert {
  /** Dedup key: the same alert is sent at most once per cooldown. */
  key: string;
  title: string;
  message: string;
  priority?: 'default' | 'high' | 'urgent';
}

export interface OpenRouterKeyInfo {
  usage: number;
  limit: number | null;
}

export interface OpenRouterCredits {
  total_credits: number;
  total_usage: number;
}

/** Alerts due for the key's usage against its limit and the account balance. */
export function openRouterAlerts(
  key: OpenRouterKeyInfo | null,
  credits: OpenRouterCredits | null,
  thresholds: { usageRatio: number; lowBalanceUsd: number }
): Alert[] {
  const alerts: Alert[] = [];
  if (key?.limit && key.usage >= key.limit * thresholds.usageRatio) {
    alerts.push({
      key: 'key-usage',
      title: 'BDFD AI: OpenRouter key near its limit',
      message: `The key has used $${key.usage.toFixed(2)} of its $${key.limit.toFixed(2)} limit (${Math.round((key.usage / key.limit) * 100)}%).`,
      priority: 'high'
    });
  }
  if (credits) {
    const balance = credits.total_credits - credits.total_usage;
    if (balance < thresholds.lowBalanceUsd) {
      alerts.push({
        key: 'low-balance',
        title: 'BDFD AI: low OpenRouter balance',
        message: `The OpenRouter balance is $${balance.toFixed(2)}. Check that auto top-up is working.`,
        priority: 'high'
      });
    }
  }
  return alerts;
}

const COOLDOWN_SECONDS = 6 * 60 * 60;

/** Sends alerts to the homelab's ntfy topic, at most once per key per cooldown. */
export class Alerter {
  constructor(
    private readonly redis: Redis,
    private readonly ntfyUrl: string,
    private readonly topic: string | undefined
  ) {}

  async send(alert: Alert, cooldownSeconds = COOLDOWN_SECONDS): Promise<void> {
    console.warn(`[alert] ${alert.title}: ${alert.message}`);
    if (!this.topic) return;
    try {
      const fresh = await this.redis.set(`bdfd-web:alert:${alert.key}`, '1', 'EX', cooldownSeconds, 'NX');
      if (!fresh) return;
      await fetch(`${this.ntfyUrl.replace(/\/$/, '')}/${this.topic}`, {
        method: 'POST',
        headers: { Title: alert.title, Priority: alert.priority ?? 'default', Tags: 'robot' },
        body: alert.message,
        signal: AbortSignal.timeout(10_000)
      });
    } catch (err) {
      console.error('[alert] could not send:', err);
    }
  }
}

/** The OpenRouter key's usage/limit and the account balance (null where a call failed). */
export async function fetchOpenRouterStatus(
  apiKey: string
): Promise<{ key: OpenRouterKeyInfo | null; credits: OpenRouterCredits | null }> {
  const get = async <T>(path: string): Promise<T | null> => {
    try {
      const res = await fetch(`https://openrouter.ai/api/v1/${path}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) return null;
      return ((await res.json()) as { data: T }).data;
    } catch {
      return null;
    }
  };
  const [key, credits] = await Promise.all([get<OpenRouterKeyInfo>('key'), get<OpenRouterCredits>('credits')]);
  return { key, credits };
}

/** Checks the OpenRouter key and balance every 15 minutes. */
export function startOpenRouterMonitor(
  alerter: Alerter,
  apiKey: string,
  thresholds: { usageRatio: number; lowBalanceUsd: number }
): () => void {
  const check = async () => {
    const { key, credits } = await fetchOpenRouterStatus(apiKey);
    for (const alert of openRouterAlerts(key, credits, thresholds)) await alerter.send(alert);
  };
  void check();
  const timer = setInterval(() => void check(), 15 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
