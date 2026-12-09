import { ImageResponse } from 'next/og';
import { LogoMark } from './opengraph-image';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** PNG icon for iOS home screens and the web app manifest (the SVG icon covers browsers). iOS rounds the corners itself. */
export default function AppleIcon() {
  return new ImageResponse(<LogoMark size={180} rounded={false} />, size);
}
