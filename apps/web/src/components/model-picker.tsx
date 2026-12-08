'use client';

import { useEffect, useRef, useState } from 'react';
import { get } from '@/lib/api';
import { perMillion } from '@/lib/format';
import { useApi, useDebounced } from '@/lib/hooks';
import type { WebModel } from '@/lib/types';
import { CheckIcon, ChevronIcon, LockIcon, SearchIcon } from './icons';
import { Spinner } from './ui';

interface ModelsResponse {
  defaultModel: string;
  premium: boolean;
  recommended: WebModel[];
  results: WebModel[];
}

const shortName = (model: WebModel | undefined, id: string) => model?.name.replace(/^[^:]+:\s*/, '') ?? id;

/** The model button + dropdown: recommended models, and a search over every model the site offers. */
export function ModelPicker({
  value,
  onChange,
  disabled
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const { data } = useApi<ModelsResponse>('/api/models');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 250);
  const [results, setResults] = useState<WebModel[] | null>(null);
  const [known, setKnown] = useState<Record<string, WebModel>>({});
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data) return;
    setKnown((k) => ({ ...k, ...Object.fromEntries(data.recommended.map((m) => [m.id, m])) }));
  }, [data]);

  // Name the current model even if it isn't recommended.
  useEffect(() => {
    if (!value || known[value] || !data) return;
    void get<ModelsResponse>(`/api/models?q=${encodeURIComponent(value)}`)
      .then((r) => {
        const match = r.results.find((m) => m.id === value);
        if (match) setKnown((k) => ({ ...k, [match.id]: match }));
      })
      .catch(() => undefined);
  }, [value, known, data]);

  useEffect(() => {
    if (!debounced) {
      setResults(null);
      return;
    }
    const controller = new AbortController();
    get<ModelsResponse>(`/api/models?q=${encodeURIComponent(debounced)}`, controller.signal)
      .then((r) => {
        setResults(r.results);
        setKnown((k) => ({ ...k, ...Object.fromEntries(r.results.map((m) => [m.id, m])) }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [debounced]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const premium = data?.premium ?? false;
  const list = debounced ? results : data?.recommended;

  return (
    <div className="model-picker" ref={box}>
      <button type="button" className="model-button" disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span>{shortName(known[value], value)}</span>
        <ChevronIcon size={14} />
      </button>
      {open && (
        <div className="model-menu">
          <div className="model-search">
            <SearchIcon size={15} />
            <input autoFocus placeholder="Search all models" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="model-list">
            {!debounced && <h4>Recommended</h4>}
            {list === null || list === undefined ? (
              <div className="center-pad">
                <Spinner small />
              </div>
            ) : list.length === 0 ? (
              <p className="muted small pad">No models match.</p>
            ) : (
              list.map((model) => {
                const locked = model.premium && !premium;
                return (
                  <button
                    key={model.id}
                    type="button"
                    className={`model-option ${model.id === value ? 'selected' : ''}`}
                    disabled={locked}
                    title={locked ? 'Premium accounts only' : model.id}
                    onClick={() => {
                      onChange(model.id);
                      setOpen(false);
                      setQuery('');
                    }}
                  >
                    <div className="model-option-main">
                      <span className="model-name">{shortName(model, model.id)}</span>
                      <span className="model-id">{model.id}</span>
                    </div>
                    <div className="model-option-side">
                      {locked ? <LockIcon size={14} /> : model.id === value ? <CheckIcon size={15} /> : null}
                      <span className="model-price" title="USD per million tokens: input / output">
                        {perMillion(model.promptPerM)} / {perMillion(model.completionPerM)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          <p className="model-foot muted small">
            Prices are per million tokens (input / output). Pricier models use up your limits faster.
          </p>
        </div>
      )}
    </div>
  );
}
