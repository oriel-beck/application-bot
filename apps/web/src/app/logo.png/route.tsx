import { ImageResponse } from 'next/og';
import { LogoMark } from '../opengraph-image';

export const dynamic = 'force-static';

/** The logo as a PNG at a fixed URL. Discord cards use the versioned `/logo/<hash>.png` instead (`lib/discord-embed.ts`). */
export function GET() {
  return new ImageResponse(<LogoMark size={256} />, { width: 256, height: 256 });
}
