import { COMPONENT_EMBEDS, EMBED_PAGES, type EmbedPage } from '@/lib/discord-embed';

export const dynamicParams = false;

export function generateStaticParams() {
  return EMBED_PAGES.map((page) => ({ page }));
}

/** A page's Discord link-preview card (`lib/discord-embed.ts`). */
export async function GET(_request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  return Response.json(COMPONENT_EMBEDS[page as EmbedPage], {
    headers: { 'Content-Type': 'application/vnd.discord.component-embed+json' }
  });
}
