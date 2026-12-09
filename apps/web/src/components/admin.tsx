'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { roleColor } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { GuildRole, Scope } from '@/lib/types';
import { useSession } from './session';
import { Select } from './select';

export const SCOPE_LABELS: Record<Scope, string> = {
  'usage.view': 'View usage',
  'settings.maintenance': 'Maintenance',
  'settings.models': 'Models',
  'settings.limits': 'Premium limits & daily cap',
  'access.roles': 'Role access & limits',
  'access.accounts': 'Account access & limits',
  'accounts.premium': 'Premium accounts',
  'audit.view': 'Audit log',
  'feedback.view': 'Answer feedback',
  'admins.grant': 'Grant scopes'
};

export const ADMIN_TABS: { href: string; label: string; scopes: Scope[] }[] = [
  { href: '/admin', label: 'Overview', scopes: [] },
  { href: '/admin/settings', label: 'Settings', scopes: [] },
  { href: '/admin/access', label: 'Roles', scopes: ['access.roles'] },
  { href: '/admin/accounts', label: 'Accounts', scopes: ['usage.view', 'access.accounts', 'accounts.premium'] },
  { href: '/admin/admins', label: 'Admins', scopes: ['admins.grant'] },
  { href: '/admin/feedback', label: 'Feedback', scopes: ['feedback.view'] },
  { href: '/admin/audit', label: 'Audit log', scopes: ['audit.view'] }
];

export function AdminTabs() {
  const pathname = usePathname();
  const { has } = useSession();
  return (
    <nav className="tabs">
      {ADMIN_TABS.filter((t) => !t.scopes.length || has(...t.scopes)).map((tab) => {
        const active = tab.href === '/admin' ? pathname === '/admin' : pathname.startsWith(tab.href);
        return (
          <Link key={tab.href} href={tab.href} className={`tab ${active ? 'active' : ''}`}>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Shown in place of a page the admin has no scope for. */
export function NeedsScope({ scopes, children }: { scopes: Scope[]; children: ReactNode }) {
  const { has } = useSession();
  if (has(...scopes)) return <>{children}</>;
  return (
    <div className="notice">
      You need one of these scopes for this page: {scopes.map((s) => SCOPE_LABELS[s]).join(', ')}.
    </div>
  );
}

/** The BDFD server's roles (for names and pickers). */
export function useGuildRoles(enabled = true) {
  const { data, error } = useApi<{ roles: GuildRole[] }>(enabled ? '/api/admin/guild/roles' : null);
  const byId = useMemo(() => new Map((data?.roles ?? []).map((r) => [r.id, r])), [data]);
  return { roles: data?.roles ?? null, byId, error };
}

export function RoleName({ id, roles }: { id: string; roles: Map<string, GuildRole> }) {
  const role = roles.get(id);
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <span className="role-dot" style={{ background: role ? roleColor(role.color) : undefined }} />
      {role ? role.name : <span className="mono small">{id}</span>}
    </span>
  );
}

export function RoleSelect({
  roles,
  value,
  onChange,
  exclude = []
}: {
  roles: GuildRole[] | null;
  value: string;
  onChange: (id: string) => void;
  exclude?: string[];
}) {
  return (
    <Select
      value={value || null}
      onChange={onChange}
      disabled={!roles}
      placeholder={roles ? 'Choose a role…' : 'Loading roles…'}
      aria-label="Role"
      options={(roles ?? [])
        .filter((r) => !exclude.includes(r.id))
        .map((r) => ({
          value: r.id,
          label: r.name,
          hint: r.managed ? 'bot' : undefined,
          icon: <span className="role-dot" style={{ background: roleColor(r.color) }} />
        }))}
    />
  );
}

/** A USD amount input. */
export function UsdInput({
  value,
  onChange,
  disabled
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
      <span className="muted">$</span>
      <input
        type="number"
        min={0}
        max={1000}
        step="0.01"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export const toNumber = (value: string) => (value.trim() === '' ? NaN : Number(value));
