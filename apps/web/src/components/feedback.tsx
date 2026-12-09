'use client';

import { useState } from 'react';
import { del, put } from '@/lib/api';
import type { Feedback, FeedbackReason, Message } from '@/lib/types';
import { ThumbDownIcon, ThumbUpIcon } from './icons';
import { Modal, useToast } from './ui';

export const FEEDBACK_REASONS: { value: FeedbackReason; label: string }[] = [
  { value: 'wrong_code', label: "The code doesn't work" },
  { value: 'made_up', label: "Uses functions or features that don't exist" },
  { value: 'not_answered', label: "Didn't answer my question" },
  { value: 'unclear', label: 'Hard to follow' },
  { value: 'other', label: 'Something else' }
];

const SHARED_NOTE =
  'If you rate an answer, the BDFD AI team can read it and your question. That’s how the answers get better.';

/** Thumbs up/down under an answer. Down asks what went wrong (optional). Clicking a chosen thumb removes it. */
export function AnswerFeedback({ message }: { message: Message }) {
  const toast = useToast();
  const [current, setCurrent] = useState<Feedback | null>(message.feedback ?? null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState(false);
  const path = `/api/chats/${message.chat}/messages/${message.id}/feedback`;

  const send = async (next: Feedback | null) => {
    setBusy(true);
    try {
      if (next) {
        const res = await put<{ feedback: Feedback }>(path, next);
        setCurrent(res.feedback);
      } else {
        await del(path);
        setCurrent(null);
      }
      return true;
    } catch (err) {
      toast((err as Error).message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rate = async (rating: 'up' | 'down') => {
    if (current?.rating === rating) return void send(null);
    if (!(await send({ rating, reasons: [], comment: null }))) return;
    if (rating === 'down') setDetails(true);
  };

  return (
    <>
      <div className="feedback" role="group" aria-label="Rate this answer">
        <button
          className={`icon-btn tiny ${current?.rating === 'up' ? 'active' : ''}`}
          disabled={busy}
          aria-pressed={current?.rating === 'up'}
          title={current?.rating === 'up' ? 'Remove your rating' : `Good answer. ${SHARED_NOTE}`}
          onClick={() => void rate('up')}
        >
          <ThumbUpIcon size={15} />
        </button>
        <button
          className={`icon-btn tiny ${current?.rating === 'down' ? 'active down' : ''}`}
          disabled={busy}
          aria-pressed={current?.rating === 'down'}
          title={current?.rating === 'down' ? 'Remove your rating' : `Bad answer. ${SHARED_NOTE}`}
          onClick={() => void rate('down')}
        >
          <ThumbDownIcon size={15} />
        </button>
        {current && (
          <button className="link-button small" onClick={() => setDetails(true)}>
            {current.comment || current.reasons.length ? 'Edit feedback' : 'Add a comment'}
          </button>
        )}
      </div>
      {details && current && (
        <FeedbackModal
          initial={current}
          onClose={() => setDetails(false)}
          onSubmit={async (next) => {
            if (await send(next)) {
              setDetails(false);
              toast('Thanks for the feedback!', 'success');
            }
          }}
        />
      )}
    </>
  );
}

function FeedbackModal({
  initial,
  onSubmit,
  onClose
}: {
  initial: Feedback;
  onSubmit: (feedback: Feedback) => Promise<void>;
  onClose: () => void;
}) {
  const [reasons, setReasons] = useState<FeedbackReason[]>(initial.reasons);
  const [comment, setComment] = useState(initial.comment ?? '');
  const [busy, setBusy] = useState(false);
  const down = initial.rating === 'down';
  const toggle = (reason: FeedbackReason) =>
    setReasons((all) => (all.includes(reason) ? all.filter((r) => r !== reason) : [...all, reason]));

  return (
    <Modal title={down ? 'What went wrong?' : 'What was good?'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSubmit({ rating: initial.rating, reasons, comment: comment.trim() || null });
          } finally {
            setBusy(false);
          }
        }}
      >
        {down && (
          <div className="chips" role="group" aria-label="Reasons">
            {FEEDBACK_REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                className={`choice ${reasons.includes(r.value) ? 'active' : ''}`}
                aria-pressed={reasons.includes(r.value)}
                onClick={() => toggle(r.value)}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
        <label className="field">
          <span>
            Comment <span className="hint">(optional)</span>
          </span>
          <textarea
            rows={4}
            maxLength={1000}
            value={comment}
            autoFocus={!down}
            placeholder={down ? 'What should the answer have said?' : 'Anything worth keeping?'}
            onChange={(e) => setComment(e.target.value)}
          />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          {SHARED_NOTE} Kept for 180 days.
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            {down ? 'Skip' : 'Cancel'}
          </button>
          <button className="btn primary" disabled={busy}>
            Send
          </button>
        </div>
      </form>
    </Modal>
  );
}
