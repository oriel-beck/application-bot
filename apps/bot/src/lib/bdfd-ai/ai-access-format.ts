import type { AccessRules, AccessUserRule } from '../../modules/bdfd-ai/managers/ai-access.manager.js';

export function formatUsd(value: number): string {
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

const STATUS_LABEL: Record<NonNullable<AccessUserRule['status']>, string> = {
  allowed: 'allowed',
  blocked: 'blocked',
  restricted: 'restricted (read-only)'
};

function formatUserRule(u: AccessUserRule): string {
  const parts = [
    u.status ? STATUS_LABEL[u.status] : null,
    u.sessionUsd !== null && u.weeklyUsd !== null
      ? `limit ${formatUsd(u.sessionUsd)} / ${formatUsd(u.weeklyUsd)}`
      : null,
    u.premium ? `premium${u.premiumUntil ? ` until <t:${Math.floor(u.premiumUntil.getTime() / 1000)}:d>` : ''}` : null
  ].filter(Boolean);
  return `- <@${u.user}> (\`${u.user}\`): ${parts.join(', ')}${u.status && u.reason ? ` — ${u.reason}` : ''}`;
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
    '**Accounts**',
    ...(rules.users.length ? rules.users.map(formatUserRule) : ['None']),
    '',
    '**Limits** (5-hour session / week, in USD)',
    defaultLimit
      ? `- Default: ${formatUsd(defaultLimit.sessionUsd)} / ${formatUsd(defaultLimit.weeklyUsd)}`
      : '- Default: the site’s built-in limits',
    ...roleLimits.map((l) => `- <@&${l.role}>: ${formatUsd(l.sessionUsd)} / ${formatUsd(l.weeklyUsd)}`),
    '',
    '-# Account rules win over role rules (an allowed account skips them). Restricted accounts can read but not ask. A limit override replaces the role limits. A member gets the most generous limit among their roles and the default. These rules apply to the website only, not to the bot.'
  ];
  return lines.join('\n');
}
