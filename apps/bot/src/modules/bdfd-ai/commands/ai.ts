import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';
import { MessageFlags, type TextChannel, type ThreadChannel } from 'discord.js';
import { getAiCommandDenial } from '@lib/bdfd-ai/ai-command-access.js';
import { getBdfdAiChannelKind, resolveChannelAuthorId } from '@lib/bdfd-ai/channel-utils.js';
import { processAiRequest } from '@lib/bdfd-ai/process-request.js';

@ApplyOptions<Command.Options>({
  name: 'ai',
  description: 'Ask the BDFD AI assistant a question.'
})
export class AiCommand extends Command {
  public async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const denial = await getAiCommandDenial(interaction, '/ai');
    if (denial) {
      return interaction.reply({ content: denial, flags: MessageFlags.Ephemeral });
    }

    const userText = interaction.options.getString('message', true).trim();
    if (!userText) {
      return interaction.reply({
        content: 'Please provide a message.'
      });
    }

    // In a support post or ticket, /ai is part of the conversation: it reads and saves the same history as
    // mentions and replies, so follow-ups (either way) know what was asked before. Elsewhere it stays one-off.
    const channel = interaction.channel as TextChannel | ThreadChannel | null;
    const kind = channel ? getBdfdAiChannelKind(channel) : null;
    const ownerId = channel && kind ? await resolveChannelAuthorId(channel, kind) : null;

    return processAiRequest({
      container: this.container,
      channelId: interaction.channelId,
      userText,
      source: { type: 'interaction', interaction },
      ignoreAiEnabled: true,
      skipChannelTracking: true,
      conversation: Boolean(kind),
      exchangeLog: channel && kind && ownerId ? { kind, ownerId, title: channel.name } : undefined
    });
  }

  public registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDMPermission(false)
        .addStringOption((option) =>
          option
            .setName('message')
            .setDescription('Your question or code (use pastebin links if it is very long)')
            .setRequired(true)
            .setMaxLength(2000)
        )
    );
  }
}
