import { BRAND_COLOR, DISCORD_INVITE, SITE_URL } from '@/lib/site';

export const dynamic = 'force-static';

/** Discord's link button (the only button style a component embed allows). */
const linkButton = (label: string, url: string) => ({ type: 2, style: 5, label, url });

/**
 * Discord component embed for links to the site: a Components V2 layout Discord shows instead of
 * the Open Graph preview (https://docs.discord.com/developers/link-previews/component-embeds).
 * Linked from the pages with `<link rel="discord:component-embed">` (`(app)/layout.tsx`). Limits:
 * one top-level Container (type 17), 3,000 bytes, 40 components, buttons only `style: 5` with no
 * other keys (an invalid payload shows no preview at all). The Open Graph tags stay as fallback.
 */
export const DISCORD_EMBED = {
  component: {
    type: 17,
    accent_color: parseInt(BRAND_COLOR.slice(1), 16),
    components: [
      {
        type: 9,
        components: [
          {
            type: 10,
            content:
              '## BDFD AI\nYour **Bot Designer For Discord** coding assistant. Answers come from the BDFD wiki, and BDScript code is checked before you see it.'
          }
        ],
        accessory: { type: 11, media: { url: `${SITE_URL}/logo.png` }, description: 'BDFD AI logo' }
      },
      { type: 14, divider: true, spacing: 1 },
      {
        type: 10,
        content: [
          '- **Checked code:** every BDScript block is validated and repaired before it reaches you',
          '- **Your chats, saved:** including the bot’s answers in your support posts',
          '- **Saved code** with versions, a code checker and a simulator'
        ].join('\n')
      },
      {
        type: 1,
        components: [
          linkButton('Open BDFD AI', `${SITE_URL}/`),
          ...(DISCORD_INVITE ? [linkButton('Join the BDFD server', DISCORD_INVITE)] : [])
        ]
      },
      { type: 10, content: '-# Free for members of the BDFD Discord server · Not affiliated with Discord' }
    ]
  }
};

export function GET() {
  return Response.json(DISCORD_EMBED, {
    headers: { 'Content-Type': 'application/vnd.discord.component-embed+json' }
  });
}
