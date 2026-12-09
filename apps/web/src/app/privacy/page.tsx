import type { Metadata } from 'next';
import { CONTACT_DISCORD_ID, LegalPage } from '@/components/legal';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'What BDFD AI collects when you sign in with Discord and chat, why, how long it is kept and how to delete it.',
  alternates: { canonical: '/privacy' },
  openGraph: { url: '/privacy' }
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" embed="privacy" updated="December 9, 2026">
      <p>
        This policy explains what the BDFD AI website (“the site”) collects, why, where it is stored and what you can do
        about it. The site is a web version of the BDFD AI assistant of the Application Bot, for members of the Bot
        Designer for Discord (BDFD) Discord server. The bot has its own{' '}
        <a href="https://oriel-beck.github.io/application-bot/legal/privacy-policy.html">privacy policy</a>.
      </p>

      <h2>1. What we collect</h2>
      <ul>
        <li>
          <strong>Your Discord account</strong>: when you sign in with Discord (scope <code>identify</code> only), your
          user ID, username, display name and avatar. We never see your email or password.
        </li>
        <li>
          <strong>Server membership</strong>: the bot checks that you are a member of the BDFD server and reads your
          roles there, to decide whether you can use the site and what your limits are. This is re-checked every few
          minutes and not stored beyond a short cache.
        </li>
        <li>
          <strong>Your chats</strong>: the questions you ask, the answers, the model used, and the wiki pages the answer
          was based on.
        </li>
        <li>
          <strong>Answers from Discord</strong>: when the bot answers you (a mention or a reply) in a support post,
          international support post or ticket, the question, answer and post title are logged so they appear in your
          chats on the site. If you open a post, every answer in it appears in your chats, including questions others
          asked there (with their display name). Logged answers you never open on the site are deleted after 30 days.
        </li>
        <li>
          <strong>Saved code</strong>: code you choose to save, with each version.
        </li>
        <li>
          <strong>Answer ratings</strong>: when you rate an answer (thumbs up or down), a copy of that answer, your
          question (with any saved code you attached to it), the model, and the reasons and comment you give.
        </li>
        <li>
          <strong>Usage</strong>: for each answer, the cost, token counts, model and time, to apply usage limits.
        </li>
        <li>
          <strong>Code you check or simulate</strong> is processed to give you the result and is not stored.
        </li>
        <li>
          <strong>Cookies</strong>: one sign-in cookie (a random token; we store only its hash) and a short-lived cookie
          that protects the Discord sign-in. No analytics, advertising or tracking cookies.
        </li>
        <li>
          <strong>Admin records</strong>: if an admin changes your access, limits or premium status, the change, its
          reason and who made it are recorded.
        </li>
      </ul>

      <h2>2. How we use it</h2>
      <ul>
        <li>To sign you in, decide your access and apply usage limits.</li>
        <li>To answer your questions and keep your chats and saved code.</li>
        <li>To prevent abuse, keep costs under control and fix problems.</li>
      </ul>
      <p>
        We do not sell your data, show ads, or use your chats to train models. Site admins can see your account, access
        rules and usage (costs and models), but <strong>not</strong> the content of your chats or saved code. The one
        exception is answers you rate: admins who review ratings can read the rated answer and its question, to improve
        the AI.
      </p>

      <h2>3. Third parties</h2>
      <ul>
        <li>
          <strong>Discord</strong>: sign-in, and the membership and role checks.
        </li>
        <li>
          <strong>OpenRouter</strong> and the AI model provider you pick through it: your question, the earlier messages
          of the chat and relevant BDFD documentation are sent to generate each answer, and your question is sent
          through OpenRouter to an OpenAI embedding model to search the BDFD documentation. Providers process this under
          their own terms; the site does not offer free models whose providers may train on prompts.
        </li>
        <li>
          <strong>Hosting</strong>: the site, its database and caches run on a virtual private server operated for the
          operator.
        </li>
      </ul>

      <h2>4. Retention</h2>
      <ul>
        <li>Chats and saved code: until you delete them. Deleting a chat deletes its messages.</li>
        <li>
          Answer ratings: 180 days after you last change them. Removing a rating (click the thumb again) deletes its
          copy; deleting the chat does not, so remove ratings first if you want them gone.
        </li>
        <li>Usage records and admin records: kept to run limits and for accountability.</li>
        <li>Sign-in sessions: 30 days, or until you sign out.</li>
        <li>Answers logged from Discord and never opened on the site: 30 days.</li>
      </ul>

      <h2>5. Your choices</h2>
      <p>
        You can delete any chat or saved code yourself. To get a copy of your data or have your account and everything
        in it deleted, contact the operator on Discord (<code>{CONTACT_DISCORD_ID}</code>) or ask BDFD server staff to
        pass it on. We may need to confirm the Discord account is yours.
      </p>
      <p>Do not put secrets (bot tokens, passwords, API keys) in your questions or saved code.</p>

      <h2>6. Security</h2>
      <p>
        Access to the servers is limited to the operator; the site is served only over HTTPS and its sign-in cookie
        cannot be read by scripts. No system is perfectly secure.
      </p>

      <h2>7. Children and international users</h2>
      <p>
        The site is for people allowed to use Discord under Discord&apos;s terms. Data may be processed in countries
        other than yours.
      </p>

      <h2>8. Changes</h2>
      <p>
        We may update this policy; the date above changes when we do, and important changes may be announced in the BDFD
        server.
      </p>
    </LegalPage>
  );
}
