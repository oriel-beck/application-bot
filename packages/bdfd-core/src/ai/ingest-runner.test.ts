import { describe, expect, it } from 'vitest';
import {
  deleteStaleStagingCollections,
  isStagingCollectionName,
  promoteStagingCollection,
  resolveIngestChannelIds,
  stagingCollectionName,
  WIKI_COLLECTION,
  type CollectionAdmin
} from './ingest-runner.js';

/** In-memory stand-in for the Chroma collection admin calls, recording every call. */
function fakeChroma(names: string[]) {
  const collections = new Set(names);
  const calls: string[] = [];
  const admin: CollectionAdmin = {
    listCollections: async () => [...collections].map((name) => ({ name })),
    deleteCollection: async ({ name }) => {
      calls.push(`delete ${name}`);
      if (!collections.delete(name)) throw new Error(`no collection ${name}`);
    }
  };
  const handle = (current: string) => ({
    modify: async ({ name }: { name: string }) => {
      calls.push(`rename ${current} -> ${name}`);
      if (collections.has(name)) throw new Error(`${name} already exists`);
      collections.delete(current);
      collections.add(name);
    }
  });
  return { admin, handle, collections, calls };
}

describe('staging collection names', () => {
  it('builds a timestamped name Chroma accepts', () => {
    const name = stagingCollectionName(new Date('2026-12-03T19:18:36.123Z'));
    expect(name).toBe('bdfd-wiki-staging-20261203T191836Z');
    expect(name).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,61}[a-zA-Z0-9]$/);
  });

  it('recognises staging names only', () => {
    expect(isStagingCollectionName('bdfd-wiki-staging-20261203T191836Z')).toBe(true);
    expect(isStagingCollectionName(WIKI_COLLECTION)).toBe(false);
    expect(isStagingCollectionName('other')).toBe(false);
  });
});

describe('deleteStaleStagingCollections', () => {
  it('removes leftover staging collections and nothing else', async () => {
    const chroma = fakeChroma([WIKI_COLLECTION, 'bdfd-wiki-staging-a', 'bdfd-wiki-staging-b', 'unrelated']);
    expect(await deleteStaleStagingCollections(chroma.admin, 'bdfd-wiki-staging-b')).toBe(1);
    expect([...chroma.collections].sort()).toEqual([WIKI_COLLECTION, 'bdfd-wiki-staging-b', 'unrelated']);
  });
});

describe('promoteStagingCollection', () => {
  it('deletes the live collection, then renames staging over it', async () => {
    const chroma = fakeChroma([WIKI_COLLECTION, 'bdfd-wiki-staging-x']);
    await promoteStagingCollection(chroma.admin, chroma.handle('bdfd-wiki-staging-x'));
    expect(chroma.calls).toEqual([`delete ${WIKI_COLLECTION}`, `rename bdfd-wiki-staging-x -> ${WIKI_COLLECTION}`]);
    expect([...chroma.collections]).toEqual([WIKI_COLLECTION]);
  });

  it('works on a first run with no live collection', async () => {
    const chroma = fakeChroma(['bdfd-wiki-staging-x']);
    await promoteStagingCollection(chroma.admin, chroma.handle('bdfd-wiki-staging-x'));
    expect(chroma.calls).toEqual([`rename bdfd-wiki-staging-x -> ${WIKI_COLLECTION}`]);
    expect([...chroma.collections]).toEqual([WIKI_COLLECTION]);
  });
});

describe('resolveIngestChannelIds', () => {
  const config = { channels: { tips: '1', faq: '2', other: '9' } };

  it('uses the default config channel keys', () => {
    expect(resolveIngestChannelIds({}, config)).toEqual(['1', '2']);
  });

  it('merges env channel ids first and drops duplicates', () => {
    expect(resolveIngestChannelIds({ BDFD_INGEST_CHANNEL_IDS: ' 5, 1 ,' }, config)).toEqual(['5', '1', '2']);
  });

  it('honours BDFD_INGEST_CHANNEL_KEYS and a missing config', () => {
    expect(resolveIngestChannelIds({ BDFD_INGEST_CHANNEL_KEYS: 'other' }, config)).toEqual(['9']);
    expect(resolveIngestChannelIds({}, null)).toEqual([]);
  });
});
