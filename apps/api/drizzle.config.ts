import { defineConfig } from 'drizzle-kit';

// The API's tables live in the `web` schema of the bot's database; the bot's own migrations
// (apps/bot/drizzle) own everything in `public`.
export default defineConfig({
  schema: '../../packages/db/src/web-schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['web'],
  migrations: { schema: 'web', table: '__drizzle_migrations' },
  dbCredentials: {
    url: process.env.DATABASE_URL!
  }
});
