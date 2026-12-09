import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** The public pages. `lastModified` of the legal pages is their "last updated" date. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/privacy`, lastModified: '2026-12-09', changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/terms`, lastModified: '2026-12-08', changeFrequency: 'yearly', priority: 0.3 }
  ];
}
