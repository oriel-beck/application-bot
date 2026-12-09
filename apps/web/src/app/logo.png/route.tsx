import { ImageResponse } from 'next/og';
import { LogoMark } from '../opengraph-image';

export const dynamic = 'force-static';

/** The logo as a PNG with a file extension, for Discord link-preview cards (`lib/discord-embed.ts`). */
export function GET() {
  return new ImageResponse(<LogoMark size={256} />, { width: 256, height: 256 });
}
