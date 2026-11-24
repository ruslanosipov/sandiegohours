import type { MetadataRoute } from 'next';
import { getNeighborhoodPath } from './data/neighborhoods';
import { SITE_URL, getSiteData } from '@/lib/restaurants';

export const dynamic = 'force-static';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { coveredNeighborhoods, latestFreshnessDate } = await getSiteData();
  const lastModified = latestFreshnessDate ? new Date(latestFreshnessDate) : new Date();

  return [
    {
      url: SITE_URL,
      lastModified,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    ...coveredNeighborhoods.map((n) => ({
      url: `${SITE_URL}${getNeighborhoodPath(n.slug)}`,
      lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ];
}
