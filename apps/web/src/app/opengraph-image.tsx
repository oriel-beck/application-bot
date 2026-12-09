import { ImageResponse } from 'next/og';
import { LOGO_BRACKETS, LOGO_BRACKET_WIDTH, LOGO_GRADIENT, LOGO_SPARK } from '@/lib/logo';
import { SITE_NAME } from '@/lib/site';

export const alt = 'BDFD AI: ask anything about Bot Designer For Discord';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The preview image for links to the site (Discord, X, search results). */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '80px',
        background: '#16161b',
        color: '#f4f3f8',
        fontFamily: 'sans-serif'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '28px' }}>
        <LogoMark size={112} />
        <div style={{ fontSize: 80, fontWeight: 700, letterSpacing: '-0.02em' }}>{SITE_NAME}</div>
      </div>
      <div style={{ marginTop: 48, fontSize: 46, fontWeight: 600, lineHeight: 1.2, maxWidth: 1000 }}>
        Stuck on a BDFD command? Ask here.
      </div>
      <div style={{ marginTop: 24, fontSize: 30, color: '#a9a6bd', lineHeight: 1.35, maxWidth: 1000 }}>
        Answers based on the BDFD wiki, with code for your bot.
      </div>
      <div style={{ marginTop: 'auto', fontSize: 28, color: '#a9a6bd', fontWeight: 500 }}>bdfd-ai.com</div>
    </div>,
    size
  );
}

/** The site's mark (`lib/logo.ts`) for generated PNGs. */
export function LogoMark({ size, rounded = true }: { size: number; rounded?: boolean }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        display: 'flex',
        borderRadius: rounded ? size / 4 : 0,
        backgroundImage: `linear-gradient(135deg, ${LOGO_GRADIENT.from}, ${LOGO_GRADIENT.to})`
      }}
    >
      <svg width={size} height={size} viewBox="0 0 32 32">
        <path
          d={LOGO_BRACKETS}
          fill="none"
          stroke="#fff"
          strokeWidth={LOGO_BRACKET_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d={LOGO_SPARK} fill="#fff" />
      </svg>
    </div>
  );
}
