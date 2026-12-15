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
    <main className="min-h-screen bg-white">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListJsonLd) }}
      />

      {/* Banner */}
      <div className="bg-white pt-3 pb-2 md:pt-8 md:pb-6">
        <div className="max-w-6xl mx-auto px-4 flex flex-col items-center text-center">
          <img
            src="/banner.png"
            alt="San Diego Happy Hours"
            className="w-full max-w-[260px] sm:max-w-2xl h-auto"
          />
          <div className="flex items-center justify-center gap-2 mt-1.5 sm:mt-3">
            <h1 className="font-montserrat text-xl md:text-3xl font-bold text-gray-900">
              San Diego Hours
            </h1>
            <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
              + Value Meals
            </span>
          </div>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5 sm:mt-1">
            {happyHourRestaurants.length} happy hours
            {valueCount > 0 ? ` · ${valueCount} menu-parsed value meals` : ''} across {coveredNeighborhoods.length} San Diego neighborhoods
          </p>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 pb-12">
        <HappyHourFinder
          restaurants={initialRestaurants}
          coveredNeighborhoodIds={coveredNeighborhoodIds}
          allPlacesCsvUrl="/happy_hours.csv"
          tierBenchmarks={tierBenchmarks}
          initialMode={valueCount > 0 ? 'value' : 'happy_hour'}
        />

        {/* Crawlable Neighborhood Directory Footer */}
        <footer className="mt-14 pt-8 border-t border-gray-200">
          <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">
            Browse Happy Hours by San Diego Neighborhood
          </h2>
          <nav aria-label="San Diego neighborhoods" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {coveredNeighborhoods.map((n) => (
              <Link
                key={n.id}
                href={getNeighborhoodPath(n.id)}
                className="text-emerald-700 hover:text-emerald-900 hover:underline"
              >
                {n.label} Happy Hours
              </Link>
            ))}
          </nav>
        </footer>
      </div>
    </main>
  );
}
