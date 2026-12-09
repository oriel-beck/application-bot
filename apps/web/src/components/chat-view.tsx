'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, get, patch, post, postStream } from '@/lib/api';
import { relative, usd } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import type { ArtifactSummary, Chat, ChatSummary, Message } from '@/lib/types';
import { CloseIcon, CodeIcon, DiscordIcon, LinkIcon, SaveIcon, SendIcon, StopIcon } from './icons';
import { Markdown, type CodeAction } from './markdown';
import { ModelPicker } from './model-picker';
import { Select } from './select';
import { useSession } from './session';
import { AnswerFeedback } from './feedback';
import { Badge, CopyButton, ErrorBox, Modal, Spinner, useToast } from './ui';

const MODEL_KEY = 'bdfd-ai:model';
const QUESTION_MAX = 8000;
/** Saved codes one question can attach with @ (the API allows 5). */
const REFS_MAX = 5;

const STATUS_TEXT = {
  searching: 'Searching the BDFD wiki…',
  checking: 'Checking the code…',
  repairing: 'Fixing the code…'
} as const;

const DISCORD_KIND: Record<string, string> = {
  support_thread: 'Support post',
  intl_thread: 'International support post',
  ticket: 'Ticket'
};

const EXAMPLES = [
  'How do I make a command that only admins can use?',
  'Write a leveling system with $getUserVar and $setUserVar',
  'What does $onlyIf do, and how is it different from $if?',
  'Make a /ticket slash command that opens a private channel'
];

interface Streaming {
  /** What's on screen: the answer as it's written, or the last draft while it's being checked. */
  text: string;
  status: keyof typeof STATUS_TEXT | null;
  /** The text is an earlier draft the model is checking or rewriting (shown faded). */
  draft: boolean;
}

/** A local-only note shown after the answer when something went wrong before it was saved. */
interface Problem {
  message: string;
  code: string;
  resetsAt?: string | null;
}

/**
 * The chat page, for `/` (a new chat) and `/c/:id`. It lives in a layout, so it stays mounted
 * when a new chat gets its URL in the middle of its first answer.
 */
export function ChatView() {
  const params = useParams<{ id?: string }>();
  const id = params.id ?? null;
  const router = useRouter();
  const toast = useToast();
  const { me, refreshMe, refreshChats, setChats } = useSession();

  const [chat, setChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [runningElsewhere, setRunningElsewhere] = useState(false);
  const [model, setModel] = useState<string>('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState<Streaming | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState<{
    code: string;
    language: string;
    messageId: string;
    /** Saved code the question attached with @: the dialog offers to update it. */
    target: string | null;
  } | null>(null);
  /** Saved code attached to the next question with @. */
  const [attached, setAttached] = useState<Attachment[]>([]);
  // An attachment lasts as long as its "@Name" is in the text: deleting the mention detaches it.
  useEffect(() => {
    setAttached((all) => {
      const kept = all.filter((a) => input.includes(`@${a.title}`));
      return kept.length === all.length ? all : kept;
    });
  }, [input]);
  /** The chat this view created and is answering in (don't reload it when the URL changes to it). */
  const ownChat = useRef<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const defaultModel = useCallback(
    () => (typeof window !== 'undefined' && localStorage.getItem(MODEL_KEY)) || me.defaultModel || '',
    [me.defaultModel]
  );

  const load = useCallback(
    async (chatId: string) => {
      setLoading(true);
      setLoadError(null);
      try {
        const data = await get<{ chat: Chat; messages: Message[]; running: boolean }>(`/api/chats/${chatId}`);
        setChat(data.chat);
        setMessages(data.messages);
        setModel(data.chat.model ?? defaultModel());
        setRunningElsewhere(data.running);
      } catch (err) {
        setLoadError(err as ApiError);
      } finally {
        setLoading(false);
      }
    },
    [defaultModel]
  );

  useEffect(() => {
    setProblem(null);
    if (id === null) {
      ownChat.current = null;
      setChat(null);
      setMessages([]);
      setLoadError(null);
      setRunningElsewhere(false);
      setModel(defaultModel());
      return;
    }
    if (id === ownChat.current) return;
    ownChat.current = null;
    setStreaming(null);
    stickToBottom.current = true;
    void load(id);
  }, [id, load, defaultModel]);

  // Another tab is answering in this account: check back until it's done.
  useEffect(() => {
    if (!runningElsewhere || !id || sending) return;
    const timer = setInterval(async () => {
      const data = await get<{ running: boolean }>(`/api/chats/${id}`).catch(() => null);
      if (data && !data.running) void load(id);
    }, 3000);
    return () => clearInterval(timer);
  }, [runningElsewhere, id, sending, load]);

  // Keep the newest text in view while it streams, unless the reader scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, problem]);

  const changeModel = async (next: string) => {
    setModel(next);
    localStorage.setItem(MODEL_KEY, next);
    if (chat) {
      await patch(`/api/chats/${chat.id}`, { model: next }).catch(() => undefined);
    }
  };

  const send = async (question: string) => {
    const content = question.trim();
    if (!content || sending) return;
    const refs = attached;
    setSending(true);
    setProblem(null);
    setInput('');
    setAttached([]);
    stickToBottom.current = true;

    let chatId = id;
    try {
      if (!chatId) {
        const { chat: created } = await post<{ chat: Chat }>('/api/chats', { model });
        chatId = created.id;
        ownChat.current = created.id;
        // Until the sidebar reloads with the server's title.
        const titled = { ...created, title: content.slice(0, 60) };
        setChat(titled);
        setChats((all) => [titled as ChatSummary, ...all]);
        router.replace(`/c/${created.id}`);
      }
    } catch (err) {
      setInput(content);
      setAttached(refs);
      setProblem({ message: (err as Error).message, code: (err as ApiError).code ?? 'failed' });
      setSending(false);
      return;
    }

    const pending: Message = {
      id: `pending-${Date.now()}`,
      chat: chatId,
      role: 'user',
      content,
      status: 'complete',
      model: null,
      sources: null,
      cost: null,
      askedById: null,
      askedByName: null,
      refs: refs.length ? refs.map((r) => ({ ...r, version: 0, language: '', code: '' })) : null,
      createdAt: new Date().toISOString()
    };
    setMessages((m) => [...m, pending]);
    setStreaming({ text: '', status: null, draft: false });

    let finished = false;
    // The text streamed so far, outside React state so event handlers can read it.
    // The model may write an answer, then check its code and rewrite it (`reset`). Instead of
    // wiping the text each time, keep the last draft on screen (faded) until the new attempt is
    // longer than it, so the answer never disappears and reappears.
    let text = '';
    let draft = '';
    let showingDraft = false;
    let status: Streaming['status'] = null;
    const visible = () => (showingDraft ? draft : text);
    const show = () => setStreaming({ text: visible(), status, draft: showingDraft });
    try {
      const body = { content, model, ...(refs.length ? { refs: refs.map((r) => r.id) } : {}) };
      await postStream(`/api/chats/${chatId}/messages`, body, ({ event, data }) => {
        if (event === 'start') {
          const userMessage = data.userMessage as Message;
          setMessages((m) => m.map((x) => (x.id === pending.id ? userMessage : x)));
        } else if (event === 'status') {
          status = data.status as Streaming['status'];
          show();
        } else if (event === 'text') {
          text += data.delta as string;
          status = null;
          if (showingDraft && text.length >= draft.length) showingDraft = false;
          show();
        } else if (event === 'reset') {
          if (visible()) {
            draft = visible();
            showingDraft = true;
          }
          text = '';
          show();
        } else if (event === 'done') {
          finished = true;
          setMessages((m) => [...m, data.message as Message]);
          setStreaming(null);
        } else if (event === 'error') {
          finished = true;
          const stopped = data.code === 'stopped';
          if (stopped) text = visible();
          if (!stopped || text) {
            const note: Message = {
              ...pending,
              id: `${stopped ? 'stopped' : 'error'}-${Date.now()}`,
              role: 'assistant',
              content: stopped ? text : (data.message as string),
              status: stopped ? 'stopped' : 'error'
            };
            setMessages((m) => [...m, note]);
          }
          setStreaming(null);
        }
      });
      if (!finished) {
        setStreaming(null);
        setProblem({
          code: 'disconnected',
          message: 'The connection dropped. The answer may still be saved: reload the chat in a moment.'
        });
      }
    } catch (err) {
      setStreaming(null);
      setMessages((m) => m.filter((x) => x.id !== pending.id));
      setInput(content);
      setAttached(refs);
      const apiError = err instanceof ApiError ? err : null;
      setProblem({
        code: apiError?.code ?? 'network',
        message: apiError?.message ?? 'Can’t reach the server. Check your connection and try again.',
        resetsAt: (apiError?.details.resetsAt as string | undefined) ?? null
      });
    } finally {
      setSending(false);
      void refreshMe();
      void refreshChats();
    }
  };

  const stop = async () => {
    if (chat) await post(`/api/chats/${chat.id}/stop`).catch(() => undefined);
  };

  /** The first saved code attached to the question an answer replied to. */
  const attachedBefore = (messageId: string): string | null => {
    const at = messages.findIndex((m) => m.id === messageId);
    for (let i = at - 1; i >= 0; i--) {
      if (messages[i]!.role === 'user') return messages[i]!.refs?.[0]?.id ?? null;
    }
    return null;
  };

  const codeActions = (messageId: string): CodeAction[] =>
    /^[0-9a-f]{8}-/.test(messageId)
      ? [
          {
            label: 'Save',
            icon: <SaveIcon size={14} />,
            onClick: (code, language) => setSaving({ code, language, messageId, target: attachedBefore(messageId) })
          }
        ]
      : [];

  const canAsk = me.access.allowed && me.access.canAsk;
  const empty = !id && messages.length === 0;

  if (loadError) {
    return (
      <div className="page-pad">
        <ErrorBox error={loadError} onRetry={id ? () => load(id) : undefined} />
        <Link href="/" className="btn">
          Start a new chat
        </Link>
      </div>
    );
  }

  return (
    <div className="chat">
      <header className="chat-header">
        <div className="chat-title">
          {chat?.source === 'discord' && (
            <Badge>
              <DiscordIcon size={13} /> {DISCORD_KIND[chat.discordKind ?? ''] ?? 'Discord'}
            </Badge>
          )}
          <h1>{chat?.title || (id ? '' : 'New chat')}</h1>
        </div>
        <ModelPicker value={model} onChange={changeModel} disabled={sending} />
      </header>

      <div
        className="chat-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {loading && messages.length === 0 ? (
          <div className="center-fill">
            <Spinner />
          </div>
        ) : empty ? (
          <Welcome name={me.user.displayName ?? me.user.username} onPick={(q) => canAsk && send(q)} canAsk={canAsk} />
        ) : (
          <div className="messages">
            {messages.map((message) => (
              <MessageView key={message.id} message={message} codeActions={codeActions(message.id)} />
            ))}
            {streaming && (
              <div className="message assistant">
                {streaming.text ? (
                  <div className={streaming.draft ? 'answer-draft' : undefined}>
                    <Markdown text={streaming.text} />
                  </div>
                ) : (
                  <div className="typing">
                    <Spinner small /> {streaming.status ? STATUS_TEXT[streaming.status] : 'Thinking…'}
                  </div>
                )}
                {streaming.text && (streaming.status || streaming.draft) && (
                  <div className="typing small">
                    <Spinner small /> {streaming.status ? STATUS_TEXT[streaming.status] : 'Finishing the answer…'}
                  </div>
                )}
              </div>
            )}
            {runningElsewhere && !sending && (
              <div className="notice">
                <Spinner small /> An answer is being written in another tab. It will show up here when it&apos;s done.
              </div>
            )}
          </div>
        )}
        {problem && <ProblemView problem={problem} />}
      </div>

      <Composer
        value={input}
        onChange={setInput}
        attached={attached}
        onAttach={(item) => setAttached((all) => (all.some((a) => a.id === item.id) ? all : [...all, item]))}
        onDetach={(itemId) => {
          const item = attached.find((a) => a.id === itemId);
          if (item) setInput((text) => removeMention(text, item.title));
          setAttached((all) => all.filter((a) => a.id !== itemId));
        }}
        onSend={() => send(input)}
        onStop={stop}
        sending={sending}
        disabledReason={
          !canAsk
            ? (me.access.allowed && me.access.message) || 'Your account cannot ask questions.'
            : runningElsewhere
              ? 'Wait for the answer in your other tab to finish.'
              : null
        }
      />

      {saving && <SaveCodeModal code={saving} onClose={() => setSaving(null)} />}
    </div>
  );
}

function Welcome({ name, onPick, canAsk }: { name: string; onPick: (q: string) => void; canAsk: boolean }) {
  return (
    <div className="welcome">
      <h2>What are you working on, {name}?</h2>
      <p className="muted">Ask about a function or a command, or paste code that isn&apos;t working and ask why.</p>
      {canAsk && (
        <div className="examples">
          {EXAMPLES.map((q) => (
            <button key={q} className="example" onClick={() => onPick(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MessageView({ message, codeActions }: { message: Message; codeActions: CodeAction[] }) {
  if (message.role === 'user') {
    // Attachments the text doesn't mention (older messages) are listed under the bubble.
    const unmentioned = (message.refs ?? []).filter((r) => !message.content.includes(`@${r.title}`));
    return (
      <div className="message user">
        {message.askedByName && <div className="asked-by">Asked by {message.askedByName} on Discord</div>}
        <div className="bubble">
          <WithMentions text={message.content} refs={message.refs ?? []} />
        </div>
        {!!unmentioned.length && (
          <div className="ref-chips end">
            {unmentioned.map((r) => (
              <Link key={r.id} href={`/code/${r.id}`} className="ref-chip" title={`Open ${r.title}`}>
                <CodeIcon size={13} /> <span>{r.title}</span>
                {r.version > 0 && <span className="muted">v{r.version}</span>}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (message.status === 'error') {
    return (
      <div className="message assistant">
        <div className="notice error">{message.content}</div>
      </div>
    );
  }
  return (
    <div className="message assistant">
      <Markdown text={message.content} codeActions={codeActions} />
      {message.status === 'stopped' && <p className="muted small">Stopped. This partial answer isn&apos;t saved.</p>}
      {!!message.sources?.length && (
        <div className="sources">
          {message.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="source">
              <LinkIcon size={13} /> {s.title}
            </a>
          ))}
        </div>
      )}
      {message.status === 'complete' && (
        <div className="message-foot">
          <CopyButton text={message.content} />
          <AnswerFeedback message={message} />
          {message.model && <span className="muted small">{message.model}</span>}
          {message.cost !== null && message.cost > 0 && <span className="muted small">{usd(message.cost, 4)}</span>}
        </div>
      )}
    </div>
  );
}

function ProblemView({ problem }: { problem: Problem }) {
  return (
    <div className="messages">
      <div className={`notice ${problem.code === 'limit_reached' || problem.code === 'daily_cap' ? 'warn' : 'error'}`}>
        {problem.message}
        {problem.resetsAt && (
          <>
            {' '}
            {problem.code === 'daily_cap' ? 'Questions open again' : 'It resets'} {relative(problem.resetsAt)}.
          </>
        )}
      </div>
    </div>
  );
}

interface Attachment {
  id: string;
  title: string;
}

const MENTION_SHOWN = 8;

/** The question box. Typing @ opens a picker of the user's saved code to attach. */
function Composer({
  value,
  onChange,
  attached,
  onAttach,
  onDetach,
  onSend,
  onStop,
  sending,
  disabledReason
}: {
  value: string;
  onChange: (v: string) => void;
  attached: Attachment[];
  onAttach: (item: Attachment) => void;
  onDetach: (id: string) => void;
  onSend: () => void;
  onStop: () => void;
  sending: boolean;
  disabledReason: string | null;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  /** Where the "@query" being typed starts, and the query. */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [wantList, setWantList] = useState(false);
  const saved = useApi<{ artifacts: ArtifactSummary[] }>(wantList ? '/api/artifacts' : null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [value]);

  const matches = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.trim().toLowerCase();
    return (saved.data?.artifacts ?? []).filter(
      (a) => !attached.some((x) => x.id === a.id) && (!q || a.title.toLowerCase().includes(q))
    );
  }, [mention, saved.data, attached]);
  // A query with a space only keeps the picker open while something matches.
  const open = !!mention && (!/\s/.test(mention.query) || matches.length > 0);

  const detect = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const m = /(^|\s)@([^@\n]{0,60})$/.exec(before);
    if (!m || attached.some((a) => m[2]!.startsWith(a.title))) {
      setMention(null);
      return;
    }
    setWantList(true);
    const next = { start: caret - m[2]!.length - 1, query: m[2]! };
    setMention((prev) => {
      if (prev?.query !== next.query) setActive(0);
      return next;
    });
  };

  const pick = (item: ArtifactSummary) => {
    if (!mention) return;
    const el = area.current;
    const caret = el?.selectionStart ?? value.length;
    // The mention stays in the text ("update @Ban command and …"); the attachment follows it.
    const rest = value.slice(caret);
    const inserted = `@${item.title}${rest.startsWith(' ') ? '' : ' '}`;
    const text = value.slice(0, mention.start) + inserted + rest;
    const at = mention.start + inserted.length;
    onAttach({ id: item.id, title: item.title });
    onChange(text);
    setMention(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at, at);
    });
  };

  const full = attached.length >= REFS_MAX;

  return (
    <div className="composer-wrap">
      {open && (
        <div className="mention-menu" role="listbox" aria-label="Saved code">
          <div className="mention-head small muted">
            {full ? `You can attach up to ${REFS_MAX} saved codes.` : 'Attach saved code'}
          </div>
          {!full &&
            (saved.loading && !saved.data ? (
              <div className="pad">
                <Spinner small />
              </div>
            ) : matches.length === 0 ? (
              <p className="muted small pad" style={{ margin: 0 }}>
                {saved.data?.artifacts.length ? `Nothing matches “${mention!.query}”.` : 'You have no saved code yet.'}
              </p>
            ) : (
              matches.slice(0, MENTION_SHOWN).map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  className={`select-option ${i === active ? 'active' : ''}`}
                  onPointerDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => pick(a)}
                >
                  <CodeIcon size={15} />
                  <span className="select-text">{a.title}</span>
                  <span className="select-hint">v{a.versions ?? 1}</span>
                </button>
              ))
            ))}
        </div>
      )}
      {attached.length > 0 && (
        <div className="ref-chips">
          {attached.map((a) => (
            <span key={a.id} className="ref-chip">
              <CodeIcon size={13} /> <span>{a.title}</span>
              <button type="button" onClick={() => onDetach(a.id)} aria-label={`Remove ${a.title}`}>
                <CloseIcon size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <textarea
          ref={area}
          rows={1}
          value={value}
          maxLength={QUESTION_MAX}
          disabled={!!disabledReason}
          placeholder={disabledReason ?? 'Ask about BDFD…'}
          onChange={(e) => {
            onChange(e.target.value);
            detect(e.target.value, e.target.selectionStart);
          }}
          onSelect={(e) => detect(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setMention(null)}
          onKeyDown={(e) => {
            if (open && !full && matches.length) {
              const shown = Math.min(matches.length, MENTION_SHOWN);
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : shown - 1)) % shown);
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                pick(matches[Math.min(active, shown - 1)]!);
                return;
              }
            }
            if (open && e.key === 'Escape') {
              e.preventDefault();
              setMention(null);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!sending) onSend();
            }
          }}
        />
        {sending ? (
          <button type="button" className="send stop" onClick={onStop} aria-label="Stop">
            <StopIcon />
          </button>
        ) : (
          <button className="send" disabled={!value.trim() || !!disabledReason} aria-label="Send">
            <SendIcon />
          </button>
        )}
      </form>
      <p className="composer-note muted small">
        Type <strong>@</strong> to attach saved code. BDFD AI gets things wrong sometimes, so test code before you use
        it.
      </p>
    </div>
  );
}

/**
 * Save a code block: as new saved code (the name defaults to what the code does, suggested by the
 * API) or as a new version of saved code you already have. A name that's taken offers the update.
 */
function SaveCodeModal({
  code,
  onClose
}: {
  code: { code: string; language: string; messageId: string; target: string | null };
  onClose: () => void;
}) {
  const toast = useToast();
  const saved = useApi<{ artifacts: ArtifactSummary[] }>('/api/artifacts');
  const [mode, setMode] = useState<'new' | 'update'>(code.target ? 'update' : 'new');
  const [target, setTarget] = useState<string | null>(code.target);
  const [title, setTitle] = useState('');
  const [trigger, setTrigger] = useState('');
  const [suggesting, setSuggesting] = useState(true);
  const [busy, setBusy] = useState(false);
  /** Saving as new hit a name that's taken: offer to update that one instead. */
  const [conflict, setConflict] = useState<{ id: string; title: string } | null>(null);
  const edited = useRef(false);

  useEffect(() => {
    let live = true;
    post<{ title: string }>('/api/artifacts/suggest-title', { code: code.code, messageId: code.messageId })
      .then(({ title }) => {
        if (live && !edited.current) setTitle(title);
      })
      .catch(() => {})
      .finally(() => live && setSuggesting(false));
    return () => {
      live = false;
    };
  }, [code]);

  // The attached code may have been deleted since: fall back to saving as new.
  useEffect(() => {
    if (saved.data && target && !saved.data.artifacts.some((a) => a.id === target)) {
      setTarget(null);
      setMode('new');
    }
  }, [saved.data, target]);

  const options = saved.data?.artifacts ?? [];
  const hasSaved = options.length > 0;
  const targetItem = mode === 'update' ? options.find((a) => a.id === target) : undefined;

  // Updating: start from the chosen code's trigger (until the user types their own).
  const triggerEdited = useRef(false);
  const targetTrigger = targetItem?.trigger ?? '';
  useEffect(() => {
    if (mode === 'update' && !triggerEdited.current) setTrigger(targetTrigger);
  }, [mode, targetTrigger]);

  /** `current`: the saved code's trigger now, or undefined when unknown (then only a typed one is set). */
  const update = async (artifactId: string, name: string, current?: string | null) => {
    await post(`/api/artifacts/${artifactId}/versions`, { code: code.code, note: 'Updated from a chat' });
    const next = trigger.trim();
    if (current === undefined ? next : next !== (current ?? '')) {
      await patch(`/api/artifacts/${artifactId}`, { trigger: next });
    }
    onClose();
    toast(`Updated “${name}” with a new version.`, 'success');
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (conflict) {
        await update(conflict.id, conflict.title);
      } else if (mode === 'update') {
        if (targetItem) await update(targetItem.id, targetItem.title, targetItem.trigger ?? null);
      } else {
        await post('/api/artifacts', {
          title: title.trim(),
          code: code.code,
          language: code.language || 'bdscript',
          messageId: code.messageId,
          trigger: trigger.trim() || undefined
        });
        onClose();
        toast('Saved. It’s in Saved code.', 'success');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken' && err.details.existing) {
        setConflict(err.details.existing as { id: string; title: string });
      } else {
        toast((err as Error).message, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  if (conflict) {
    return (
      <Modal title="Update saved code?" onClose={onClose}>
        <p>
          You already have saved code named <strong>{conflict.title}</strong>. Update it with this code? It&apos;s saved
          as a new version, so you can go back to the current one.
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={() => setConflict(null)}>
            Back
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void submit()}>
            Update
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Save code" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {hasSaved && (
          <div className="segmented" role="radiogroup" aria-label="Save as">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'new'}
              className={mode === 'new' ? 'active' : ''}
              onClick={() => setMode('new')}
            >
              New saved code
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'update'}
              className={mode === 'update' ? 'active' : ''}
              onClick={() => setMode('update')}
            >
              Update existing
            </button>
          </div>
        )}
        {mode === 'new' ? (
          <label className="field">
            <span className="row" style={{ gap: 6 }}>
              Name {suggesting && !edited.current && <Spinner small />}
            </span>
            <input
              autoFocus
              value={title}
              maxLength={120}
              placeholder={suggesting ? 'Suggesting a name…' : 'What does this code do?'}
              onChange={(e) => {
                edited.current = true;
                setTitle(e.target.value);
              }}
            />
          </label>
        ) : (
          <div className="field">
            <span>Saved code to update</span>
            <Select
              value={target}
              onChange={setTarget}
              placeholder="Choose saved code…"
              aria-label="Saved code to update"
              options={options.map((a) => ({ value: a.id, label: a.title, hint: `v${a.versions ?? 1}` }))}
            />
            <span className="hint">This code becomes its next version. Older versions are kept for 30 days.</span>
          </div>
        )}
        <label className="field">
          <span>
            Command trigger <span className="hint">(optional)</span>
          </span>
          <input
            className="mono"
            value={trigger}
            maxLength={300}
            placeholder="!warn or $onJoined[…]"
            onChange={(e) => {
              triggerEdited.current = true;
              setTrigger(e.target.value);
            }}
          />
        </label>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (mode === 'new' ? !title.trim() : !target)}>
            {mode === 'new' ? 'Save' : 'Update'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Remove the first "@Name" (and one space after it) from a question. */
function removeMention(text: string, title: string): string {
  const at = text.indexOf(`@${title}`);
  if (at === -1) return text;
  const end = at + title.length + 1;
  return (text.slice(0, at) + text.slice(text[end] === ' ' ? end + 1 : end)).replace(/^ +/, '');
}

/** A question's text with its "@Name" mentions of attached saved code shown as links. */
function WithMentions({ text, refs }: { text: string; refs: { id: string; title: string; version: number }[] }) {
  const named = refs.filter((r) => r.title && text.includes(`@${r.title}`));
  if (!named.length) return <>{text}</>;
  // Longest names first, so "@Ban command v2" wins over "@Ban command".
  const byTitle = new Map(named.map((r) => [r.title, r]));
  const pattern = new RegExp(
    `@(${[...byTitle.keys()]
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})`,
    'g'
  );
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const ref = byTitle.get(m[1]!)!;
    parts.push(text.slice(last, m.index));
    parts.push(
      <Link key={`${ref.id}-${m.index}`} href={`/code/${ref.id}`} className="mention" title={`Open ${ref.title}`}>
        @{ref.title}
      </Link>
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
