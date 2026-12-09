import type { Metadata } from 'next';

/** The home page: the landing page when signed out (see `(app)/layout.tsx`), a new chat when signed in. */
export const metadata: Metadata = {
  robots: { index: true, follow: true },
  alternates: { canonical: '/' }
};

export default function NewChatPage() {
  return null;
}
