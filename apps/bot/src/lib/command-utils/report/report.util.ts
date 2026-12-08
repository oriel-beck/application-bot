import { Card, text, v2Edit } from '@lib/components-v2.js';
import {
  type CommandInteraction,
  type User,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ModalSubmitInteraction,
  Colors,
  ComponentType,
  ContainerBuilder,
  type APIContainerComponent,
  type Message
} from 'discord.js';
import { ReportCustomIDs } from '../../constants/custom-ids.js';

export function generateReportEmbed(
  interaction: CommandInteraction | ModalSubmitInteraction,
  user: User,
  reason: string,
  message?: string
) {
  return [
    new Card()
      .setTitle(`New report from ${interaction.user.tag}`)
      .setDescription(
        `${message ? `[Jump to message]${`https://discord.com/channels/${interaction.guild?.id}/${interaction.channel?.id}/${message}`}` : `[Jump to channel](${interaction.channel?.url})`}`
      )
      .setColor(Colors.Red)
      .addFields([
        {
          name: 'User',
          value: user.toString()
        },
        {
          name: 'Reason',
          value: reason
        }
      ])
  ];
}

/**
 * The report message turned green, without its buttons, with who resolved it. Works for V2
 * reports and for reports sent as embeds before the switch to Components V2.
 */
export function buildResolvedReport(message: Message, resolver: User) {
  const resolvedLine = text(`Resolved by ${resolver}.`);

  const legacy = message.embeds[0];
  if (legacy) {
    const card = new Card()
      .setTitle(legacy.title)
      .setDescription(legacy.description)
      .addFields(legacy.fields.map(({ name, value }) => ({ name, value })))
      .setColor(Colors.Green);
    return v2Edit([card, resolvedLine]);
  }

  const containers = message.components
    .filter((component) => component.type === ComponentType.Container)
    .map((component) => {
      const json = component.toJSON() as APIContainerComponent;
      return new ContainerBuilder({
        ...json,
        accent_color: Colors.Green,
        components: json.components.filter((child) => child.type !== ComponentType.ActionRow)
      });
    });
  return v2Edit([...containers, resolvedLine]);
}

export function generateReportComponents() {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(ReportCustomIDs.buttons.resolve)
        .setLabel('Resolve')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(ReportCustomIDs.buttons.delete).setLabel('Delete').setStyle(ButtonStyle.Danger)
    )
  ];
}

export function generateReportModal(user: string, message = '') {
  return new ModalBuilder()
    .setCustomId(`${ReportCustomIDs.modals.report}:${user}:${message || 'none'}`)
    .setTitle('Report for cheating in the staff application')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('reason')
          .setLabel('Provide a reason to report')
          .setRequired(true)
          .setStyle(TextInputStyle.Paragraph)
      )
    );
}
