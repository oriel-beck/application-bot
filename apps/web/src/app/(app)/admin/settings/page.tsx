'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { toNumber, UsdInput } from '@/components/admin';
import { ChevronIcon, CloseIcon } from '@/components/icons';
import { useSession } from '@/components/session';
import { Badge, ErrorBox, Loading, useToast } from '@/components/ui';
import { del, get, put } from '@/lib/api';
import { perMillion } from '@/lib/format';
import { useApi, useDebounced } from '@/lib/hooks';
import type { Scope, Settings, WebModel } from '@/lib/types';

type SettingsResponse = { settings: Settings; scopes: Record<keyof Settings, Scope> };

/** Site settings: maintenance, models, premium limits and the daily cap. */
export default function SettingsPage() {
  const { data, error, reload, setData } = useApi<SettingsResponse>('/api/admin/settings');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const update = (settings: Settings) => setData({ ...data, settings });
  return (
    <div className="stack-lg">
      <MaintenanceCard value={data.settings.maintenance} onSaved={update} />
      <LimitsCard value={data.settings.limits} onSaved={update} />
      <ModelsCard value={data.settings.models} onSaved={update} />
    </div>
  );
}

function useSave(key: keyof Settings, onSaved: (s: Settings) => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<{ settings: Settings }>, done: string) => {
    setBusy(true);
    try {
      onSaved((await action()).settings);
      toast(done, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    save: (value: unknown) => run(() => put(`/api/admin/settings/${key}`, value), 'Saved.'),
    reset: () => run(() => del(`/api/admin/settings/${key}`), 'Back to the default.')
  };
}

function SettingCard({
  title,
  scope,
  description,
  children,
  onSave,
  onReset,
  busy,
  dirty
}: {
  title: string;
  scope: Scope;
  description: ReactNode;
  children: ReactNode;
  onSave: () => void;
  onReset: () => void;
  busy: boolean;
  dirty: boolean;
}) {
  const { has } = useSession();
  const canEdit = has(scope);
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {!canEdit && <Badge>Read-only</Badge>}
      </div>
      <p className="muted small">{description}</p>
      <fieldset disabled={!canEdit || busy} style={{ border: 'none', padding: 0, margin: 0 }} className="stack">
        {children}
        {canEdit && (
          <div className="row end">
            <button type="button" className="btn ghost" onClick={onReset}>
              Reset to default
            </button>
            <button type="button" className="btn primary" disabled={!dirty} onClick={onSave}>
              Save
            </button>
          </div>
        )}
      </fieldset>
    </div>
  );
}

function MaintenanceCard({ value, onSaved }: { value: Settings['maintenance']; onSaved: (s: Settings) => void }) {
  const [enabled, setEnabled] = useState(value.enabled);
  const [message, setMessage] = useState(value.message);
  useEffect(() => {
    setEnabled(value.enabled);
    setMessage(value.message);
  }, [value]);
  const { busy, save, reset } = useSave('maintenance', onSaved);
  return (
    <SettingCard
      title="Maintenance"
      scope="settings.maintenance"
      description="While on, only admins (anyone with a scope) can use the site; everyone else sees the message."
      busy={busy}
      dirty={enabled !== value.enabled || message !== value.message}
      onSave={() => save({ enabled, message })}
      onReset={reset}
    >
      <label className="row">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Maintenance mode {value.enabled && <Badge tone="warn">On now</Badge>}
      </label>
      <label className="field">
        <span>Message</span>
        <textarea rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />
      </label>
    </SettingCard>
  );
}

function LimitsCard({ value, onSaved }: { value: Settings['limits']; onSaved: (s: Settings) => void }) {
  const toText = (v: Settings['limits']) => ({
    premiumSessionUsd: String(v.premiumSessionUsd),
    premiumWeeklyUsd: String(v.premiumWeeklyUsd),
    dailyCapUsd: String(v.dailyCapUsd)
  });
  const [form, setForm] = useState(toText(value));
  useEffect(() => setForm(toText(value)), [value]);
  const { busy, save, reset } = useSave('limits', onSaved);
  const parsed = {
    premiumSessionUsd: toNumber(form.premiumSessionUsd),
    premiumWeeklyUsd: toNumber(form.premiumWeeklyUsd),
    dailyCapUsd: toNumber(form.dailyCapUsd)
  };
  const valid = Object.values(parsed).every((n) => Number.isFinite(n) && n >= 0);
  const dirty = valid && (Object.keys(parsed) as (keyof typeof parsed)[]).some((k) => parsed[k] !== value[k]);
  return (
    <SettingCard
      title="Premium limits & daily cap"
      scope="settings.limits"
      description="Premium accounts get at least these limits. The daily cap stops all questions for everyone once the site has spent it (per UTC day)."
      busy={busy}
      dirty={dirty}
      onSave={() => save(parsed)}
      onReset={reset}
    >
      <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        <label className="field">
          <span>Premium, per 5 hours</span>
          <UsdInput value={form.premiumSessionUsd} onChange={(v) => setForm({ ...form, premiumSessionUsd: v })} />
        </label>
        <label className="field">
          <span>Premium, per week</span>
          <UsdInput value={form.premiumWeeklyUsd} onChange={(v) => setForm({ ...form, premiumWeeklyUsd: v })} />
        </label>
        <label className="field">
          <span>Daily cap, whole site</span>
          <UsdInput value={form.dailyCapUsd} onChange={(v) => setForm({ ...form, dailyCapUsd: v })} />
        </label>
      </div>
    </SettingCard>
  );
}

function ModelsCard({ value, onSaved }: { value: Settings['models']; onSaved: (s: Settings) => void }) {
  const [form, setForm] = useState(value);
  const [maxPrompt, setMaxPrompt] = useState(String(value.maxPromptPerM));
  const [maxCompletion, setMaxCompletion] = useState(String(value.maxCompletionPerM));
  const [glob, setGlob] = useState('');
  useEffect(() => {
    setForm(value);
    setMaxPrompt(String(value.maxPromptPerM));
    setMaxCompletion(String(value.maxCompletionPerM));
  }, [value]);
  const { busy, save, reset } = useSave('models', onSaved);

  const next = { ...form, maxPromptPerM: toNumber(maxPrompt), maxCompletionPerM: toNumber(maxCompletion) };
  const valid = Number.isFinite(next.maxPromptPerM) && Number.isFinite(next.maxCompletionPerM) && !!next.defaultModel;
  const dirty = valid && JSON.stringify(next) !== JSON.stringify(value);

  const move = (index: number, by: number) => {
    const list = [...form.recommended];
    const [item] = list.splice(index, 1);
    list.splice(index + by, 0, item!);
    setForm({ ...form, recommended: list });
  };

  return (
    <SettingCard
      title="Models"
      scope="settings.models"
      description="The default model, the recommended list (in order) and which models are premium. Models above either price, or matching a blocklist pattern, are premium-only."
      busy={busy}
      dirty={dirty}
      onSave={() => save(next)}
      onReset={reset}
    >
      <label className="field">
        <span>Default model (used when a chat names none; can&apos;t be premium)</span>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <code className="mono grow">{form.defaultModel}</code>
          <ModelSearch placeholder="Change…" onPick={(m) => setForm({ ...form, defaultModel: m.id })} />
        </div>
      </label>

      <div className="field">
        <span>Recommended ({form.recommended.length}/20)</span>
        <div className="stack" style={{ gap: 4 }}>
          {form.recommended.map((id, i) => (
            <div key={id} className="row" style={{ flexWrap: 'nowrap' }}>
              <span className="muted small" style={{ width: 20 }}>
                {i + 1}.
              </span>
              <code className="mono grow">{id}</code>
              <button
                type="button"
                className="icon-btn tiny"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                aria-label="Move up"
              >
                <ChevronIcon size={14} style={{ transform: 'rotate(180deg)' }} />
              </button>
              <button
                type="button"
                className="icon-btn tiny"
                disabled={i === form.recommended.length - 1}
                onClick={() => move(i, 1)}
                aria-label="Move down"
              >
                <ChevronIcon size={14} />
              </button>
              <button
                type="button"
                className="icon-btn tiny"
                onClick={() => setForm({ ...form, recommended: form.recommended.filter((x) => x !== id) })}
                aria-label="Remove"
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ))}
        </div>
        {form.recommended.length < 20 && (
          <ModelSearch
            placeholder="Add a model…"
            onPick={(m) =>
              !form.recommended.includes(m.id) && setForm({ ...form, recommended: [...form.recommended, m.id] })
            }
          />
        )}
      </div>

      <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <label className="field">
          <span>Premium above, input (per M tokens)</span>
          <UsdInput value={maxPrompt} onChange={setMaxPrompt} />
        </label>
        <label className="field">
          <span>Premium above, output (per M tokens)</span>
          <UsdInput value={maxCompletion} onChange={setMaxCompletion} />
        </label>
      </div>

      <div className="field">
        <span>Premium blocklist (patterns, * = anything)</span>
        <div className="chips">
          {form.premiumBlocklist.map((g) => (
            <span key={g} className="chip">
              {g}
              <button
                type="button"
                onClick={() => setForm({ ...form, premiumBlocklist: form.premiumBlocklist.filter((x) => x !== g) })}
                aria-label={`Remove ${g}`}
              >
                <CloseIcon size={12} />
              </button>
            </span>
          ))}
        </div>
        <form
          className="row"
          style={{ flexWrap: 'nowrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            const g = glob.trim();
            if (g && !form.premiumBlocklist.includes(g))
              setForm({ ...form, premiumBlocklist: [...form.premiumBlocklist, g] });
            setGlob('');
          }}
        >
          <input
            placeholder="e.g. anthropic/claude-opus-*"
            value={glob}
            maxLength={100}
            onChange={(e) => setGlob(e.target.value)}
          />
          <button className="btn" disabled={!glob.trim()}>
            Add
          </button>
        </form>
      </div>
    </SettingCard>
  );
}

/** Search every model the site could offer (with its premium status under the saved settings). */
function ModelSearch({ onPick, placeholder }: { onPick: (model: WebModel) => void; placeholder: string }) {
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 250);
  const [results, setResults] = useState<WebModel[]>([]);
  useEffect(() => {
    if (!debounced) return setResults([]);
    const controller = new AbortController();
    get<{ results: WebModel[] }>(`/api/admin/models?q=${encodeURIComponent(debounced)}`, controller.signal)
      .then((r) => setResults(r.results.slice(0, 12)))
      .catch(() => undefined);
    return () => controller.abort();
  }, [debounced]);
  return (
    <div className="model-search-box">
      <input placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} />
      {!!results.length && (
        <div className="model-menu" style={{ left: 0, right: 'auto' }}>
          <div className="model-list">
            {results.map((m) => (
              <button
                key={m.id}
                type="button"
                className="model-option"
                onClick={() => {
                  onPick(m);
                  setQuery('');
                  setResults([]);
                }}
              >
                <div className="model-option-main">
                  <span className="model-name">{m.name}</span>
                  <span className="model-id">{m.id}</span>
                </div>
                <div className="model-option-side">
                  {m.premium && <Badge tone="accent">Premium</Badge>}
                  <span className="model-price">
                    {perMillion(m.promptPerM)} / {perMillion(m.completionPerM)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
