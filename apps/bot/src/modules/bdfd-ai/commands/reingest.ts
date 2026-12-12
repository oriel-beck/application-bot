import { v2Message } from '@lib/components-v2.js';
import { getReingestStatus, startReingest } from '@lib/bdfd-ai/reingest.js';
import {
  buildReingestErrorEmbed,
  buildReingestProgressEmbed,
  buildReingestResultEmbed
} from '@lib/command-utils/bdfd-ai/reingest.utils.js';
import { formatIngestProgress, type ReingestRun } from '@application-bot/bdfd-core/ai/reingest.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags } from 'discord.js';
import { setTimeout as sleep } from 'node:timers/promises';

/** How often to poll the API and edit the reply, well clear of Discord's rate limits. */
const POLL_INTERVAL_MS = 5_000;
/** Interaction tokens last 15 minutes; stop editing a little before. */
const MAX_FOLLOW_MS = 14 * 60 * 1000;

@ApplyOptions<Command.Options>({
  name: 'reingest',
  description: 'Re-ingest the wiki, BDFD API and guide channels, and refresh the AI caches.',
  preconditions: ['OwnerOnly']
})
export class ReingestCommand extends Command {
  public async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let run: ReingestRun | null;
    let note: string;
    try {
      const { status, alreadyRunning } = await startReingest();
      run = status.run;
      note = alreadyRunning ? `Already running (${run?.trigger}); following that run.\n` : '';
    } catch (err) {
      return interaction.editReply(v2Message([buildReingestErrorEmbed(errorMessage(err))]));
    }
    if (!run) return interaction.editReply(v2Message([buildReingestErrorEmbed('The API returned no run.')]));
    const runId = run.id;

    const followStarted = Date.now();
    while (run.finishedAt === null) {
      const status = run.progress ? formatIngestProgress(run.progress) : 'Starting…';
      await interaction
        .editReply(v2Message([buildReingestProgressEmbed(`${note}${status}`, run.startedAt)]))
        .catch(() => undefined);
      if (Date.now() - followStarted > MAX_FOLLOW_MS) return;
      await sleep(POLL_INTERVAL_MS);
      try {
        const next = (await getReingestStatus()).run;
        // The API restarted mid-run (the run is gone) or another run replaced it.
        if (!next || next.id !== runId) {
          return interaction.editReply(
            v2Message([buildReingestErrorEmbed('Lost track of the run (did the API restart?). Check the API logs.')])
          );
        }
        run = next;
      } catch {
        // A blip: try again on the next poll.
      }
    }

    if (run.outcome) return interaction.editReply(v2Message([buildReingestResultEmbed(run.outcome)]));
    return interaction.editReply(v2Message([buildReingestErrorEmbed(run.error ?? 'Unknown error')]));
  }

  public registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder.setName(this.name).setDescription(this.description).setContexts(InteractionContextType.Guild)
    );
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
