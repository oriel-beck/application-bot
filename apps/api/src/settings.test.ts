import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { defaultSettings, mergeSettings } from './settings.js';

const config = loadConfig({
  PUBLIC_URL: 'https://site.example',
  DATABASE_URL: 'postgres://x',
  DISCORD_CLIENT_ID: 'c',
  DISCORD_CLIENT_SECRET: 's',
  BOT_TOKEN: 't',
  OPENROUTER_API_KEY: 'k'
});

describe('settings', () => {
  const defaults = defaultSettings(config);

  it('defaults come from the environment', () => {
    expect(defaults.maintenance.enabled).toBe(false);
    expect(defaults.models.defaultModel).toBe(config.DEFAULT_MODEL);
    expect(defaults.limits.dailyCapUsd).toBe(config.DAILY_CAP_USD);
  });

  it('stored values win; invalid or unknown ones are ignored', () => {
    const merged = mergeSettings(defaults, [
      { key: 'maintenance', value: { enabled: true, message: 'Upgrading' } },
      { key: 'limits', value: { dailyCapUsd: 'lots' } },
      { key: 'nope', value: 1 }
    ]);
    expect(merged.maintenance).toEqual({ enabled: true, message: 'Upgrading' });
    expect(merged.limits).toEqual(defaults.limits);
    expect('nope' in merged).toBe(false);
  });
});
