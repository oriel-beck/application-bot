import { Card, v2Edit } from '@lib/components-v2.js';
import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { Colors, type ButtonInteraction, MessageFlags } from 'discord.js';
import { ApplyCustomIDs } from '../../../../lib/constants/custom-ids.js';

@ApplyOptions<InteractionHandler.Options>({
  interactionHandlerType: InteractionHandlerTypes.Button
})
export class CancelButtonHandler extends InteractionHandler {
  public async run(interaction: ButtonInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const deleted = await this.container.applications.delete(interaction.user.id).catch(() => null);

    if (!deleted) {
      return interaction.editReply('Failed to cancel application.');
    }

    interaction.editReply('Cancelled application process.');
    return interaction.message
      .edit(v2Edit([new Card().setTitle('Application cancelled.').setColor(Colors.Red)]))
      .catch(() => null);
  }

  public parse(interaction: ButtonInteraction) {
    return interaction.customId === ApplyCustomIDs.buttons.cancel ? this.some() : this.none();
  }
}
