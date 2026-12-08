import { v2Message } from '@lib/components-v2.js';
import { generateAboutEmbed } from '@lib/command-utils/about/about.utils.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';

@ApplyOptions<Command.Options>({
  name: 'about',
  description: 'View information about Application Bot.'
})
export class SlashCommand extends Command {
  public async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return interaction.reply(v2Message(generateAboutEmbed()));
  }

  public registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder.setName(this.name).setDescription(this.description).setDMPermission(false)
    );
  }
}
