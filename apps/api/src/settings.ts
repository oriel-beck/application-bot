import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/index.js';
import { settings } from '@application-bot/db/web-schema.js';

const usd = z.number().min(0).max(1000);
const modelId = z.string().min(1).max(200);

/** Site settings edited on the admin pages. Missing ones fall back to the environment. */
export const SETTINGS_SCHEMAS = {
  maintenance: z.object({
    enabled: z.boolean(),
    message: z.string().trim().max(500)
  }),
  models: z.object({
    defaultModel: modelId,
    recommended: z.array(modelId).max(20),
    /** USD per million tokens; models above either price are premium. */
    maxPromptPerM: z.number().min(0).max(1000),
    maxCompletionPerM: z.number().min(0).max(1000),
    /** Globs (`*` = anything) for models that are premium whatever their price. */
    premiumBlocklist: z.array(z.string().min(1).max(100)).max(50)
  }),
  limits: z.object({
    /** Premium accounts get at least these (USD per 5-hour session / week). */
    premiumSessionUsd: usd,
    premiumWeeklyUsd: usd,
    /** All users together, per UTC day, repairs included. */
    dailyCapUsd: usd
  })
};

export type SettingKey = keyof typeof SETTINGS_SCHEMAS;
export type Settings = { [K in SettingKey]: z.infer<(typeof SETTINGS_SCHEMAS)[K]> };
export const SETTING_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingKey[];

export function defaultSettings(config: Config): Settings {
  return {
    maintenance: { enabled: false, message: 'The site is down for maintenance. Please check back soon.' },
    models: {
      defaultModel: config.DEFAULT_MODEL,
      recommended: config.RECOMMENDED_MODELS,
      maxPromptPerM: config.PREMIUM_MAX_PROMPT_PER_M,
      maxCompletionPerM: config.PREMIUM_MAX_COMPLETION_PER_M,
      premiumBlocklist: config.PREMIUM_BLOCKLIST
    },
    limits: {
      premiumSessionUsd: config.PREMIUM_SESSION_USD,
      premiumWeeklyUsd: config.PREMIUM_WEEKLY_USD,
      dailyCapUsd: config.DAILY_CAP_USD
    }
  };
}

/**
 * Stored values over the defaults. A stored value that no longer parses (the schema changed) is
 * ignored rather than breaking the site.
 */
export function mergeSettings(defaults: Settings, stored: { key: string; value: unknown }[]): Settings {
  const merged = { ...defaults } as Record<SettingKey, unknown>;
  for (const row of stored) {
    if (!(row.key in SETTINGS_SCHEMAS)) continue;
    const key = row.key as SettingKey;
    const parsed = SETTINGS_SCHEMAS[key].safeParse(row.value);
    if (parsed.success) merged[key] = parsed.data;
  }
  return merged as Settings;
}

/** Settings cached in memory (the API runs as one instance, and writes go through here). */
export class SettingsService {
  private cache: Settings | null = null;
  private loadedAt = 0;

  constructor(
    private readonly db: Db,
    private readonly defaults: Settings
  ) {}

  async all(): Promise<Settings> {
    if (!this.cache || Date.now() - this.loadedAt > 60_000) {
      this.cache = mergeSettings(this.defaults, await this.db.select().from(settings));
      this.loadedAt = Date.now();
    }
    return this.cache;
  }

  async get<K extends SettingKey>(key: K): Promise<Settings[K]> {
    return (await this.all())[key];
  }

  async set<K extends SettingKey>(key: K, value: Settings[K], by: bigint): Promise<void> {
    await this.db
      .insert(settings)
      .values({ key, value, updatedBy: by })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedBy: by, updatedAt: new Date() } });
    this.cache = null;
  }

  /** Back to the environment's default. */
  async reset(key: SettingKey): Promise<void> {
    await this.db.delete(settings).where(eq(settings.key, key));
    this.cache = null;
  }
}
