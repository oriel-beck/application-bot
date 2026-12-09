import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from '@application-bot/db/web-schema.js';

export type Db = NodePgDatabase<typeof schema>;

export async function connectDb(url: string, migrationsFolder: string): Promise<{ db: Db; pool: pg.Pool }> {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder, migrationsSchema: 'web', migrationsTable: '__drizzle_migrations' });
  return { db, pool };
}
