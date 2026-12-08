'use client';

import type { ReactNode } from 'react';
import { AdminTabs } from '@/components/admin';
import { useSession } from '@/components/session';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { isAdmin } = useSession();
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <h1>Admin</h1>
        </div>
        {isAdmin ? (
          <>
            <AdminTabs />
            {children}
          </>
        ) : (
          <div className="notice">This area is for site admins.</div>
        )}
      </div>
    </div>
  );
}
