import type { ReactNode } from 'react';
import { ChatView } from '@/components/chat-view';

/**
 * The chat lives in this layout rather than in the pages, so it stays mounted when a new chat
 * moves from `/` to `/c/:id` during its first answer. The pages render nothing.
 */
export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ChatView />
      {children}
    </>
  );
}
