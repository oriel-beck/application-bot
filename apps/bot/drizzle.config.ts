import { defineConfig } from 'drizzle-kit';
export default defineConfig({
  schema: '../../packages/db/src/bot-schema.ts',
  out: './drizzle',
  dialect: 'postgresql', // 'postgresql' | 'mysql' | 'sqlite'
  dbCredentials: {
    url: process.env.DATABASE_URL!
  }
});
