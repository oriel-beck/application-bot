import { Redis } from 'ioredis';
import { createOpenRouterClient } from '@application-bot/bdfd-core/ai/openrouter.js';
import { RagService } from '@application-bot/bdfd-core/ai/rag.service.js';
import { Alerter, startOpenRouterMonitor } from './alerts.js';
import { loadConfig } from './config.js';
import { ReingestService } from './reingest.js';
import { buildServer } from './server.js';

const config = loadConfig();
const redis = new Redis({ host: config.REDIS_HOST });

// Only for its Chroma and embedding clients and the function index the re-ingest compares with;
// the API answers no questions.
const rag = new RagService({ client: createOpenRouterClient(config.OPENROUTER_API_KEY)!, dataDir: config.DATA_DIR });
rag.init().catch((err: unknown) => console.error('[rag] init failed:', err));

const alerter = new Alerter(redis, config.NTFY_URL, config.NTFY_TOPIC);
const reingest = new ReingestService({
  rag,
  redis,
  alert: (alert) => alerter.send(alert),
  dataDir: config.DATA_DIR
});

const app = await buildServer({ config, reingest });
startOpenRouterMonitor(alerter, config.OPENROUTER_API_KEY, {
  usageRatio: config.KEY_USAGE_ALERT_RATIO,
  lowBalanceUsd: config.LOW_BALANCE_USD
});

await app.listen({ port: config.PORT, host: config.HOST });
// Re-ingest the wiki, BDFD API and guide channels daily (the bot's `/reingest` runs it on demand).
reingest.startSchedule(config.REINGEST_CRON, config.REINGEST_TIMEZONE);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
