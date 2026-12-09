import { ImageResponse } from 'next/og';
import { logoVersion } from '@/lib/discord-embed';
import { LogoMark } from '../../opengraph-image';

export const dynamic = 'force-static';
export const dynamicParams = false;

/** Only the current logo's file name exists; old ones 404. */
export function generateStaticParams() {
  return [{ file: `${logoVersion()}.png` }];
}

/**
 * The logo as a PNG for Discord link-preview cards (`lib/discord-embed.ts`). The file name is a
 * version, so Discord fetches it again whenever the logo changes.
 */
export function GET() {
  return new ImageResponse(<LogoMark size={256} />, { width: 256, height: 256 });
}
