import { v2Message } from '@lib/components-v2.js';
import { currentReingest, formatIngestProgress, reingest, ReingestBusyError } from '@lib/bdfd-ai/reingest.js';
import {
  buildReingestErrorEmbed,
  buildReingestProgressEmbed,
  buildReingestResultEmbed,
  formatDuration
} from '@lib/command-utils/bdfd-ai/reingest.utils.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags } from 'discord.js';

/** Minimum gap between progress edits, to stay well clear of Discord's rate limits. */
const PROGRESS_EDIT_INTERVAL_MS = 5_000;

@ApplyOptions<Command.Options>({
  name: 'reingest',
  description: 'Re-ingest the wiki, BDFD API and guide channels, and refresh the AI caches.',
  preconditions: ['OwnerOnly']
})
export class ReingestCommand extends Command {
  public async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const inProgress = currentReingest();
    if (inProgress) {
      return interaction.reply({
        content: `A re-ingest (${inProgress.trigger}) is already running, started ${formatDuration(Date.now() - inProgress.startedAt)} ago.`,
        flags: MessageFlags.Ephemeral
      });
    }

    const startedAt = Date.now();
    await interaction.reply(v2Message([buildReingestProgressEmbed('Starting…', startedAt)], { ephemeral: true }));

    let lastEdit = 0;
    const onProgress = (status: string) => {
      const now = Date.now();
      if (now - lastEdit < PROGRESS_EDIT_INTERVAL_MS) return;
      lastEdit = now;
      interaction.editReply(v2Message([buildReingestProgressEmbed(status, startedAt, now)])).catch(() => undefined);
    };

    try {
      const outcome = await reingest('command', (progress) => onProgress(formatIngestProgress(progress)));
      return interaction.editReply(v2Message([buildReingestResultEmbed(outcome)]));
    } catch (err) {
      const message =
        err instanceof ReingestBusyError
          ? 'Another re-ingest started at the same time.'
          : err instanceof Error
            ? err.message
            : String(err);
      console.error('[bdfd-ai] Re-ingest failed:', err);
      return interaction.editReply(v2Message([buildReingestErrorEmbed(message)]));
    }
  }

  public registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder.setName(this.name).setDescription(this.description).setContexts(InteractionContextType.Guild)
    );
  }
}
