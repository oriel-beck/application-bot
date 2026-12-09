/**
 * Standalone ingest (the bot's `/reingest` command does the same and also refreshes its caches).
 * Run after build:
 *   node dist/src/scripts/ingest-wiki.js
 * A running bot keeps its old caches until `/reingest` or a restart.
 */
import { saveBdscriptFunctionIndex } from '@application-bot/bdfd-core/ai/bdscript-function-index.js';
import { createChromaClient } from '@application-bot/bdfd-core/ai/chroma-client.js';
import { createOpenRouterClient } from '@application-bot/bdfd-core/ai/openrouter.js';
import { runIngest } from '@application-bot/bdfd-core/ai/ingest-runner.js';

async function main() {
  const openai = createOpenRouterClient();
  if (!openai) throw new Error('OPENROUTER_API_KEY is required');

  const chroma = createChromaClient(process.env.CHROMA_URL ?? 'http://localhost:8000');
  const { functionIndex, stats } = await runIngest({
    chroma,
    openai,
    log: (message) => console.log(message),
    onProgress: (progress) => {
      if (progress.phase === 'embed') console.log(`Upserted ${progress.done} / ${progress.total}`);
    }
  });

  if (!(await saveBdscriptFunctionIndex(functionIndex))) {
    throw new Error('Could not write json/bdscript-functions.json');
  }
  console.log(`Ingest complete: ${stats.totalChunks} chunks, ${stats.functionCount} BDScript functions.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
