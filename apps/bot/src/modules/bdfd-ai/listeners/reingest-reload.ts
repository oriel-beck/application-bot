import { REINGEST_DONE_CHANNEL } from '@application-bot/bdfd-core/ai/reingest.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Events, Listener } from '@sapphire/framework';

/**
 * The re-ingest runs in the web API. When it finishes, the API publishes on Redis; reload the
 * bot's caches then (the Chroma handle, the `/search wiki` index, and the function list the API
 * wrote to the shared `json/`).
 */
@ApplyOptions<Listener.Options>({
  event: Events.ClientReady,
  once: true,
  name: 'bdfdAiReingestReloadReady'
})
export class BdfdAiReingestReloadReadyListener extends Listener<typeof Events.ClientReady> {
  async run() {
    // A subscribed connection can't run other commands, so use its own.
    const subscriber = this.container.redis.duplicate();
    subscriber.on('message', (channel) => {
      if (channel !== REINGEST_DONE_CHANNEL) return;
      this.container.rag
        .reload()
        .then((result) =>
          console.log(`[bdfd-ai] Reloaded after the API's re-ingest (${result.functionCount} functions)`)
        )
        .catch((err) => console.error('[bdfd-ai] Reload after re-ingest failed:', err));
    });
    await subscriber.subscribe(REINGEST_DONE_CHANNEL);
  }
}
