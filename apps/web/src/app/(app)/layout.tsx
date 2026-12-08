import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/session';
import { Shell } from '@/components/shell';

/** Everything behind the Discord sign-in. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
