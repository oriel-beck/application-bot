'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { post } from '@/lib/api';
import type { Me } from '@/lib/types';
import { Logo } from './icons';

const LOGIN_ERRORS: Record<string, string> = {
  not_member: 'Only members of the BDFD Discord server can use this site. Join the server, then sign in again.',
  blocked_user: 'Your access to this site was removed.',
  blocked_role: 'One of your roles in the BDFD server does not have access to this site.',
  no_allowed_role: 'This site is currently limited to members with certain roles in the BDFD server.',
  state: 'The sign-in expired or was started in another tab. Please try again.',
  discord: 'Discord did not complete the sign-in. Please try again.',
  cancelled: 'The sign-in was cancelled.'
};

/** Invite to the BDFD server, shown to non-members (build-time `NEXT_PUBLIC_DISCORD_INVITE` overrides it). */
export const DISCORD_INVITE =
  process.env.NEXT_PUBLIC_DISCORD_INVITE ||
  'https://discord.gg/bot-designer-for-discord-official-server-566363823137882154';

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
      setLoginError({ code: error, message: LOGIN_ERRORS[error] ?? 'The sign-in failed. Please try again.' });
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
        <h1>
          Your BDFD coding assistant,
          <br />
          right in the browser.
        </h1>
        <p className="lead">
          Ask anything about Bot Designer For Discord. Answers are grounded in the BDFD wiki, and BDScript code is
          checked against the real function list before you see it.
        </p>
        {loginError && <div className="notice error">{loginError.message}</div>}
        {loginError?.code === 'not_member' && DISCORD_INVITE && (
          <a className="btn large" href={DISCORD_INVITE} target="_blank" rel="noreferrer">
            Join the BDFD server
          </a>
        )}
        <a className="btn primary large discord" href="/api/auth/login">
          <DiscordMark /> Sign in with Discord
        </a>
        <p className="muted small">Free for members of the BDFD Discord server.</p>
        <h2 className="sr-only">Features</h2>
        <div className="features">
          <Feature
            title="Checked code"
            text="Every BDScript snippet is validated and repaired before it reaches you."
          />
          <Feature
            title="Your chats, saved"
            text="Chats save automatically, and your support-post answers from Discord show up here too."
          />
          <Feature title="Saved code" text="Keep the code you like, with a version for every change." />
          <Feature
            title="Try it out"
            text="Check code for errors or run it in the simulator to see what your bot would reply."
          />
        </div>
        <section className="faq" aria-labelledby="faq-title">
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
    a: 'An AI assistant for Bot Designer For Discord (BDFD). Ask how to build a command, what a BDScript function does or why your code doesn’t work. Answers are based on the BDFD wiki and the official function list, and link the wiki pages they used.'
  },
  {
    q: 'How is the code checked?',
    a: 'Every BDScript block in an answer is parsed and checked against the real BDFD function list: function names, arguments and brackets. Problems go back to the AI to fix before you see the answer. You can also check your own code, or run it in the simulator to see what your bot would reply.'
  },
  {
    q: 'Who can use it, and does it cost anything?',
    a: 'Anyone in the BDFD Discord server: sign in with Discord. It’s free, with a usage limit every few hours and every week so everyone gets a fair share. The site only reads your Discord username and avatar, and checks that you are in the server.'
  },
  {
    q: 'Is it the same AI as the bot in the BDFD server?',
    a: 'Yes. Mention the bot in a support post to get an answer there; those answers show up in your chats here, where you can continue them.'
  }
];

function Feature({ title, text }: { title: string; text: string }) {
  return (
    <div className="feature">
      <h3>{title}</h3>
      <p>{text}</p>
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
