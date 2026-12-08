import { describe, expect, it, vi } from 'vitest';
import {
  buildCatalog,
  ModelCatalog,
  recommendedModels,
  searchModels,
  toWebModel,
  type ModelPolicy,
  type OpenRouterModel
} from './models.js';

const policy: ModelPolicy = {
  minContext: 32_000,
  maxPromptPerM: 1.5,
  maxCompletionPerM: 6,
  premiumBlocklist: ['*fable*', '~*'],
  recommended: ['google/flash', 'big/premium', 'gone/model'],
  defaultModel: 'google/flash'
};

const model = (
  id: string,
  prompt: number,
  completion: number,
  extra: Partial<OpenRouterModel> = {}
): OpenRouterModel => ({
  id,
  name: id.split('/')[1]!,
  context_length: 128_000,
  pricing: { prompt: String(prompt / 1e6), completion: String(completion / 1e6) },
  supported_parameters: ['tools', 'tool_choice'],
  architecture: { output_modalities: ['text'] },
  ...extra
});

describe('toWebModel', () => {
  it('keeps tool-capable text models with enough context', () => {
    expect(toWebModel(model('google/flash', 0.25, 1.5), policy)).toEqual({
      id: 'google/flash',
      name: 'flash',
      contextLength: 128_000,
      promptPerM: 0.25,
      completionPerM: 1.5,
      premium: false,
      recommended: true
    });
  });

  it('drops models the answer loop cannot use', () => {
    expect(toWebModel(model('a/no-tools', 1, 1, { supported_parameters: ['temperature'] }), policy)).toBeNull();
    expect(toWebModel(model('a/small', 1, 1, { context_length: 8000 }), policy)).toBeNull();
    expect(toWebModel(model('a/image', 1, 1, { architecture: { output_modalities: ['image'] } }), policy)).toBeNull();
    expect(toWebModel(model('a/m:free', 0, 0), policy)).toBeNull();
    expect(toWebModel(model('a/m:batch', 1, 1), policy)).toBeNull();
    expect(toWebModel(model('openrouter/auto', -1, -1), policy)).toBeNull();
  });

  it('marks expensive and blocklisted models premium', () => {
    expect(toWebModel(model('big/premium', 4, 20), policy)?.premium).toBe(true);
    expect(toWebModel(model('a/claude-fable-5', 0.1, 0.1), policy)?.premium).toBe(true);
    expect(toWebModel(model('~a/latest', 0.1, 0.1), policy)?.premium).toBe(true);
    expect(toWebModel(model('a/mid', 1.5, 6), policy)?.premium).toBe(false);
  });
});

describe('catalog helpers', () => {
  const catalog = buildCatalog(
    [model('google/flash', 0.25, 1.5), model('big/premium', 4, 20), model('openai/luna', 0.1, 0.5)],
    policy
  );

  it('lists recommended models in order, premium ones only for premium users', () => {
    expect(recommendedModels(catalog, policy).map((m) => m.id)).toEqual(['google/flash']);
    expect(recommendedModels(catalog, policy, true).map((m) => m.id)).toEqual(['google/flash', 'big/premium']);
  });

  it('searches every word in the id and name', () => {
    expect(searchModels(catalog, 'OPENAI lu').map((m) => m.id)).toEqual(['openai/luna']);
    expect(searchModels(catalog, '', 2)).toHaveLength(2);
  });

  it('caches the catalog; premium models only for premium users', async () => {
    const fetchModels = vi.fn(async () => [model('google/flash', 0.25, 1.5), model('big/premium', 4, 20)]);
    const cat = new ModelCatalog(async () => policy, fetchModels);
    expect(await cat.usable('google/flash')).toMatchObject({ id: 'google/flash' });
    expect(await cat.usable('big/premium')).toBeNull();
    expect(await cat.usable('big/premium', true)).toMatchObject({ id: 'big/premium' });
    expect(await cat.usable('nope/x')).toBeNull();
    expect(fetchModels).toHaveBeenCalledTimes(1);
  });

  it('applies a changed policy without refetching', async () => {
    let current = policy;
    const fetchModels = vi.fn(async () => [model('google/flash', 0.25, 1.5)]);
    const cat = new ModelCatalog(async () => current, fetchModels);
    expect((await cat.usable('google/flash'))?.premium).toBe(false);
    current = { ...policy, maxPromptPerM: 0.1 };
    expect(await cat.usable('google/flash')).toBeNull();
    expect(fetchModels).toHaveBeenCalledTimes(1);
  });
});
