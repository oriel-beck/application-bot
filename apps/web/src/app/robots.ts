import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** Public pages may be crawled; the signed-in app and the API are private to each user. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/c/', '/code', '/tools', '/admin'] },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL
  };
}
