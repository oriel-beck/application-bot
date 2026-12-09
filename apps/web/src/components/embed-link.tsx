import { embedUrl, type EmbedPage } from '@/lib/discord-embed';

/** Links the page's Discord link-preview card. React moves the `<link>` into `<head>`, where Discord reads it. */
export function EmbedLink({ page }: { page: EmbedPage }) {
  return <link rel="discord:component-embed" type="application/json" href={embedUrl(page)} />;
}
