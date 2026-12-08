import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'BDFD AI', template: '%s · BDFD AI' },
  description: 'An AI assistant for Bot Designer For Discord: answers from the BDFD wiki, with checked BDScript code.',
  icons: { icon: '/icon.svg' }
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#16161b' },
    { media: '(prefers-color-scheme: light)', color: '#fbfaf8' }
  ]
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
