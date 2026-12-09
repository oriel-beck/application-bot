import Link from 'next/link';
import type { ReactNode } from 'react';
import type { EmbedPage } from '@/lib/discord-embed';
import { EmbedLink } from './embed-link';
import { Logo } from './icons';

export const OPERATOR = 'Oriel Beck';
export const CONTACT_DISCORD_ID = '311808747141857292';

/** Layout of the public Terms and Privacy pages. */
export function LegalPage({
  title,
  updated,
  embed,
  children
}: {
  title: string;
  updated: string;
  /** Its Discord link-preview card. */
  embed: EmbedPage;
  children: ReactNode;
}) {
  return (
    <div className="page" style={{ height: '100dvh' }}>
      <EmbedLink page={embed} />
      <article className="legal">
        <Link href="/" className="brand">
          <Logo size={26} /> BDFD AI
        </Link>
        <h1>{title}</h1>
        <p className="muted small">
          Last updated: {updated} · Operator: {OPERATOR} · Contact: Discord user ID <code>{CONTACT_DISCORD_ID}</code>,
          or BDFD server staff, who can reach the operator.
        </p>
        {children}
        <p className="muted small" style={{ marginTop: 40 }}>
          <Link href="/terms">Terms of Service</Link> · <Link href="/privacy">Privacy Policy</Link> · Source:{' '}
          <a href="https://github.com/oriel-beck/application-bot" target="_blank" rel="noreferrer">
            github.com/oriel-beck/application-bot
          </a>
        </p>
      </article>
    </div>
  );
}
