'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { percent, relative, usd } from '@/lib/format';
import type { WindowUsage } from '@/lib/types';
import Link from 'next/link';
import { BackIcon, CloseIcon } from './icons';

// --- Toasts -------------------------------------------------------------------------------------

interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
}

const ToastContext = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const show = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// --- Modal --------------------------------------------------------------------------------------

export function Modal({
  title,
  onClose,
  children,
  wide
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A modal asking for one line of text. */
export function PromptModal({
  title,
  label,
  initial = '',
  submitLabel = 'Save',
  placeholder,
  allowEmpty = false,
  mono = false,
  onSubmit,
  onClose
}: {
  title: string;
  label: string;
  initial?: string;
  submitLabel?: string;
  placeholder?: string;
  /** Allow saving an empty value (to clear an optional field). */
  allowEmpty?: boolean;
  mono?: boolean;
  onSubmit: (value: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!allowEmpty && !value.trim()) return;
          setBusy(true);
          try {
            await onSubmit(value.trim());
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>{label}</span>
          <input
            autoFocus
            className={mono ? 'mono' : undefined}
            value={value}
            maxLength={allowEmpty ? 300 : 120}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (!allowEmpty && !value.trim())}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Yes/no modal for destructive actions. */
export function ConfirmModal({
  title,
  text,
  confirmLabel = 'Delete',
  tone = 'danger',
  onConfirm,
  onClose
}: {
  title: string;
  text: ReactNode;
  confirmLabel?: string;
  /** `primary` for a confirmation that isn't destructive. */
  tone?: 'danger' | 'primary';
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="row end">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className={`btn ${tone}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

// --- Bits ---------------------------------------------------------------------------------------

export function Spinner({ small }: { small?: boolean }) {
  return <div className={`spinner ${small ? 'small' : ''}`} aria-label="Loading" />;
}

export function Loading() {
  return (
    <div className="center-fill">
      <Spinner />
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: { message: string } | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="notice error">
      {error.message}
      {onRetry && (
        <button className="link" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Avatar({ src, name, size = 28 }: { src?: string | null; name: string; size?: number }) {
  if (src) {
    return <img className="avatar" src={src} alt="" width={size} height={size} />;
  }
  return (
    <span className="avatar placeholder" style={{ width: size, height: size, fontSize: size * 0.45 }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** A usage bar for one limit window. */
export function Meter({ label, usage }: { label: string; usage: WindowUsage }) {
  const pct = percent(usage.usedUsd, usage.limitUsd);
  return (
    <div className="meter" title={`${usd(usage.usedUsd)} of ${usd(usage.limitUsd)}`}>
      <div className="meter-label">
        <span>{label}</span>
        <span className="muted">{usage.resetsAt ? `resets ${relative(usage.resetsAt)}` : 'not started'}</span>
      </div>
      <div className="meter-track">
        <div className={`meter-fill ${pct >= 100 ? 'full' : pct >= 80 ? 'high' : ''}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral'
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'danger' | 'warn' | 'ok';
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function CopyButton({
  text,
  label = 'Copy',
  className = 'btn ghost small'
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className={className}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** "‹ Back to …" above a page title. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="back-link">
      <BackIcon size={16} />
      {children}
    </Link>
  );
}
