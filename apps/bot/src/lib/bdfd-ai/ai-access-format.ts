import type { AccessRules } from '../../modules/bdfd-ai/managers/ai-access.manager.js';

export function formatUsd(value: number): string {
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

/** Body of `/ai-access show`: how the web chat decides who may use it, and the limits. */
export function formatAccessRules(rules: AccessRules): string {
  const allowed = rules.roles.filter((r) => r.mode === 'allow');
  const blocked = rules.roles.filter((r) => r.mode === 'block');
  const defaultLimit = rules.limits.find((l) => l.role === null);
  const roleLimits = rules.limits.filter((l) => l.role !== null);

  const lines = [
    '**Who may use the site**',
    allowed.length
      ? `Members with one of: ${allowed.map((r) => `<@&${r.role}>`).join(', ')}`
      : 'Every member of the server (no allowed roles set).',
    `Blocked roles: ${blocked.length ? blocked.map((r) => `<@&${r.role}>`).join(', ') : 'none'}`,
    '',
    '**Blocked users**',
    ...(rules.blockedUsers.length
      ? rules.blockedUsers.map((u) => `- <@${u.user}> (\`${u.user}\`)${u.reason ? `: ${u.reason}` : ''}`)
      : ['None']),
    '',
    '**Limits** (5-hour session / week, in USD)',
    defaultLimit
      ? `- Default: ${formatUsd(defaultLimit.sessionUsd)} / ${formatUsd(defaultLimit.weeklyUsd)}`
      : '- Default: the site’s built-in limits',
    ...roleLimits.map((l) => `- <@&${l.role}>: ${formatUsd(l.sessionUsd)} / ${formatUsd(l.weeklyUsd)}`),
    '',
    '-# Blocked users and roles win over allowed roles. A member gets the most generous limit among their roles and the default. These rules apply to the website only, not to the bot.'
  ];
  return lines.join('\n');
}
