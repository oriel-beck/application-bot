import {
  getLastReingest,
  isReingestDue,
  reingest,
  REINGEST_INTERVAL_MS,
  ReingestBusyError,
  setLastReingest
} from '@lib/bdfd-ai/reingest.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Events, Listener } from '@sapphire/framework';

/** How often to check whether the weekly re-ingest is due (the last run time is kept in Redis). */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** After a failed weekly run, wait this long before trying again. */
const RETRY_AFTER_FAILURE_MS = 12 * 60 * 60 * 1000;

@ApplyOptions<Listener.Options>({
  event: Events.ClientReady,
  once: true,
  name: 'bdfdAiWeeklyReingestReady'
})
export class BdfdAiWeeklyReingestReadyListener extends Listener<typeof Events.ClientReady> {
  async run() {
    let lastFailure = 0;
    const check = async () => {
      if (Date.now() - lastFailure < RETRY_AFTER_FAILURE_MS) return;
      try {
        const lastRun = await getLastReingest();
        if (lastRun === null) {
          // No record yet (first start with this feature): start the weekly clock now rather than
          // ingesting on startup. `/reingest` builds the data on demand.
          await setLastReingest(Date.now());
          return;
        }
        if (!isReingestDue(lastRun, Date.now(), REINGEST_INTERVAL_MS)) return;
        await reingest('weekly');
      } catch (err) {
        if (err instanceof ReingestBusyError) return;
        lastFailure = Date.now();
        console.error('[bdfd-ai] Weekly re-ingest failed (retrying in 12h):', err);
      }
    };

    void check();
    setInterval(() => void check(), CHECK_INTERVAL_MS);
  }
}
