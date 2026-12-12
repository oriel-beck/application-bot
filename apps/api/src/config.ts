import { z } from 'zod';
import {
  DEFAULT_ANSWER_MAX_TOKENS,
  DEFAULT_ANSWER_MODEL,
  DEFAULT_FINAL_REASONING_TOKENS
} from '@application-bot/bdfd-core/ai/openrouter.js';

const csv = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    );

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().default(3001),
  HOST: z.string().default('0.0.0.0'),
  /** Origin the browser uses (https://bdfd-ai.com). Cookies, the OAuth callback and CSRF checks depend on it. */
  PUBLIC_URL: z.url(),
  /**
   * Optional: if set, every request (but `/api/health`) must carry it in `x-bdfd-proxy-secret`.
   * Only for a frontend hosted elsewhere that proxies `/api`; not needed behind the VPS's Caddy,
   * which serves the site and the API on one origin.
   */
  PROXY_SECRET: z.string().min(32).optional(),

  /**
   * Shared with the bot (`.env`): the bot's `/reingest` calls `/api/internal/*` with it over the
   * compose network. Unset = those routes answer 404.
   */
  INTERNAL_API_TOKEN: z.string().min(32).optional(),

  /** When the API re-ingests the wiki, BDFD API and guide channels (cron pattern, in REINGEST_TIMEZONE). */
  REINGEST_CRON: z.string().default('0 0 * * *'),
  REINGEST_TIMEZONE: z.string().default('Asia/Jerusalem'),

  DATABASE_URL: z.string(),
  REDIS_HOST: z.string().default('localhost'),
  CHROMA_URL: z.string().optional(),
  /** Where `bdscript-functions.json` & co. live (the bot's `json/`). */
  DATA_DIR: z.string().optional(),

  DISCORD_CLIENT_ID: z.string(),
  DISCORD_CLIENT_SECRET: z.string(),
  /** The bot's token: membership and role checks go through the bot, so no privileged intent is needed. */
  BOT_TOKEN: z.string(),
  GUILD_ID: z.string().default('566363823137882154'),
  /** The bot owner (shared `.env`): always has access, premium and every admin scope. */
  OWNER: z.string().optional(),

  OPENROUTER_API_KEY: z.string(),
  /** Defaults for the model settings (editable on the admin pages). */
  DEFAULT_MODEL: z.string().default(DEFAULT_ANSWER_MODEL),
  /** Cheap model that suggests names for saved code. */
  NAMING_MODEL: z.string().default(DEFAULT_ANSWER_MODEL),
  RECOMMENDED_MODELS: csv(
    'google/gemini-3.1-flash-lite,openai/gpt-6-luna,google/gemini-3.7-flash,openai/gpt-6.1-terra'
  ),
  /** Models above either price (USD per million tokens) or matching the blocklist are premium (not offered yet). */
  PREMIUM_MAX_PROMPT_PER_M: z.coerce.number().default(1.5),
  PREMIUM_MAX_COMPLETION_PER_M: z.coerce.number().default(6),
  PREMIUM_BLOCKLIST: csv('*fable*,*astra*,*opus*,*-pro,*-pro:*,~*'),
  MIN_CONTEXT: z.coerce.number().int().default(32_000),
  MAX_TOKENS: z.coerce.number().int().default(DEFAULT_ANSWER_MAX_TOKENS),
  FINAL_REASONING_TOKENS: z.coerce.number().int().default(DEFAULT_FINAL_REASONING_TOKENS),

  /** Built-in limits when no default limit is set (`/ai-access limit` or the admin pages); USD per 5-hour session / week. */
  DEFAULT_SESSION_USD: z.coerce.number().default(0.1),
  DEFAULT_WEEKLY_USD: z.coerce.number().default(0.75),
  /** Premium accounts get at least these (until changed on the admin pages). */
  PREMIUM_SESSION_USD: z.coerce.number().default(0.5),
  PREMIUM_WEEKLY_USD: z.coerce.number().default(4),
  /** All users together, per UTC day, including free repair retries. */
  DAILY_CAP_USD: z.coerce.number().default(5),

  NTFY_URL: z.string().default('https://ntfy.sh'),
  NTFY_TOPIC: z.string().optional(),
  /** Alert when the OpenRouter balance falls below this. */
  LOW_BALANCE_USD: z.coerce.number().default(5),
  /** Alert when the key has used this share of its limit. */
  KEY_USAGE_ALERT_RATIO: z.coerce.number().default(0.7)
});

export type Config = z.infer<typeof schema> & { publicOrigin: string; secureCookies: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  const url = new URL(parsed.PUBLIC_URL);
  return { ...parsed, publicOrigin: url.origin, secureCookies: url.protocol === 'https:' };
}
