import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().default(3001),
  HOST: z.string().default('0.0.0.0'),

  /**
   * Shared with the bot (`.env`): the bot's `/reingest` calls `/api/internal/*` with it over the
   * compose network. Unset = those routes answer 404.
   */
  INTERNAL_API_TOKEN: z.string().min(32).optional(),

  /** When the API re-ingests the wiki, BDFD API and guide channels (cron pattern, in REINGEST_TIMEZONE). */
  REINGEST_CRON: z.string().default('0 0 * * *'),
  REINGEST_TIMEZONE: z.string().default('Asia/Jerusalem'),

  REDIS_HOST: z.string().default('localhost'),
  /** Where `bdscript-functions.json` & co. live (the bot's `json/`). */
  DATA_DIR: z.string().optional(),

  OPENROUTER_API_KEY: z.string(),

  NTFY_URL: z.string().default('https://ntfy.sh'),
  NTFY_TOPIC: z.string().optional(),
  /** Alert when the OpenRouter balance falls below this. */
  LOW_BALANCE_USD: z.coerce.number().default(5),
  /** Alert when the key has used this share of its limit. */
  KEY_USAGE_ALERT_RATIO: z.coerce.number().default(0.7)
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
