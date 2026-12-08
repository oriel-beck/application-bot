import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * In production the edge Caddy sends `/api/*` to the API and everything else here, so both share
 * one origin. In development, `API_ORIGIN` (default http://127.0.0.1:3001) stands in for Caddy.
 */
const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  // The edge Caddy compresses. Next's compression would also buffer the answer stream in dev.
  compress: false,
  // `next dev` would otherwise write apps/web/AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  allowedDevOrigins: ['127.0.0.1'],
  async rewrites() {
    if (process.env.NODE_ENV === 'production') return [];
    return [{ source: '/api/:path*', destination: `${process.env.API_ORIGIN ?? 'http://127.0.0.1:3001'}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
        ]
      }
    ];
  }
};

export default config;
