import { Card, v2Message } from '@lib/components-v2.js';
import { formatAccessRules, formatUsd } from '@lib/bdfd-ai/ai-access-format.js';
import { ApplyOptions } from '@sapphire/decorators';
import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, MessageFlags, type User } from 'discord.js';
import { AccessRuleError, MAX_LIMIT_USD, type AccountStatus } from '@application-bot/db/access-rules.js';

/** Who may use the BDFD AI website and how much. Bot owner only; never affects the bot's own AI. */
@ApplyOptions<Subcommand.Options>({
  name: 'ai-access',
  description: 'Manage who may use the BDFD AI website (owner only).',
  preconditions: ['OwnerOnly'],
  subcommands: [
    {
      name: 'role',
      type: 'group',
      entries: [
        { name: 'allow', chatInputRun: 'roleAllow' },
        { name: 'block', chatInputRun: 'roleBlock' },
        { name: 'remove', chatInputRun: 'roleRemove' }
      ]
    },
    {
      name: 'user',
      type: 'group',
      entries: [
        { name: 'allow', chatInputRun: 'userAllow' },
        { name: 'block', chatInputRun: 'userBlock' },
        { name: 'restrict', chatInputRun: 'userRestrict' },
        { name: 'reset', chatInputRun: 'userReset' }
      ]
    },
    {
      name: 'limit',
      type: 'group',
      entries: [
        { name: 'set', chatInputRun: 'limitSet' },
        { name: 'remove', chatInputRun: 'limitRemove' }
      ]
    },
    { name: 'show', chatInputRun: 'show' }
  ]
})
export class AiAccessCommand extends Subcommand {
  public async roleAllow(interaction: Subcommand.ChatInputCommandInteraction) {
    const role = interaction.options.getRole('role', true);
    return this.run(interaction, async () => {
      await this.container.aiAccess.rules.setRole(role.id, 'allow', interaction.user.id);
      return `${role} is now an allowed role. Only members with an allowed role may use the site.`;
    });
  }

  public async roleBlock(interaction: Subcommand.ChatInputCommandInteraction) {
    const role = interaction.options.getRole('role', true);
    return this.run(interaction, async () => {
      await this.container.aiAccess.rules.setRole(role.id, 'block', interaction.user.id);
      return `Members with ${role} can no longer use the site.`;
    });
  }

  public async roleRemove(interaction: Subcommand.ChatInputCommandInteraction) {
    const role = interaction.options.getRole('role', true);
    return this.run(interaction, async () =>
      (await this.container.aiAccess.rules.removeRole(role.id, interaction.user.id))
        ? `Removed the rule for ${role}.`
        : `${role} had no rule.`
    );
  }

  public async userAllow(interaction: Subcommand.ChatInputCommandInteraction) {
    return this.userStatus(interaction, 'allowed', (user) => `${user} may use the site, whatever their roles.`);
  }

  public async userBlock(interaction: Subcommand.ChatInputCommandInteraction) {
    return this.userStatus(interaction, 'blocked', (user) => `${user} can no longer use the site.`);
  }

  public async userRestrict(interaction: Subcommand.ChatInputCommandInteraction) {
    return this.userStatus(
      interaction,
      'restricted',
      (user) => `${user} can still read their chats and saved code, but can't ask questions.`
    );
  }

  public async userReset(interaction: Subcommand.ChatInputCommandInteraction) {
    const user = interaction.options.getUser('user', true);
    return this.run(interaction, async () =>
      (await this.container.aiAccess.rules.setStatus(user.id, null, null, interaction.user.id))
        ? `${user} is back to the role rules.`
        : `${user} had no account status.`
    );
  }

  private userStatus(
    interaction: Subcommand.ChatInputCommandInteraction,
    status: AccountStatus,
    done: (user: User) => string
  ) {
    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason');
    return this.run(interaction, async () => {
      await this.container.aiAccess.rules.setStatus(user.id, status, reason, interaction.user.id);
      return done(user);
    });
  }

  public async limitSet(interaction: Subcommand.ChatInputCommandInteraction) {
    const role = interaction.options.getRole('role');
    const session = interaction.options.getNumber('session', true);
    const weekly = interaction.options.getNumber('weekly', true);
    return this.run(interaction, async () => {
      await this.container.aiAccess.rules.setLimit(
        role?.id ?? null,
        { sessionUsd: session, weeklyUsd: weekly },
        interaction.user.id
      );
      return `${role ? `Limit for ${role}` : 'Default limit'}: ${formatUsd(session)} per 5 hours, ${formatUsd(weekly)} per week.`;
    });
  }

  public async limitRemove(interaction: Subcommand.ChatInputCommandInteraction) {
    const role = interaction.options.getRole('role');
    return this.run(interaction, async () =>
      (await this.container.aiAccess.rules.removeLimit(role?.id ?? null, interaction.user.id))
        ? `Removed the ${role ? `limit for ${role}` : 'default limit'}.`
        : `There was no ${role ? `limit for ${role}` : 'default limit'}.`
    );
  }

  public async show(interaction: Subcommand.ChatInputCommandInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const rules = await this.container.aiAccess.getRules().catch((err: unknown) => {
      console.error('[ai-access show]', err);
      return null;
    });
    if (!rules) return interaction.editReply('Could not load the access rules because the database request failed.');
    return interaction.editReply(
      v2Message([new Card().setTitle('BDFD AI website access').setDescription(formatAccessRules(rules))])
    );
  }

  private async run(interaction: Subcommand.ChatInputCommandInteraction, change: () => Promise<string>) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      return await interaction.editReply({ content: await change(), allowedMentions: { parse: [] } });
    } catch (err) {
      if (err instanceof AccessRuleError) return interaction.editReply(err.message);
      console.error(
        `[ai-access ${interaction.options.getSubcommandGroup()} ${interaction.options.getSubcommand()}]`,
        err
      );
      return interaction.editReply('The change failed because the database request failed. Please try again.');
    }
  }

  public registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild)
        .addSubcommandGroup((group) =>
          group
            .setName('role')
            .setDescription('Allow or block a role on the website.')
            .addSubcommand((sub) =>
              sub
                .setName('allow')
                .setDescription('Once any role is allowed, only members with an allowed role may use the site.')
                .addRoleOption((o) => o.setName('role').setDescription('The role').setRequired(true))
            )
            .addSubcommand((sub) =>
              sub
                .setName('block')
                .setDescription('Members with this role may not use the site.')
                .addRoleOption((o) => o.setName('role').setDescription('The role').setRequired(true))
            )
            .addSubcommand((sub) =>
              sub
                .setName('remove')
                .setDescription('Remove the allow or block rule of a role.')
                .addRoleOption((o) => o.setName('role').setDescription('The role').setRequired(true))
            )
        )
        .addSubcommandGroup((group) =>
          group
            .setName('user')
            .setDescription('Account rules (they win over role rules).')
            .addSubcommand((sub) =>
              sub
                .setName('allow')
                .setDescription('Whitelist: the user may use the site whatever their roles.')
                .addUserOption((o) => o.setName('user').setDescription('The user (or ID)').setRequired(true))
                .addStringOption((o) => o.setName('reason').setDescription('Why').setMaxLength(500))
            )
            .addSubcommand((sub) =>
              sub
                .setName('block')
                .setDescription('Block a user from the site.')
                .addUserOption((o) => o.setName('user').setDescription('The user (or ID)').setRequired(true))
                .addStringOption((o) => o.setName('reason').setDescription('Why').setMaxLength(500))
            )
            .addSubcommand((sub) =>
              sub
                .setName('restrict')
                .setDescription('Read-only: the user keeps their chats and saved code but cannot ask.')
                .addUserOption((o) => o.setName('user').setDescription('The user (or ID)').setRequired(true))
                .addStringOption((o) => o.setName('reason').setDescription('Why').setMaxLength(500))
            )
            .addSubcommand((sub) =>
              sub
                .setName('reset')
                .setDescription('Remove the account status (limit override and premium stay).')
                .addUserOption((o) => o.setName('user').setDescription('The user (or ID)').setRequired(true))
            )
        )
        .addSubcommandGroup((group) =>
          group
            .setName('limit')
            .setDescription('Usage limits in USD (5-hour session and weekly).')
            .addSubcommand((sub) =>
              sub
                .setName('set')
                .setDescription('Set the default limit, or a role’s limit.')
                .addNumberOption((o) =>
                  o
                    .setName('session')
                    .setDescription('USD per 5-hour session')
                    .setRequired(true)
                    .setMinValue(0)
                    .setMaxValue(MAX_LIMIT_USD)
                )
                .addNumberOption((o) =>
                  o
                    .setName('weekly')
                    .setDescription('USD per week')
                    .setRequired(true)
                    .setMinValue(0)
                    .setMaxValue(MAX_LIMIT_USD)
                )
                .addRoleOption((o) => o.setName('role').setDescription('Leave empty for the default limit'))
            )
            .addSubcommand((sub) =>
              sub
                .setName('remove')
                .setDescription('Remove the default limit or a role’s limit.')
                .addRoleOption((o) => o.setName('role').setDescription('Leave empty for the default limit'))
            )
        )
        .addSubcommand((sub) => sub.setName('show').setDescription('Show the website access rules and limits.'))
    );
  }
}
