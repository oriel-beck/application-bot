import {
  bigint,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';

/** The API's own tables. Migrations: apps/api/drizzle. */
export const web = pgSchema('web');

export const users = web.table('users', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  username: text('username').notNull(),
  displayName: text('display_name'),
  avatar: text('avatar'),
  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { mode: 'date' }).notNull().defaultNow()
});

/** Login sessions; only a SHA-256 of the cookie token is stored. */
export const sessions = web.table(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { mode: 'date' }).notNull()
  },
  (t) => [index('sessions_user_idx').on(t.user)]
);

export const chatSource = web.enum('chat_source', ['web', 'discord']);
export const discordKind = web.enum('discord_kind', ['support_thread', 'intl_thread', 'ticket']);

export const chats = web.table(
  'chats',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    model: text('model'),
    source: chatSource('source').notNull().default('web'),
    /** For chats imported from a support post or ticket. */
    discordChannel: bigint('discord_channel', { mode: 'bigint' }),
    discordKind: discordKind('discord_kind'),
    /** Pinned to the top of the chat list since then. */
    pinnedAt: timestamp('pinned_at', { mode: 'date' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [
    index('chats_user_updated_idx').on(t.user, t.updatedAt),
    uniqueIndex('chats_user_discord_channel_idx').on(t.user, t.discordChannel)
  ]
);

export const messageRole = web.enum('message_role', ['user', 'assistant']);
export const messageStatus = web.enum('message_status', ['complete', 'error', 'stopped']);

export const messages = web.table(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    chat: uuid('chat')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    role: messageRole('role').notNull(),
    content: text('content').notNull(),
    status: messageStatus('status').notNull().default('complete'),
    /** Assistant messages: the model that wrote it. */
    model: text('model'),
    /** Assistant messages: `{ title, url }[]` wiki pages. */
    sources: jsonb('sources'),
    /** Assistant messages: what the user was charged (USD). */
    cost: doublePrecision('cost'),
    /** Imported Discord questions asked by someone other than the chat's owner. */
    askedById: bigint('asked_by_id', { mode: 'bigint' }),
    askedByName: text('asked_by_name'),
    /** Imported from `ai_exchange_log`. */
    exchangeId: uuid('exchange_id'),
    /** User messages: saved code attached with @ (a snapshot, so the chat history stays the same). */
    refs: jsonb('refs').$type<CodeRef[]>(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [index('messages_chat_created_idx').on(t.chat, t.createdAt)]
);

/** Saved code attached to a question with @. */
export interface CodeRef {
  id: string;
  title: string;
  trigger?: string | null;
  version: number;
  language: string;
  code: string;
}

/** Saved code. Saved only when the user asks; each save of new code is a version. */
export const artifacts = web.table(
  'artifacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    language: text('language').notNull().default('bdscript'),
    /** The BDFD command trigger (\`!warn\`, \`$onJoined[...]\`), when the user gave one (imports). */
    trigger: text('trigger'),
    /** The chat message the code was first saved from, if any. */
    sourceMessage: uuid('source_message').references(() => messages.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    /** In the trash since then; deleted for good after `TRASH_DAYS`. */
    deletedAt: timestamp('deleted_at', { mode: 'date' })
  },
  (t) => [index('artifacts_user_updated_idx').on(t.user, t.updatedAt)]
);

export const artifactVersions = web.table(
  'artifact_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    artifact: uuid('artifact')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    code: text('code').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    /** When a newer version replaced it; deleted `TRASH_DAYS` later. Null for the latest version. */
    supersededAt: timestamp('superseded_at', { mode: 'date' })
  },
  (t) => [uniqueIndex('artifact_versions_artifact_version_idx').on(t.artifact, t.version)]
);

export const feedbackRating = web.enum('feedback_rating', ['up', 'down']);

/** Why an answer was rated down (picked by the user). */
export const FEEDBACK_REASONS = ['wrong_code', 'made_up', 'not_answered', 'unclear', 'other'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/**
 * A rating of an answer. Holds a copy of the question and answer, so it can be reviewed after the
 * chat is deleted; deleted for good after `FEEDBACK_DAYS`.
 */
export const feedback = web.table(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** The rated answer, while its chat exists. */
    message: uuid('message').references(() => messages.id, { onDelete: 'set null' }),
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rating: feedbackRating('rating').notNull(),
    reasons: text('reasons').array().notNull().default([]),
    comment: text('comment'),
    question: text('question').notNull(),
    /** Saved code attached to the question. */
    refs: jsonb('refs').$type<CodeRef[]>(),
    answer: text('answer').notNull(),
    model: text('model'),
    sources: jsonb('sources'),
    /** When the answer was written. */
    answeredAt: timestamp('answered_at', { mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    /** Admin review. */
    reviewedAt: timestamp('reviewed_at', { mode: 'date' }),
    reviewedBy: bigint('reviewed_by', { mode: 'bigint' }),
    note: text('note')
  },
  (t) => [uniqueIndex('feedback_message_idx').on(t.message), index('feedback_updated_idx').on(t.updatedAt)]
);

/** One row per answer (or failed attempt that cost money). */
export const usageEvents = web.table(
  'usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chat: uuid('chat').references(() => chats.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    /** Everything OpenRouter charged, repairs included (USD). */
    cost: doublePrecision('cost').notNull(),
    /** Part of `cost` spent on repair retries; not billed to the user. */
    repairCost: doublePrecision('repair_cost').notNull().default(0),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [
    index('usage_events_user_created_idx').on(t.user, t.createdAt),
    index('usage_events_created_idx').on(t.createdAt)
  ]
);

export const windowKind = web.enum('window_kind', ['session', 'week']);

/** When each user's current 5-hour and weekly windows started. */
export const usageWindows = web.table(
  'usage_windows',
  {
    user: bigint('user', { mode: 'bigint' })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: windowKind('kind').notNull(),
    startedAt: timestamp('started_at', { mode: 'date' }).notNull()
  },
  (t) => [primaryKey({ columns: [t.user, t.kind] })]
);

/** Which `ai_exchange_log` rows each user already has in their chats. */
export const importedExchanges = web.table(
  'imported_exchanges',
  {
    user: bigint('user', { mode: 'bigint' }).notNull(),
    exchange: uuid('exchange').notNull(),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.user, t.exchange] })]
);

/** Site settings (maintenance, models, limits): JSON per key, validated by `src/settings.ts`. */
export const settings = web.table('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: bigint('updated_by', { mode: 'bigint' }),
  updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow()
});

export const grantSubject = web.enum('grant_subject', ['user', 'role']);

/** Admin scopes (`src/scopes.ts`) granted to a Discord user or a role of the BDFD server. */
export const adminGrants = web.table(
  'admin_grants',
  {
    subjectType: grantSubject('subject_type').notNull(),
    subjectId: bigint('subject_id', { mode: 'bigint' }).notNull(),
    scopes: text('scopes').array().notNull(),
    grantedBy: bigint('granted_by', { mode: 'bigint' }).notNull(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [primaryKey({ columns: [t.subjectType, t.subjectId] })]
);

/** Every change made on the admin pages. */
export const auditLog = web.table(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actor: bigint('actor', { mode: 'bigint' }).notNull(),
    action: text('action').notNull(),
    /** What was changed: a user/role ID, a setting key, ... */
    target: text('target'),
    details: jsonb('details'),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow()
  },
  (t) => [index('audit_log_created_idx').on(t.createdAt)]
);
