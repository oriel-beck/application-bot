'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { post } from '@/lib/api';
import type { Me } from '@/lib/types';
import { DISCORD_INVITE } from '@/lib/site';
import { Logo } from './icons';

const LOGIN_ERRORS: Record<string, string> = {
  not_member: 'Only members of the BDFD Discord server can use this site. Join the server, then sign in again.',
  blocked_user: 'Your access to this site was removed.',
  blocked_role: 'One of your roles in the BDFD server does not have access to this site.',
  no_allowed_role: 'This site is currently limited to members with certain roles in the BDFD server.',
  state: 'That sign-in expired, or you started it in another tab. Try again.',
  discord: 'Discord didn’t finish the sign-in. Try again.',
  cancelled: 'You cancelled the sign-in.'
};

type GateProps =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string; onRetry: () => void }
  | { kind: 'denied'; me: Me }
  | { kind: 'maintenance'; me: Me };

/** Full-page screens shown instead of the app. */
export function Gate(props: GateProps) {
  if (props.kind === 'loading') {
    return (
      <div className="gate">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }
  if (props.kind === 'signed-out') return <Landing />;
  if (props.kind === 'error') {
    return (
      <GateCard title="Can't reach BDFD AI">
        <p>{props.message}</p>
        <button className="btn primary" onClick={props.onRetry}>
          Try again
        </button>
      </GateCard>
    );
  }
  const { me } = props;
  if (props.kind === 'denied') {
    const reason = me.access.allowed ? '' : me.access.reason;
    return (
      <GateCard title="No access">
        <p>{me.access.allowed ? '' : me.access.message}</p>
        {reason === 'not_member' && DISCORD_INVITE && (
          <a className="btn primary" href={DISCORD_INVITE} target="_blank" rel="noreferrer">
            Join the BDFD server
          </a>
        )}
        <SignedInAs me={me} />
      </GateCard>
    );
  }
  return (
    <GateCard title="Down for maintenance">
      <p>{me.maintenance.message}</p>
      <SignedInAs me={me} />
    </GateCard>
  );
}

function GateCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="gate">
      <div className="gate-card">
        <Logo size={40} />
        <h1>{title}</h1>
        {children}
        <LegalLinks />
      </div>
    </div>
  );
}

function SignedInAs({ me }: { me: Me }) {
  return (
    <p className="muted small">
      Signed in as {me.user.displayName ?? me.user.username}.{' '}
      <button
        className="link"
        onClick={async () => {
          await post('/api/auth/logout').catch(() => undefined);
          window.location.href = '/';
        }}
      >
        Sign out
      </button>
    </p>
  );
}

export function LegalLinks() {
  return (
    <p className="legal-links small muted">
      <Link href="/terms">Terms</Link> · <Link href="/privacy">Privacy</Link>
    </p>
  );
}

function Landing() {
  const [loginError, setLoginError] = useState<{ code: string; message: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('login_error');
    if (error) {
      setLoginError({ code: error, message: LOGIN_ERRORS[error] ?? 'Sign-in failed. Try again.' });
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  return (
    <div className="landing">
      <header className="landing-header">
        <span className="brand">
          <Logo size={28} /> BDFD AI
        </span>
        <a className="btn" href="/api/auth/login">
          Sign in
        </a>
      </header>
      <main className="landing-main">
        <section className="landing-hero">
          <h1>Stuck on a BDFD command? Ask here.</h1>
          <p className="lead">
            Ask how to build something, what a function does or why your code won&apos;t run, the same way you&apos;d ask
            in a support post. You don&apos;t have to wait for someone to be online.
          </p>
          {loginError && <div className="notice error">{loginError.message}</div>}
          <div className="landing-actions">
            {loginError?.code === 'not_member' && DISCORD_INVITE && (
              <a className="btn large" href={DISCORD_INVITE} target="_blank" rel="noreferrer">
                Join the BDFD server
              </a>
            )}
            <a className="btn primary large discord" href="/api/auth/login">
              <DiscordMark /> Sign in with Discord
            </a>
          </div>
          <p className="muted small">Free if you&apos;re in the BDFD Discord server.</p>
        </section>
        <section className="landing-section" aria-labelledby="features-title">
          <h2 id="features-title">What it does</h2>
          <dl className="features">
            <Feature
              title="Points you to the wiki"
              text="Answers are based on the BDFD wiki and link the pages they used, so you can read more."
            />
            <Feature
              title="Keeps your chats"
              text="Chats save as you go. Mention the bot in a support post on Discord and that conversation lands here too, so you can carry on."
            />
            <Feature
              title="Saves code with history"
              text="Keep a command you like. Each edit is a new version you can go back to."
            />
            <Feature
              title="Runs BDScript for you"
              text="Paste any code to find errors, or simulate it to see what your bot would reply."
            />
          </dl>
        </section>
        <section className="landing-section faq" aria-labelledby="faq-title">
          <h2 id="faq-title">Questions</h2>
          {FAQ.map((item) => (
            <div className="faq-item" key={item.q}>
              <h3>{item.q}</h3>
              <p>{item.a}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="landing-footer">
        <LegalLinks />
        <p className="small muted">Not affiliated with Discord.</p>
      </footer>
    </div>
  );
}

const FAQ = [
  {
    q: 'What is BDFD AI?',
    a: 'A chat for Bot Designer For Discord questions, answered by AI. You can pick which model answers, from a short list of recommended ones or any model on OpenRouter.'
  },
  {
    q: 'Who can use it, and does it cost anything?',
    a: 'Anyone in the BDFD Discord server. Sign in with Discord. It’s free, with a limit that resets every 5 hours and another that resets weekly, so one person can’t use up the budget. All the site gets from Discord is your username and avatar, plus whether you’re in the server.'
  },
  {
    q: 'Is it the same AI as the bot in the BDFD server?',
    a: 'Yes. Mention the bot in a support post and it answers there. Those conversations also show up in your chats here.'
  }
];

function Feature({ title, text }: { title: string; text: string }) {
  return (
    <div className="feature">
      <dt>{title}</dt>
      <dd>{text}</dd>
    </div>
  );
}

function DiscordMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 127.14 96.36" aria-hidden fill="currentColor">
      <path d="M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.6.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53s-5.05 12.69-11.44 12.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53s-5.04 12.69-11.43 12.69Z" />
    </svg>
  );
}
