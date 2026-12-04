import { v2Edit } from '@lib/components-v2.js';
import { generateApplyComponents, generateApplyEmbed } from '@lib/command-utils/apply/apply.utils.js';
import { ApplyCustomIDs } from '@lib/constants/custom-ids.js';
import { Application } from '@lib/types.js';
import { applicationExists } from '@lib/util.js';
import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js';

@ApplyOptions<InteractionHandler.Options>({
  interactionHandlerType: InteractionHandlerTypes.SelectMenu
})
export class SelectSelectHandler extends InteractionHandler {
  public async run(interaction: StringSelectMenuInteraction) {
    const questionNum = Number(interaction.values[0]);
    const app = (await this.container.applications
      .get(interaction.user.id)
      .then((res) => res.at(0))
      .catch(() => null)) as Application;

    if (!app || !applicationExists(app)) {
      return interaction.reply({
        content: 'This application is no longer active.',
        flags: MessageFlags.Ephemeral
      });
    }

    return interaction
      .update(
        v2Edit([
          ...generateApplyEmbed(app!.questions[questionNum], app!.answers[questionNum], questionNum),
          ...generateApplyComponents(app!.answers, questionNum)
        ])
      )
      .catch(() => null);
  }

  public parse(interaction: StringSelectMenuInteraction) {
    return interaction.customId === ApplyCustomIDs.selects.edit ? this.some() : this.none();
  }
}
