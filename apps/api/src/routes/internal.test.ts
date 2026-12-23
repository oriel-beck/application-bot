import { describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { checkInternalRequest } from './internal.js';

const TOKEN = 'x'.repeat(40);
const request = (headers: Record<string, string>) => ({ headers }) as unknown as FastifyRequest;

describe('checkInternalRequest', () => {
  it('accepts the bot with the token', () => {
    expect(() => checkInternalRequest(request({ authorization: `Bearer ${TOKEN}` }), TOKEN)).not.toThrow();
  });

  it('refuses a wrong or missing token', () => {
    expect(() => checkInternalRequest(request({ authorization: 'Bearer nope' }), TOKEN)).toThrow('Bad internal token');
    expect(() => checkInternalRequest(request({}), TOKEN)).toThrow('Bad internal token');
  });

  it('hides the routes from requests through a reverse proxy, and when no token is configured', () => {
    const viaProxy = request({ authorization: `Bearer ${TOKEN}`, 'x-forwarded-for': '1.2.3.4' });
    expect(() => checkInternalRequest(viaProxy, TOKEN)).toThrow('Not found');
    expect(() => checkInternalRequest(request({ authorization: `Bearer ${TOKEN}` }), undefined)).toThrow('Not found');
  });
});
