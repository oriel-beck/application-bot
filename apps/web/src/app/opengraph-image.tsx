import { ImageResponse } from 'next/og';
import { SITE_NAME } from '@/lib/site';

export const alt = 'BDFD AI: AI coding assistant for Bot Designer For Discord';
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
        background: 'linear-gradient(135deg, #16161b 0%, #232038 100%)',
        color: '#f4f3f8',
        fontFamily: 'sans-serif'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '28px' }}>
        <LogoMark size={112} />
        <div style={{ fontSize: 80, fontWeight: 700, letterSpacing: '-0.02em' }}>{SITE_NAME}</div>
      </div>
      <div style={{ marginTop: 48, fontSize: 46, fontWeight: 600, lineHeight: 1.2, maxWidth: 1000 }}>
        Your Bot Designer For Discord coding assistant
      </div>
      <div style={{ marginTop: 24, fontSize: 30, color: '#a9a6bd', lineHeight: 1.35, maxWidth: 1000 }}>
        Answers from the BDFD wiki, with BDScript code checked before you see it.
      </div>
      <div style={{ marginTop: 'auto', fontSize: 28, color: '#7c6cf2', fontWeight: 600 }}>bdfd-ai.com</div>
    </div>,
    size
  );
}

/** The site's icon (`public/icon.svg`) drawn with elements, since the renderer has no SVG text. */
export function LogoMark({ size, rounded = true }: { size: number; rounded?: boolean }) {
  const unit = size / 32;
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: rounded ? 8 * unit : 0,
        background: '#7c6cf2',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <div
        style={{
          width: 18 * unit,
          height: 12 * unit,
          marginTop: -1 * unit,
          borderRadius: 2 * unit,
          background: '#fff',
          color: '#7c6cf2',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10 * unit,
          fontWeight: 700,
          fontFamily: 'monospace'
        }}
      >
        $
      </div>
    </div>
  );
}
