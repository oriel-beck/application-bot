import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BDFD_PATTERNS } from './bdfd-patterns.js';
import { loadBdscriptFunctionIndex } from './bdscript-function-index.js';
import { extractCodeBlocks, findAnswerProblems } from './code-check.js';

/** The real index entries (from the BDFD API) of every name the recipes mention. */
async function fixtureIndex() {
  const dir = await mkdtemp(join(tmpdir(), 'bdfd-patterns-'));
  await mkdir(join(dir, 'json'));
  await copyFile(
    join(import.meta.dirname, 'fixtures', 'pattern-functions.json'),
    join(dir, 'json', 'bdscript-functions.json')
  );
  return loadBdscriptFunctionIndex(dir);
}

describe('BDFD_PATTERNS', () => {
  it('only uses real functions, with valid code', async () => {
    const index = await fixtureIndex();
    expect(extractCodeBlocks(BDFD_PATTERNS).length).toBeGreaterThan(0);
    expect(findAnswerProblems(BDFD_PATTERNS, index)).toEqual({
      invalidNames: [],
      misusedCallbacks: [],
      arityIssues: [],
      earlyClosed: []
    });
  });

  it('keeps callbacks out of the code blocks', async () => {
    const index = await fixtureIndex();
    for (const block of extractCodeBlocks(BDFD_PATTERNS)) {
      for (const [, name] of block.matchAll(/\$([A-Za-z]+)/g)) {
        expect(index.get(name!)?.kind, `$${name}`).toBe('function');
      }
    }
  });
});
