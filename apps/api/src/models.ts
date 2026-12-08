/** OpenRouter's model list, reduced to the models the site offers. */
export interface OpenRouterModel {
  id: string;
  name: string;
  context_length: number | null;
  pricing: { prompt: string; completion: string };
  supported_parameters?: string[];
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  description?: string;
}

export interface ModelPolicy {
  minContext: number;
  maxPromptPerM: number;
  maxCompletionPerM: number;
  /** Globs (`*` = anything) for premium models, matched against the ID. */
  premiumBlocklist: string[];
  recommended: string[];
  defaultModel: string;
}

export interface WebModel {
  id: string;
  name: string;
  contextLength: number;
  /** USD per million tokens. */
  promptPerM: number;
  completionPerM: number;
  /** Reserved for a future premium plan: listed, not usable. */
  premium: boolean;
  recommended: boolean;
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

/**
 * The site's view of a model, or null if it can't run the answer loop here: it needs tool calls,
 * text output, enough context and a fixed price. Free (`:free`) variants are left out (their
 * providers may train on prompts) and so are `:batch` ones (no live answers).
 */
export function toWebModel(model: OpenRouterModel, policy: ModelPolicy): WebModel | null {
  if (/:(free|batch)$/.test(model.id)) return null;
  if (!model.supported_parameters?.includes('tools')) return null;
  if ((model.context_length ?? 0) < policy.minContext) return null;
  const output = model.architecture?.output_modalities;
  if (output && !output.includes('text')) return null;
  const promptPerM = Number(model.pricing.prompt) * 1e6;
  const completionPerM = Number(model.pricing.completion) * 1e6;
  if (!Number.isFinite(promptPerM) || !Number.isFinite(completionPerM) || promptPerM < 0 || completionPerM < 0) {
    return null;
  }
  const premium =
    promptPerM > policy.maxPromptPerM ||
    completionPerM > policy.maxCompletionPerM ||
    policy.premiumBlocklist.some((glob) => globToRegExp(glob).test(model.id));
  return {
    id: model.id,
    name: model.name,
    contextLength: model.context_length ?? 0,
    promptPerM: Math.round(promptPerM * 10_000) / 10_000,
    completionPerM: Math.round(completionPerM * 10_000) / 10_000,
    premium,
    recommended: policy.recommended.includes(model.id)
  };
}

export function buildCatalog(models: OpenRouterModel[], policy: ModelPolicy): WebModel[] {
  return models
    .map((model) => toWebModel(model, policy))
    .filter((model): model is WebModel => model !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Recommended models in the configured order (missing ones skipped). */
export function recommendedModels(catalog: WebModel[], policy: ModelPolicy): WebModel[] {
  const byId = new Map(catalog.map((model) => [model.id, model]));
  return policy.recommended.map((id) => byId.get(id)).filter((model): model is WebModel => !!model && !model.premium);
}

/** Every word of `query` must appear in the ID or the name. */
export function searchModels(catalog: WebModel[], query: string, limit = 50): WebModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return catalog
    .filter((model) => {
      const haystack = `${model.id} ${model.name}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .slice(0, limit);
}

const CATALOG_TTL_MS = 60 * 60 * 1000;

/** The OpenRouter catalog, fetched at most once an hour (the old copy is kept if a refresh fails). */
export class ModelCatalog {
  private models: WebModel[] = [];
  private fetchedAt = 0;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly policy: ModelPolicy,
    private readonly fetchModels: () => Promise<OpenRouterModel[]> = fetchOpenRouterModels
  ) {}

  async all(): Promise<WebModel[]> {
    if (Date.now() - this.fetchedAt > CATALOG_TTL_MS) {
      this.pending ??= this.refresh().finally(() => (this.pending = null));
      if (!this.models.length) await this.pending;
    }
    return this.models;
  }

  /** A model users may pick now (known, not premium). */
  async usable(id: string): Promise<WebModel | null> {
    const model = (await this.all()).find((m) => m.id === id);
    return model && !model.premium ? model : null;
  }

  async recommended(): Promise<WebModel[]> {
    return recommendedModels(await this.all(), this.policy);
  }

  private async refresh() {
    try {
      this.models = buildCatalog(await this.fetchModels(), this.policy);
      this.fetchedAt = Date.now();
    } catch (err) {
      console.error('[models] could not fetch the OpenRouter catalog:', err);
      if (!this.models.length) throw err;
    }
  }
}

async function fetchOpenRouterModels(): Promise<OpenRouterModel[]> {
  const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`OpenRouter models: HTTP ${res.status}`);
  return ((await res.json()) as { data: OpenRouterModel[] }).data;
}
