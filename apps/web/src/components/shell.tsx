'use client';

import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { del, patch } from '@/lib/api';
import { dayGroup } from '@/lib/format';
import type { ChatSummary } from '@/lib/types';
import {
  CodeIcon,
  DiscordIcon,
  EditIcon,
  LogoutIcon,
  Logo,
  MenuIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  ShieldIcon,
  ToolsIcon,
  TrashIcon
} from './icons';
import { Menu } from './menu';
import { useSession } from './session';
import { Avatar, Badge, ConfirmModal, Meter, PromptModal, Spinner, useToast } from './ui';
import { LegalLinks } from './gate';

/** Sidebar (new chat, chats, pages, usage, account) + the page. */
export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className={`shell ${open ? 'sidebar-open' : ''}`}>
      <Sidebar />
      <div className="sidebar-scrim" onClick={() => setOpen(false)} />
      <div className="main">
        <button className="icon-btn mobile-menu" onClick={() => setOpen(true)} aria-label="Open the menu">
          <MenuIcon />
        </button>
        {children}
      </div>
    </div>
  );
}

function Sidebar() {
  const { me, chats, isAdmin, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  const groups = useMemo(() => {
    const out: { label: string; chats: ChatSummary[] }[] = [];
    const now = new Date();
    for (const chat of sortChats(chats ?? [])) {
      const label = chat.pinnedAt ? 'Pinned' : dayGroup(chat.updatedAt, now);
      const last = out.at(-1);
      if (last?.label === label) last.chats.push(chat);
      else out.push({ label, chats: [chat] });
    }
    return out;
  }, [chats]);

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <Link href="/" className="brand">
          <Logo size={26} /> BDFD AI
        </Link>
        <button className="btn new-chat" onClick={() => router.push('/')}>
          <PlusIcon /> New chat
        </button>
        <nav className="side-nav">
          <NavLink href="/code" active={pathname.startsWith('/code')} icon={<CodeIcon />}>
            Saved code
          </NavLink>
          <NavLink href="/tools" active={pathname.startsWith('/tools')} icon={<ToolsIcon />}>
            Check &amp; simulate
          </NavLink>
          {isAdmin && (
            <NavLink href="/admin" active={pathname.startsWith('/admin')} icon={<ShieldIcon />}>
              Admin
            </NavLink>
          )}
        </nav>
      </div>

      <div className="chat-list">
        {chats === null ? (
          <div className="center-pad">
            <Spinner small />
          </div>
        ) : chats.length === 0 ? (
          <p className="muted small pad">No chats yet.</p>
        ) : (
          groups.map((group) => (
            <div key={group.label} className="chat-group">
              <h4>{group.label}</h4>
              {group.chats.map((chat) => (
                <ChatItem key={chat.id} chat={chat} />
              ))}
            </div>
          ))
        )}
      </div>

      <div className="sidebar-bottom">
        {me.usage && (
          <div className="usage">
            <Meter label="5-hour session" usage={me.usage.session} />
            <Meter label="This week" usage={me.usage.week} />
          </div>
        )}
        <div className="account">
          <Avatar src={me.user.avatar} name={me.user.displayName ?? me.user.username} />
          <div className="account-name">
            <span>{me.user.displayName ?? me.user.username}</span>
            {me.premium && <Badge tone="accent">Premium</Badge>}
          </div>
          <button className="icon-btn" onClick={logout} title="Sign out" aria-label="Sign out">
            <LogoutIcon />
          </button>
        </div>
        <LegalLinks />
      </div>
    </aside>
  );
}

function NavLink({
  href,
  active,
  icon,
  children
}: {
  href: string;
  active: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={`nav-link ${active ? 'active' : ''}`}>
      {icon}
      {children}
    </Link>
  );
}

function ChatItem({ chat }: { chat: ChatSummary }) {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  const toast = useToast();
  const { setChats } = useSession();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const active = params.id === chat.id;

  const pin = async (pinned: boolean) => {
    const pinnedAt = pinned ? new Date().toISOString() : null;
    setChats((all) => sortChats(all.map((c) => (c.id === chat.id ? { ...c, pinnedAt } : c))));
    try {
      await patch(`/api/chats/${chat.id}`, { pinned });
    } catch (err) {
      setChats((all) => sortChats(all.map((c) => (c.id === chat.id ? { ...c, pinnedAt: chat.pinnedAt } : c))));
      toast((err as Error).message, 'error');
    }
  };

  return (
    <>
      <div className={`chat-item ${active ? 'active' : ''}`}>
        <Link href={`/c/${chat.id}`} className="chat-link" title={chat.title || 'New chat'}>
          {chat.pinnedAt && <PinIcon size={13} className="chat-source" />}
          {chat.source === 'discord' && <DiscordIcon size={14} className="chat-source" />}
          <span>{chat.title || 'New chat'}</span>
        </Link>
        <div className="chat-actions">
          <Menu
            label={`Actions for ${chat.title || 'New chat'}`}
            items={[
              {
                label: chat.pinnedAt ? 'Unpin' : 'Pin',
                icon: chat.pinnedAt ? <PinOffIcon size={15} /> : <PinIcon size={15} />,
                onSelect: () => void pin(!chat.pinnedAt)
              },
              { label: 'Rename', icon: <EditIcon size={15} />, onSelect: () => setRenaming(true) },
              { label: 'Delete', icon: <TrashIcon size={15} />, onSelect: () => setDeleting(true), danger: true }
            ]}
          />
        </div>
      </div>
      {renaming && (
        <PromptModal
          title="Rename chat"
          label="Title"
          initial={chat.title}
          onClose={() => setRenaming(false)}
          onSubmit={async (title) => {
            try {
              await patch(`/api/chats/${chat.id}`, { title });
              setChats((all) => all.map((c) => (c.id === chat.id ? { ...c, title } : c)));
              setRenaming(false);
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Delete chat?"
          text={
            <>
              <strong>{chat.title || 'New chat'}</strong> will be deleted. Code you saved from it stays in Saved code.
            </>
          }
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            try {
              await del(`/api/chats/${chat.id}`);
              setChats((all) => all.filter((c) => c.id !== chat.id));
              setDeleting(false);
              if (active) router.push('/');
            } catch (err) {
              toast((err as Error).message, 'error');
            }
          }}
        />
      )}
    </>
  );
}

/** Same order as the API: pinned first (newest pin on top), then by last activity. */
function sortChats(all: ChatSummary[]): ChatSummary[] {
  return [...all].sort((a, b) => {
    if (a.pinnedAt || b.pinnedAt) {
      if (!a.pinnedAt) return 1;
      if (!b.pinnedAt) return -1;
      return b.pinnedAt.localeCompare(a.pinnedAt);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}
