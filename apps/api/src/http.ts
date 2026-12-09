import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { AccessDecision } from './access.js';
import type { users } from '@application-bot/db/web-schema.js';
import type { Scope } from './scopes.js';

export type UserRow = typeof users.$inferSelect;

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
    access: Extract<AccessDecision, { allowed: true }> | null;
  }
}

/** JSON with Discord IDs and other bigints as strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(
      400,
      'invalid_request',
      result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    );
  }
  return result.data;
}

/** The signed-in user who passed the access check (set by the `requireAccess` hook). */
export function currentUser(request: FastifyRequest): UserRow {
  if (!request.user) throw new HttpError(401, 'unauthenticated', 'Sign in first.');
  return request.user;
}

/** The request's user holds at least one of `anyOf` (403 `missing_scope` otherwise). */
export function requireScope(request: FastifyRequest, ...anyOf: Scope[]): Scope[] {
  const scopes = request.access?.scopes ?? [];
  if (!anyOf.some((scope) => scopes.includes(scope))) {
    throw new HttpError(403, 'missing_scope', 'You do not have permission to do this.', { required: anyOf });
  }
  return scopes;
}

/** Server-sent events on a hijacked reply. */
export function openEventStream(reply: FastifyReply) {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  const keepAlive = setInterval(() => !raw.writableEnded && raw.write(': keep-alive\n\n'), 15_000);
  return {
    send(event: string, data: unknown) {
      if (raw.writableEnded || raw.destroyed) return;
      raw.write(`event: ${event}\ndata: ${toJson(data)}\n\n`);
    },
    end() {
      clearInterval(keepAlive);
      if (!raw.writableEnded) raw.end();
    }
  };
}
