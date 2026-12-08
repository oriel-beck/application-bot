import { describe, expect, it } from 'vitest';
import { groupExchangesForUser, type LoggedExchange } from './exchanges.js';

const exchange = (
  id: string,
  channel: string,
  owner: string,
  asker: string,
  minute: number,
  title = 'Help'
): LoggedExchange => ({
  id,
  channel,
  kind: 'support_thread',
  title,
  owner,
  asker,
  askerName: `name-${asker}`,
  question: `q${id}`,
  answer: `a${id}`,
  sources: [],
  createdAt: new Date(Date.UTC(2026, 11, 8, 12, minute))
});

describe('groupExchangesForUser', () => {
  const rows = [
    exchange('2', 'post', 'owner', 'helper', 2, 'Help (solved)'),
    exchange('1', 'post', 'owner', 'owner', 1),
    exchange('3', 'ticket', 'other', 'owner', 3),
    exchange('4', 'elsewhere', 'other', 'other', 4)
  ];

  it('gives the owner the whole post, marking questions from others', () => {
    const [post, ticket] = groupExchangesForUser(rows, 'owner');
    expect(post).toMatchObject({ channel: 'post', title: 'Help (solved)' });
    expect(post!.exchanges.map((e) => [e.id, e.askedByOther])).toEqual([
      ['1', false],
      ['2', true]
    ]);
    expect(ticket!.exchanges.map((e) => e.id)).toEqual(['3']);
  });

  it('gives an asker only their own exchanges', () => {
    const groups = groupExchangesForUser(rows, 'helper');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.exchanges.map((e) => [e.id, e.askedByOther])).toEqual([['2', false]]);
  });
});
