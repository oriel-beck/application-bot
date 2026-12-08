import type { AccountRow, AccountRule } from '@/lib/types';
import { Badge } from './ui';

/** Status, premium and override badges for an account rule. */
export function AccountBadges({
  rule
}: {
  rule: Pick<AccountRow | AccountRule, 'status' | 'premium' | 'premiumUntil' | 'sessionUsd'> | null;
}) {
  if (!rule) return null;
  const premium = rule.premium && (!rule.premiumUntil || new Date(rule.premiumUntil) > new Date());
  return (
    <span className="row" style={{ gap: 4 }}>
      {rule.status === 'allowed' && <Badge tone="ok">Allowed</Badge>}
      {rule.status === 'blocked' && <Badge tone="danger">Blocked</Badge>}
      {rule.status === 'restricted' && <Badge tone="warn">Restricted</Badge>}
      {premium && <Badge tone="accent">Premium</Badge>}
      {rule.premium && !premium && <Badge>Premium ended</Badge>}
      {rule.sessionUsd !== null && <Badge>Limit override</Badge>}
    </span>
  );
}
