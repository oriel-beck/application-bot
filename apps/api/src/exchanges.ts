import { and, asc, eq, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import type { Db } from './db/index.js';
import { aiExchangeLogTable as aiExchangeLog } from '@application-bot/db/bot-schema.js';
import { chats, importedExchanges, messages } from '@application-bot/db/web-schema.js';

export interface LoggedExchange {
  id: string;
  channel: string;
  kind: 'support_thread' | 'intl_thread' | 'ticket';
  title: string;
  owner: string;
  asker: string;
  askerName: string;
  question: string;
  answer: string;
  sources: unknown;
  createdAt: Date;
}

export interface ImportedChat {
  channel: string;
  kind: LoggedExchange['kind'];
  /** The newest title the post or ticket had. */
  title: string;
  exchanges: (LoggedExchange & { askedByOther: boolean })[];
}

/**
 * One chat per post or ticket. The post's owner sees every exchange in it; others see the ones
 * they asked. Questions asked by someone else are marked.
 */
export function groupExchangesForUser(exchanges: LoggedExchange[], userId: string): ImportedChat[] {
  const byChannel = new Map<string, ImportedChat>();
  const sorted = [...exchanges].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const exchange of sorted) {
    if (exchange.owner !== userId && exchange.asker !== userId) continue;
    let chat = byChannel.get(exchange.channel);
    if (!chat) {
      chat = { channel: exchange.channel, kind: exchange.kind, title: exchange.title, exchanges: [] };
      byChannel.set(exchange.channel, chat);
    }
    chat.title = exchange.title;
    chat.exchanges.push({ ...exchange, askedByOther: exchange.asker !== userId });
  }
  return [...byChannel.values()];
}

/** Copy the user's not-yet-imported Discord exchanges into their chats. Returns how many. */
export async function importExchanges(db: Db, userId: string): Promise<number> {
  const user = BigInt(userId);
  const rows = await db
    .select()
    .from(aiExchangeLog)
    .where(
      and(
        or(eq(aiExchangeLog.owner, user), eq(aiExchangeLog.asker, user)),
        notExists(
          db
            .select({ one: sql`1` })
            .from(importedExchanges)
            .where(and(eq(importedExchanges.user, user), eq(importedExchanges.exchange, aiExchangeLog.id)))
        )
      )
    )
    .orderBy(asc(aiExchangeLog.createdAt))
    .limit(500);
  if (!rows.length) return 0;

  const groups = groupExchangesForUser(
    rows.map((row) => ({
      ...row,
      channel: row.channel.toString(),
      owner: row.owner.toString(),
      asker: row.asker.toString()
    })),
    userId
  );

  await db.transaction(async (tx) => {
    for (const group of groups) {
      const channel = BigInt(group.channel);
      const last = group.exchanges.at(-1)!.createdAt;
      const [chat] = await tx
        .insert(chats)
        .values({
          user,
          title: group.title,
          source: 'discord',
          discordChannel: channel,
          discordKind: group.kind,
          createdAt: group.exchanges[0]!.createdAt,
          updatedAt: last
        })
        .onConflictDoUpdate({
          target: [chats.user, chats.discordChannel],
          set: { title: group.title, updatedAt: sql`greatest(${chats.updatedAt}, ${last})` }
        })
        .returning({ id: chats.id });
      await tx.insert(messages).values(
        group.exchanges.flatMap((exchange) => [
          {
            chat: chat!.id,
            role: 'user' as const,
            content: exchange.question,
            askedById: exchange.askedByOther ? BigInt(exchange.asker) : null,
            askedByName: exchange.askedByOther ? exchange.askerName : null,
            exchangeId: exchange.id,
            createdAt: exchange.createdAt
          },
          {
            chat: chat!.id,
            role: 'assistant' as const,
            content: exchange.answer,
            sources: exchange.sources,
            exchangeId: exchange.id,
            // Keep the answer after its question when both share a timestamp.
            createdAt: new Date(exchange.createdAt.getTime() + 1)
          }
        ])
      );
    }
    const ids = rows.map((row) => row.id);
    await tx
      .insert(importedExchanges)
      .values(ids.map((exchange) => ({ user, exchange })))
      .onConflictDoNothing();
    await tx
      .update(aiExchangeLog)
      .set({ importedAt: new Date() })
      .where(and(inArray(aiExchangeLog.id, ids), isNull(aiExchangeLog.importedAt)));
  });
  return rows.length;
}
