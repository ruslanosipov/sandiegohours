import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import {
  getNeighborhoodBySlug,
  getNeighborhoodPath,
  matchesNeighborhood,
} from '@/app/data/neighborhoods';
import { SITE_URL, buildItemListJsonLd, getSiteData } from '@/lib/restaurants';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateStaticParams() {
  const { coveredNeighborhoods } = await getSiteData();
  return coveredNeighborhoods.map((n) => ({ slug: n.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const neighborhood = getNeighborhoodBySlug(slug);
  if (!neighborhood) {
    return { title: 'Neighborhood Not Found' };
  }

  const { happyHourRestaurants } = await getSiteData();
  const count = happyHourRestaurants.filter((r) =>
    matchesNeighborhood(r.neighborhood, r.address, neighborhood.id),
  ).length;

  const title = `${neighborhood.label} Happy Hours (${count} Spots & Deals)`;
  const description = `Find ${count} happy hours in ${neighborhood.label}, San Diego. Check what's active right now, browse the map, and compare cheapest happy hour drink and food specials.`;
  const canonicalPath = getNeighborhoodPath(neighborhood.slug);

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      title: `${title} | San Diego Happy Hours`,
      description,
      url: `${SITE_URL}${canonicalPath}`,
      type: 'website',
      images: [{ url: '/banner.png', alt: `${neighborhood.label} Happy Hours` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${title} | San Diego Happy Hours`,
      description,
      images: ['/banner.png'],
    },
  };
}

export default async function NeighborhoodPage({ params }: PageProps) {
  const { slug } = await params;
  const neighborhood = getNeighborhoodBySlug(slug);
  if (!neighborhood) {
    notFound();
  }

  const {
    initialRestaurants,
    coveredNeighborhoodIds,
    coveredNeighborhoods,
    tierBenchmarks,
  } = await getSiteData();

  const localRestaurants = initialRestaurants.filter((r) =>
    matchesNeighborhood(r.neighborhood, r.address, neighborhood.id),
  );
  const localValueCount = localRestaurants.filter(
    (r) => Boolean(r.value_menu && r.value_menu.key_dishes.length > 0),
  ).length;
  const pageUrl = `${SITE_URL}${getNeighborhoodPath(neighborhood.slug)}`;

  const itemListJsonLd = buildItemListJsonLd(
    localRestaurants,
    `${neighborhood.label} Happy Hours in San Diego`,
    pageUrl,
    50,
  );

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'San Diego Happy Hours',
        item: SITE_URL,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: `${neighborhood.label} Happy Hours`,
        item: pageUrl,
      },
    ],
  };

  return (
    <main className="min-h-screen bg-gray-50/60">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(itemListJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />

      <h1 className="sr-only">
        {neighborhood.label} {localValueCount > 0 ? 'Happy Hours & Value Meals' : 'Happy Hours'}
      </h1>

      <HappyHourFinder
        restaurants={localRestaurants}
        initialNeighborhood={neighborhood.id}
        coveredNeighborhoodIds={coveredNeighborhoodIds}
        neighborhoodLinkMode={true}
        allPlacesCsvUrl="/happy_hours.csv"
        tierBenchmarks={tierBenchmarks}
        initialMode={localValueCount > 0 ? 'value' : 'happy_hour'}
        headerStats={`${localRestaurants.length} spots in ${neighborhood.label}${localValueCount > 0 ? ` · ${localValueCount} value menus` : ''}`}
      />

      {/* Sibling Neighborhood Links */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pb-10">
        <footer className="mt-10 pt-6 border-t border-gray-200">
          <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">
            More San Diego Neighborhood Guides
          </h2>
          <nav aria-label="Other San Diego neighborhoods" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link href="/" className="text-emerald-700 hover:text-emerald-900 hover:underline font-medium">
              All San Diego
            </Link>
            {coveredNeighborhoods
              .filter((n) => n.id !== neighborhood.id)
              .map((n) => (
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
