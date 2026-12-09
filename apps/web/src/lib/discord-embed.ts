import { BRAND_COLOR, DISCORD_INVITE, SITE_URL } from './site';
import { LOGO_BRACKETS, LOGO_BRACKET_WIDTH, LOGO_GRADIENT, LOGO_SPARK } from './logo';

/**
 * Discord component embeds: custom link previews built from Components V2
 * (https://docs.discord.com/developers/link-previews/component-embeds). A page links its card with
 * `<link rel="discord:component-embed">` (`EmbedLink`); `app/discord-embed/[page]/route.ts` serves
 * it. Limits: one top-level Container (type 17), 3,000 bytes, 40 components, buttons only link style
 * (5) with no other keys. An invalid card shows no preview at all (`discord-embed.test.ts` checks).
 * The Open Graph tags stay as the fallback.
 */
export interface DiscordComponent {
  type: number;
  [key: string]: unknown;
}

export interface ComponentEmbed {
  component: DiscordComponent;
}

const text = (content: string): DiscordComponent => ({ type: 10, content });
const divider: DiscordComponent = { type: 14, divider: true, spacing: 1 };
const linkButton = (label: string, url: string): DiscordComponent => ({ type: 2, style: 5, label, url });
const buttons = (...items: DiscordComponent[]): DiscordComponent => ({ type: 1, components: items });
/**
 * Discord caches card images by URL, so a new logo at the same URL never shows up. The file name is
 * a hash of the logo's shapes and colors: it changes whenever `lib/logo.ts` does
 * (served by `app/logo/[file]/route.tsx`).
 */
export function logoVersion(): string {
  const source = JSON.stringify([LOGO_GRADIENT, LOGO_BRACKETS, LOGO_BRACKET_WIDTH, LOGO_SPARK]);
  let hash = 5381;
  for (let i = 0; i < source.length; i++) hash = ((hash * 33) ^ source.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}
export const LOGO_URL = `${SITE_URL}/logo/${logoVersion()}.png`;
const LOGO = { type: 11, media: { url: LOGO_URL }, description: 'BDFD AI logo' };
const FOOTER = text('-# Free for members of the BDFD Discord server');

function card(heading: string, body: string, rest: DiscordComponent[]): ComponentEmbed {
  return {
    component: {
      type: 17,
      accent_color: parseInt(BRAND_COLOR.slice(1), 16),
      components: [{ type: 9, components: [text(`## ${heading}\n${body}`)], accessory: LOGO }, divider, ...rest, FOOTER]
    }
  };
}

const openSite = linkButton('Open BDFD AI', `${SITE_URL}/`);

export const COMPONENT_EMBEDS = {
  home: card('BDFD AI', 'Stuck on a **Bot Designer For Discord** command? Ask here.', [
    text(
      [
        '- Answers are based on the BDFD wiki and link the pages they used',
        '- Check and simulate your own BDScript',
        '- Chats and saved code are still there next time'
      ].join('\n')
    ),
    buttons(openSite, ...(DISCORD_INVITE ? [linkButton('Join the BDFD server', DISCORD_INVITE)] : []))
  ]),
  privacy: card('Privacy Policy', 'What BDFD AI collects, why, how long it is kept and how to delete it.', [
    text(
      [
        '- **Sign-in:** your Discord ID, username and avatar (scope `identify`), and a check that you are in the BDFD server',
        '- **Your chats and saved code:** kept until you delete them; admins can’t read them, except answers you rate',
        '- **AI:** questions go to the model you pick through OpenRouter; no ads, no selling, no training on your chats',
        '- **Deletion:** delete chats and code yourself, or ask the operator to delete your account'
      ].join('\n')
    ),
    buttons(linkButton('Read the Privacy Policy', `${SITE_URL}/privacy`), openSite)
  ]),
  terms: card('Terms of Service', 'The rules for using BDFD AI.', [
    text(
      [
        '- **Who can use it:** members of the BDFD Discord server',
        '- **Fair use:** usage limits per 5 hours and per week; no getting around limits, bans or rules',
        '- **AI answers** can be wrong and aren’t official BDFD support: test code before you rely on it',
        '- **Your content** stays yours'
      ].join('\n')
    ),
    buttons(linkButton('Read the Terms', `${SITE_URL}/terms`), openSite)
  ])
} satisfies Record<string, ComponentEmbed>;

export type EmbedPage = keyof typeof COMPONENT_EMBEDS;
export const EMBED_PAGES = Object.keys(COMPONENT_EMBEDS) as EmbedPage[];

/** Where Discord fetches a page's card. Absolute, as Discord requires. */
export const embedUrl = (page: EmbedPage) => `${SITE_URL}/discord-embed/${page}`;
