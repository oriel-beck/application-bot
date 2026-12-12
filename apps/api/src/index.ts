import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import { createOpenRouterClient } from '@application-bot/bdfd-core/ai/openrouter.js';
import { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import { Alerter, startOpenRouterMonitor } from './alerts.js';
import { loadConfig } from './config.js';
import { connectDb } from './db/index.js';
import { DiscordClient } from './discord.js';
import { ModelCatalog, policyFromSettings } from './models.js';
import { defaultSettings, SettingsService } from './settings.js';
import { purgeExpiredCode } from './routes/artifacts.js';
import { purgeExpiredFeedback } from './routes/feedback.js';
import { ReingestService } from './reingest.js';
import { buildServer } from './server.js';
import { AccessService, SessionService, UsageService } from './services.js';

const config = loadConfig();
const here = dirname(fileURLToPath(import.meta.url));

const { db } = await connectDb(config.DATABASE_URL, join(here, '..', 'drizzle'));
const redis = new Redis({ host: config.REDIS_HOST });

const ai = createOpenRouterClient(config.OPENROUTER_API_KEY)!;
const rag = new RagService({
  client: ai,
  model: config.DEFAULT_MODEL,
  maxTokens: config.MAX_TOKENS,
  dataDir: config.DATA_DIR,
  finalReasoningTokens: config.FINAL_REASONING_TOKENS
});
// Start serving while the index loads; questions get 503 until it's ready.
rag.init().catch((err: unknown) => console.error('[rag] init failed:', err));

const discord = new DiscordClient({
  clientId: config.DISCORD_CLIENT_ID,
  clientSecret: config.DISCORD_CLIENT_SECRET,
  botToken: config.BOT_TOKEN,
  redirectUri: `${config.publicOrigin}/api/auth/callback`
});
const fallbackLimits = { sessionUsd: config.DEFAULT_SESSION_USD, weeklyUsd: config.DEFAULT_WEEKLY_USD };
const alerter = new Alerter(redis, config.NTFY_URL, config.NTFY_TOPIC);
const settings = new SettingsService(db, defaultSettings(config));
const reingest = new ReingestService({
  rag,
  redis,
  alert: (alert) => alerter.send(alert),
  dataDir: config.DATA_DIR
});
const catalog = new ModelCatalog(async () => policyFromSettings(await settings.get('models'), config.MIN_CONTEXT));

const app = await buildServer({
  config,
  db,
  redis,
  rag,
  ai,
  discord,
  access: new AccessService(db, redis, discord, settings, {
    guildId: config.GUILD_ID,
    ownerId: config.OWNER,
    fallback: fallbackLimits
  }),
  sessions: new SessionService(db),
  usage: new UsageService(db, settings),
  settings,
  catalog,
  alerter,
  reingest
});
startOpenRouterMonitor(alerter, config.OPENROUTER_API_KEY, {
  usageRatio: config.KEY_USAGE_ALERT_RATIO,
  lowBalanceUsd: config.LOW_BALANCE_USD
});

await app.listen({ port: config.PORT, host: config.HOST });
// Re-ingest the wiki, BDFD API and guide channels daily (the bot's `/reingest` runs it on demand).
reingest.startSchedule(config.REINGEST_CRON, config.REINGEST_TIMEZONE);

// The trash and replaced versions of saved code are kept 30 days, ratings 180 days.
const purge = () =>
  Promise.all([
    purgeExpiredCode(db)
      .then((n) => (n.artifacts || n.versions) && app.log.info(n, 'purged expired saved code'))
      .catch((err: unknown) => app.log.error({ err }, 'purging saved code failed')),
    purgeExpiredFeedback(db)
      .then((n) => n && app.log.info({ feedback: n }, 'purged expired feedback'))
      .catch((err: unknown) => app.log.error({ err }, 'purging feedback failed'))
  ]);
void purge();
setInterval(purge, 3_600_000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
