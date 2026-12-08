'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, get, patch, post, postStream } from '@/lib/api';
import { relative, usd } from '@/lib/format';
import type { Chat, ChatSummary, Message } from '@/lib/types';
import { DiscordIcon, LinkIcon, SaveIcon, SendIcon, StopIcon } from './icons';
import { Markdown, type CodeAction } from './markdown';
import { ModelPicker } from './model-picker';
import { useSession } from './session';
import { Badge, CopyButton, ErrorBox, Modal, Spinner, useToast } from './ui';

const MODEL_KEY = 'bdfd-ai:model';
const QUESTION_MAX = 8000;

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
  text: string;
  status: keyof typeof STATUS_TEXT | null;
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
  const [saving, setSaving] = useState<{ code: string; language: string; messageId: string } | null>(null);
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
    setSending(true);
    setProblem(null);
    setInput('');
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
      createdAt: new Date().toISOString()
    };
    setMessages((m) => [...m, pending]);
    setStreaming({ text: '', status: null });

    let finished = false;
    // The text streamed so far, outside React state so event handlers can read it.
    let text = '';
    let status: Streaming['status'] = null;
    const show = () => setStreaming({ text, status });
    try {
      await postStream(`/api/chats/${chatId}/messages`, { content, model }, ({ event, data }) => {
        if (event === 'start') {
          const userMessage = data.userMessage as Message;
          setMessages((m) => m.map((x) => (x.id === pending.id ? userMessage : x)));
        } else if (event === 'status') {
          status = data.status as Streaming['status'];
          show();
        } else if (event === 'text') {
          text += data.delta as string;
          status = null;
          show();
        } else if (event === 'reset') {
          text = '';
          show();
        } else if (event === 'done') {
          finished = true;
          setMessages((m) => [...m, data.message as Message]);
          setStreaming(null);
        } else if (event === 'error') {
          finished = true;
          const stopped = data.code === 'stopped';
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
      const apiError = err instanceof ApiError ? err : null;
      setProblem({
        code: apiError?.code ?? 'network',
        message: apiError?.message ?? 'Could not reach the server.',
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

  const codeActions = (messageId: string): CodeAction[] =>
    /^[0-9a-f]{8}-/.test(messageId)
      ? [
          {
            label: 'Save',
            icon: <SaveIcon size={14} />,
            onClick: (code, language) => setSaving({ code, language, messageId })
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
                  <Markdown text={streaming.text} />
                ) : (
                  <div className="typing">
                    <Spinner small /> {streaming.status ? STATUS_TEXT[streaming.status] : 'Thinking…'}
                  </div>
                )}
                {streaming.text && streaming.status && (
                  <div className="typing small">
                    <Spinner small /> {STATUS_TEXT[streaming.status]}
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
      <h2>Hi {name}, what are we building?</h2>
      <p className="muted">Ask about BDFD functions, commands, variables, slash commands, embeds, anything BDScript.</p>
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
    return (
      <div className="message user">
        {message.askedByName && <div className="asked-by">Asked by {message.askedByName} on Discord</div>}
        <div className="bubble">{message.content}</div>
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
        {problem.resetsAt && <> It resets {relative(problem.resetsAt)}.</>}
      </div>
    </div>
  );
}

function Composer({
  value,
  onChange,
  onSend,
  onStop,
  sending,
  disabledReason
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  sending: boolean;
  disabledReason: string | null;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [value]);

  return (
    <div className="composer-wrap">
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
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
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
      <p className="composer-note muted small">BDFD AI can make mistakes. Test code before you rely on it.</p>
    </div>
  );
}

/** Save a code block: the name defaults to what the code does (suggested by the API), editable. */
function SaveCodeModal({
  code,
  onClose
}: {
  code: { code: string; language: string; messageId: string };
  onClose: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [suggesting, setSuggesting] = useState(true);
  const [busy, setBusy] = useState(false);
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

  const save = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      await post('/api/artifacts', {
        title: title.trim(),
        code: code.code,
        language: code.language || 'bdscript',
        messageId: code.messageId
      });
      onClose();
      toast('Saved to Saved code.', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Save code" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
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
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !title.trim()}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
