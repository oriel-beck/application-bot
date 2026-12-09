import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/session';
import { Shell } from '@/components/shell';
import { SESSION_COOKIE, SITE_URL } from '@/lib/site';

/** The app is private to each user: only the home page (`(chat)/page.tsx`) is indexed. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Everything behind the Discord sign-in. Without a session cookie the visitor is signed out for
 * sure, so the landing page is rendered on the server (what search engines see) instead of a
 * spinner while `/api/me` answers 401.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const signedOut = !(await cookies()).has(SESSION_COOKIE);
  return (
    <>
      {/* Discord's custom link preview (React puts the <link> in <head>, where Discord reads it). */}
      <link rel="discord:component-embed" type="application/json" href={`${SITE_URL}/discord-embed.json`} />
      <SessionProvider signedOut={signedOut}>
        <Shell>{children}</Shell>
      </SessionProvider>
    </>
  );
}
