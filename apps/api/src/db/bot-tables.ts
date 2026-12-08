/**
 * The bot's tables the API reads and, for the admin pages, writes (`ai_access_*`, and
 * `ai_exchange_log.imported_at`). They are
 * owned by apps/bot (schema + migrations in apps/bot/src/schema.ts): keep these copies in step,
 * and never generate API migrations from this file.
 */
import {
  bigint,
  boolean,
  doublePrecision,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar
} from 'drizzle-orm/pg-core';

const aiAccessRoleMode = pgEnum('ai_access_role_mode', ['allow', 'block']);
const aiExchangeKind = pgEnum('ai_exchange_kind', ['support_thread', 'intl_thread', 'ticket']);

export const aiAccessRoles = pgTable('ai_access_roles', {
  role: bigint('role', { mode: 'bigint' }).primaryKey(),
  mode: aiAccessRoleMode('mode').notNull(),
  addedBy: bigint('added_by', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

const aiAccessUserStatus = pgEnum('ai_access_user_status', ['allowed', 'blocked', 'restricted']);

export const aiAccessUsers = pgTable('ai_access_users', {
  user: bigint('user', { mode: 'bigint' }).primaryKey(),
  status: aiAccessUserStatus('status'),
  reason: varchar('reason', { length: 500 }),
  sessionUsd: doublePrecision('session_usd'),
  weeklyUsd: doublePrecision('weekly_usd'),
  premium: boolean('premium').notNull().default(false),
  premiumUntil: timestamp('premium_until', { mode: 'date' }),
  updatedBy: bigint('updated_by', { mode: 'bigint' }).notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow()
});

/** `role` 0 = the default limit. */
export const aiAccessLimits = pgTable('ai_access_limits', {
  role: bigint('role', { mode: 'bigint' }).primaryKey(),
  sessionUsd: doublePrecision('session_usd').notNull(),
  weeklyUsd: doublePrecision('weekly_usd').notNull(),
  addedBy: bigint('added_by', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

export const aiExchangeLog = pgTable('ai_exchange_log', {
  id: uuid('id').primaryKey(),
  guild: bigint('guild', { mode: 'bigint' }).notNull(),
  channel: bigint('channel', { mode: 'bigint' }).notNull(),
  kind: aiExchangeKind('kind').notNull(),
  title: text('title').notNull(),
  owner: bigint('owner', { mode: 'bigint' }).notNull(),
  asker: bigint('asker', { mode: 'bigint' }).notNull(),
  askerName: text('asker_name').notNull(),
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  sources: jsonb('sources').notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull(),
  importedAt: timestamp('imported_at', { mode: 'date' })
});
