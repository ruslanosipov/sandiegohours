import Link from 'next/link';
import HappyHourFinder from './components/HappyHourFinder';
import { getNeighborhoodPath } from './data/neighborhoods';
import { SITE_URL, buildItemListJsonLd, getSiteData } from '@/lib/restaurants';

export default async function Home() {
  const {
    happyHourRestaurants,
    initialRestaurants,
    coveredNeighborhoodIds,
    coveredNeighborhoods,
    tierBenchmarks,
  } = await getSiteData();

  const valueCount = initialRestaurants.filter(
    (r) => Boolean(r.value_menu && r.value_menu.key_dishes.length > 0),
  ).length;

  const websiteJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'San Diego Happy Hours',
    url: SITE_URL,
    description:
      'Live directory and map of happy hours across San Diego neighborhoods, with active-now filtering and drink/food deals.',
  };

  const itemListJsonLd = buildItemListJsonLd(
    happyHourRestaurants,
    'San Diego Happy Hours',
    SITE_URL,
    50,
  );

  return (
    <main className="min-h-screen bg-gray-50/60">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListJsonLd) }}
      />

      <h1 className="sr-only">San Diego Happy Hours &amp; Best-Value Meals</h1>

      <HappyHourFinder
        restaurants={initialRestaurants}
        coveredNeighborhoodIds={coveredNeighborhoodIds}
        allPlacesCsvUrl="/happy_hours.csv"
        tierBenchmarks={tierBenchmarks}
        initialMode={valueCount > 0 ? 'value' : 'happy_hour'}
        headerStats={`${happyHourRestaurants.length} happy hours · ${valueCount} value menus`}
      />

      {/* Crawlable Neighborhood Directory Footer */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-10">
        <footer className="mt-10 pt-6 border-t border-gray-200">
          <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">
            Browse Happy Hours &amp; Value Meals by San Diego Neighborhood
          </h2>
          <nav aria-label="San Diego neighborhoods" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {coveredNeighborhoods.map((n) => (
              <Link
                key={n.id}
                href={getNeighborhoodPath(n.id)}
                className="text-emerald-700 hover:text-emerald-900 hover:underline"
              >
                {n.label}
              </Link>
            ))}
          </nav>
        </footer>
      </div>
    </main>
  );
}
