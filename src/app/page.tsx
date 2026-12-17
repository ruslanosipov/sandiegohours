import HappyHourFinder from './components/HappyHourFinder';
import { SITE_URL, buildItemListJsonLd, getSiteData } from '@/lib/restaurants';

export default async function Home() {
  const {
    happyHourRestaurants,
    initialRestaurants,
    coveredNeighborhoodIds,
    tierBenchmarks,
  } = await getSiteData();

  const websiteJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'San Diego Happy Hours',
    url: SITE_URL,
    description:
      'Map-first directory of the best happy hours and value meals across San Diego neighborhoods, with clear deal verdicts and live-now filtering.',
  };

  const itemListJsonLd = buildItemListJsonLd(
    happyHourRestaurants,
    'San Diego Happy Hours',
    SITE_URL,
    50,
  );

  return (
    <main className="h-[100dvh] w-full overflow-hidden">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListJsonLd) }}
      />

      <h1 className="sr-only">San Diego Happy Hours &amp; Best-Value Meals Map</h1>

      <HappyHourFinder
        restaurants={initialRestaurants}
        coveredNeighborhoodIds={coveredNeighborhoodIds}
        neighborhoodLinkMode={true}
        allPlacesCsvUrl="/happy_hours.csv"
        tierBenchmarks={tierBenchmarks}
      />
    </main>
  );
}
