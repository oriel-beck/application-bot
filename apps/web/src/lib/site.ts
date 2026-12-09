/** Public facts about the site, for metadata, the sitemap and structured data. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://bdfd-ai.com').replace(/\/$/, '');
export const SITE_NAME = 'BDFD AI';
export const SITE_TITLE = 'BDFD AI: AI coding assistant for Bot Designer For Discord';
export const SITE_DESCRIPTION =
  'Ask anything about Bot Designer For Discord (BDFD). Answers come from the BDFD wiki, and BDScript code is checked against the real function list before you see it. Free for members of the BDFD Discord server.';
export const SITE_KEYWORDS = [
  'BDFD',
  'Bot Designer For Discord',
  'BDScript',
  'BDScript 2',
  'BDFD AI',
  'BDFD help',
  'BDFD functions',
  'BDFD wiki',
  'Discord bot maker',
  'Discord bot without coding',
  'AI coding assistant'
];
/** Name of the session cookie the API sets (`apps/api/src/routes/auth.ts`). */
export const SESSION_COOKIE = 'bdfd_session';

/** Invite to the BDFD server, shown to non-members (build-time `NEXT_PUBLIC_DISCORD_INVITE` overrides it). */
export const DISCORD_INVITE =
  process.env.NEXT_PUBLIC_DISCORD_INVITE ||
  'https://discord.gg/bot-designer-for-discord-official-server-566363823137882154';
/** Accent color of the site (the logo's purple), for Discord previews and the manifest. */
export const BRAND_COLOR = '#7c6cf2';
