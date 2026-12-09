'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, get, post } from '@/lib/api';
import type { ChatSummary, Me, Scope } from '@/lib/types';
import { Gate } from './gate';

interface Session {
  me: Me;
  /** Re-read `/api/me` (usage, access). */
  refreshMe: () => Promise<void>;
  chats: ChatSummary[] | null;
  refreshChats: () => Promise<void>;
  setChats: (update: (chats: ChatSummary[]) => ChatSummary[]) => void;
  has: (...anyOf: Scope[]) => boolean;
  isAdmin: boolean;
  logout: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside SessionProvider');
  return session;
}

type State =
  { kind: 'loading' } | { kind: 'signed-out' } | { kind: 'error'; message: string } | { kind: 'ready'; me: Me };

/**
 * Loads the signed-in user and shows the sign-in, no-access or maintenance screen instead of the
 * app when needed. `signedOut`: the server saw no session cookie.
 */
export function SessionProvider({ children, signedOut = false }: { children: ReactNode; signedOut?: boolean }) {
  // No session cookie (checked on the server): show the landing page at once, with no request.
  const [state, setState] = useState<State>(signedOut ? { kind: 'signed-out' } : { kind: 'loading' });
  const [chats, setChatsState] = useState<ChatSummary[] | null>(null);

  const refreshMe = useCallback(async () => {
    try {
      setState({ kind: 'ready', me: await get<Me>('/api/me') });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setState({ kind: 'signed-out' });
      else setState((s) => (s.kind === 'ready' ? s : { kind: 'error', message: (err as Error).message }));
    }
  }, []);

  const refreshChats = useCallback(async () => {
    try {
      setChatsState((await get<{ chats: ChatSummary[] }>('/api/chats')).chats);
    } catch {
      setChatsState((c) => c ?? []);
    }
  }, []);

  useEffect(() => {
    if (!signedOut) void refreshMe();
  }, [signedOut, refreshMe]);

  const me = state.kind === 'ready' ? state.me : null;
  const usable = !!me && me.access.allowed && !(me.maintenance.enabled && !me.scopes.length);

  useEffect(() => {
    if (usable) void refreshChats();
  }, [usable, refreshChats]);

  const value = useMemo<Session | null>(() => {
    if (!me) return null;
    return {
      me,
      refreshMe,
      chats,
      refreshChats,
      setChats: (update) => setChatsState((c) => update(c ?? [])),
      has: (...anyOf) => anyOf.some((scope) => me.scopes.includes(scope)),
      isAdmin: me.scopes.length > 0,
      logout: async () => {
        await post('/api/auth/logout').catch(() => undefined);
        window.location.href = '/';
      }
    };
  }, [me, chats, refreshMe, refreshChats]);

  if (state.kind === 'loading') return <Gate kind="loading" />;
  if (state.kind === 'signed-out') return <Gate kind="signed-out" />;
  if (state.kind === 'error') return <Gate kind="error" message={state.message} onRetry={refreshMe} />;
  if (!state.me.access.allowed) return <Gate kind="denied" me={state.me} />;
  if (!usable) return <Gate kind="maintenance" me={state.me} />;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
