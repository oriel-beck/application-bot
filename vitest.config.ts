import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Keep in sync with apps/bot/tsconfig.json `paths` and apps/bot/.swcrc `paths`.
      '@lib': fileURLToPath(new URL('./apps/bot/src/lib', import.meta.url)),
      // Tests run the core from source; the package's `exports` point runtime imports at its built `dist/`.
      '@application-bot/bdfd-core': fileURLToPath(new URL('./packages/bdfd-core/src', import.meta.url)),
      '@application-bot/db': fileURLToPath(new URL('./packages/db/src', import.meta.url)),
      // apps/web's `@/*` path.
      '@/': fileURLToPath(new URL('./apps/web/src/', import.meta.url))
    }
  },
  test: {
    include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts']
  }
});
