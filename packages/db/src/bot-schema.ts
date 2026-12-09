import { relations } from 'drizzle-orm';
import {
  bigint,
  pgEnum,
  varchar,
  boolean,
  pgTable,
  timestamp,
  uuid,
  text,
  jsonb,
  doublePrecision,
  index
} from 'drizzle-orm/pg-core';

export const stateEnum = pgEnum('state', ['pending', 'denied', 'accepted', 'deleted', 'active']);

export const applicationsTable = pgTable('applications', {
  user: bigint('user', { mode: 'bigint' }).primaryKey(),
  questions: text('questions').array().notNull().default([]),
  answers: text('answers').array().notNull().default([]),
  message: bigint('message', { mode: 'bigint' }),
  state: stateEnum('state').notNull(),
  expiry: timestamp('expiry')
});

export const blacklistTable = pgTable('blacklist', {
  user: bigint('user', { mode: 'bigint' }).primaryKey(),
  reason: varchar('reason', { length: 500 }),
  mod: bigint('mod', { mode: 'bigint' })
});

export const settingsTable = pgTable('settings', {
  guild: bigint('guild', { mode: 'bigint' }).primaryKey(),
  enabled: boolean('enabled'),
  aiEnabled: boolean('ai_enabled').notNull().default(false),
  transcriptsEnabled: boolean('transcripts_enabled').notNull().default(true)
});

export const aiTurnRoleEnum = pgEnum('ai_turn_role', ['user', 'assistant']);

export const aiConversationTurnsTable = pgTable('ai_conversation_turns', {
  id: uuid('id').primaryKey().defaultRandom(),
  channel: bigint('channel', { mode: 'bigint' }).notNull(),
  role: aiTurnRoleEnum('role').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

export const aiFailureReasonEnum = pgEnum('ai_failure_reason', ['validation', 'error']);

/** AI requests that got no answer — kept so they can be diagnosed after container logs are gone. */
export const aiFailedRequestsTable = pgTable('ai_failed_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  channel: bigint('channel', { mode: 'bigint' }).notNull(),
  user: bigint('user', { mode: 'bigint' }).notNull(),
  question: text('question').notNull(),
  reason: aiFailureReasonEnum('reason').notNull(),
  error: text('error').notNull(),
  /** Rejected answers and what the backstop found in each (`validation` only). */
  attempts: jsonb('attempts'),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

/**
 * Web chat (apps/api) access rules, managed with the owner-only `/ai-access` command. They apply
 * to the website only, never to the bot's own AI. The API reads these tables.
 */
export const aiAccessRoleModeEnum = pgEnum('ai_access_role_mode', ['allow', 'block']);

/** Roles of the main guild: `allow` (if any exist, only members with one may use the site) or `block`. */
export const aiAccessRolesTable = pgTable('ai_access_roles', {
  role: bigint('role', { mode: 'bigint' }).primaryKey(),
  mode: aiAccessRoleModeEnum('mode').notNull(),
  addedBy: bigint('added_by', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

/**
 * `allowed`: whitelisted, role rules don't apply. `blocked`: no access. `restricted`: can sign in
 * and read their chats and saved code, but can't ask questions.
 */
export const aiAccessUserStatusEnum = pgEnum('ai_access_user_status', ['allowed', 'blocked', 'restricted']);

/** Per-account website rules, edited with `/ai-access user` and the site's admin pages. */
export const aiAccessUsersTable = pgTable('ai_access_users', {
  user: bigint('user', { mode: 'bigint' }).primaryKey(),
  /** Null = the role rules decide. */
  status: aiAccessUserStatusEnum('status'),
  reason: varchar('reason', { length: 500 }),
  /** Limit override (USD); replaces the role/default limits, even when lower. */
  sessionUsd: doublePrecision('session_usd'),
  weeklyUsd: doublePrecision('weekly_usd'),
  /** Premium models and premium limits; until `premium_until` if set. */
  premium: boolean('premium').notNull().default(false),
  premiumUntil: timestamp('premium_until', { mode: 'date' }),
  updatedBy: bigint('updated_by', { mode: 'bigint' }).notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow()
});

/**
 * Usage limits in USD. `role` 0 is the default for everyone; otherwise a role of the main guild
 * (a member gets the most generous limit among their roles and the default).
 */
export const aiAccessLimitsTable = pgTable('ai_access_limits', {
  role: bigint('role', { mode: 'bigint' }).primaryKey(),
  sessionUsd: doublePrecision('session_usd').notNull(),
  weeklyUsd: doublePrecision('weekly_usd').notNull(),
  addedBy: bigint('added_by', { mode: 'bigint' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
});

export const aiExchangeKindEnum = pgEnum('ai_exchange_kind', ['support_thread', 'intl_thread', 'ticket']);

/**
 * Answered mention/reply questions in support posts and tickets (not `/ai`), so the web chat can
 * import them for the post's owner and the asker. Unlike `ai_conversation_turns`, the channel
 * sweep doesn't touch it; rows never imported are deleted after 30 days.
 */
export const aiExchangeLogTable = pgTable(
  'ai_exchange_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    guild: bigint('guild', { mode: 'bigint' }).notNull(),
    channel: bigint('channel', { mode: 'bigint' }).notNull(),
    kind: aiExchangeKindEnum('kind').notNull(),
    /** Thread or channel name when the question was asked. */
    title: text('title').notNull(),
    owner: bigint('owner', { mode: 'bigint' }).notNull(),
    asker: bigint('asker', { mode: 'bigint' }).notNull(),
    /** The asker's display name, for "asked by" in the owner's copy. */
    askerName: text('asker_name').notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    /** `{ title, url }[]` wiki pages shown under the answer. */
    sources: jsonb('sources').notNull().default([]),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    /** Set by the web API once it has copied the exchange into a user's chats. */
    importedAt: timestamp('imported_at', { mode: 'date' })
  },
  (t) => [index('ai_exchange_log_owner_idx').on(t.owner), index('ai_exchange_log_asker_idx').on(t.asker)]
);

export const questionsTable = pgTable('questions', {
  id: uuid('id').primaryKey().notNull(),
  question: varchar('question', { length: 500 }).notNull().unique()
});

export const transcriptTable = pgTable('transcript', {
  author: bigint('author', { mode: 'bigint' }).notNull(),
  channel: bigint('channel', { mode: 'bigint' }).notNull().primaryKey()
});

export const messagesTable = pgTable('messages', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  user: bigint('user', { mode: 'bigint' }).notNull(),
  message: text('message').notNull(),
  createdAt: timestamp({ mode: 'date' }),
  channel: bigint('channel', { mode: 'bigint' })
    .notNull()
    .references(() => transcriptTable.channel, { onDelete: 'cascade' })
});

// Define relationships
export const transcriptRelations = relations(transcriptTable, ({ many }) => ({
  messages: many(messagesTable) // A transcript has many messages
}));

export const messagesRelations = relations(messagesTable, ({ one }) => ({
  transcript: one(transcriptTable, {
    fields: [messagesTable.channel], // foreign key in messages
    references: [transcriptTable.channel] // primary key in transcript
  })
}));
