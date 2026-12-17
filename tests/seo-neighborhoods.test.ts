import { describe, it, expect } from 'vitest';
import {
  NEIGHBORHOODS,
  COVERAGE_THRESHOLD,
  getNeighborhoodBySlug,
  getNeighborhoodId,
  getNeighborhoodPath,
} from '../src/app/data/neighborhoods';
import {
  buildItemListJsonLd,
  computeCoveredNeighborhoodIds,
  SITE_URL,
} from '../src/lib/restaurants';
import { HappyHourPlace } from '../src/types/happy-hour';

function makePlace(overrides: Partial<HappyHourPlace> = {}): HappyHourPlace {
  return {
    restaurant_name: 'Test Bar',
    address: '3000 University Ave, San Diego, CA 92104',
    phone_number: '(619) 555-0100',
    website_url: 'https://example.com',
    happy_hour_times: 'Monday: 3:00 PM - 6:00 PM',
    regular_hours: 'Monday: 11:00 AM - 10:00 PM',
    rating: '4.6',
    review_count: '210',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website (AI parsed)',
    freshness_date: '2026-11-23',
    latitude: '32.748',
    longitude: '-117.129',
    neighborhood: 'north_park',
    ...overrides,
  };
}

describe('Neighborhood slugs & SEO helpers', () => {
  it('assigns unique hyphenated slugs to every neighborhood', () => {
    const slugs = NEIGHBORHOODS.map((n) => n.slug);
    expect(new Set(slugs).size).toBe(NEIGHBORHOODS.length);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z-]+$/);
    }
  });

  it('resolves neighborhoods by slug and builds canonical paths', () => {
    const np = getNeighborhoodBySlug('north-park');
    expect(np?.id).toBe('north_park');
    expect(np?.label).toBe('North Park');
    expect(getNeighborhoodPath('north_park')).toBe('/happy-hours/north-park');
    expect(getNeighborhoodPath('little-italy')).toBe('/happy-hours/little-italy');
    expect(getNeighborhoodBySlug('kensington-talmadge')?.id).toBe('kensington_talmadge');
    expect(getNeighborhoodBySlug('little-saigon')?.id).toBe('little_saigon');
    expect(getNeighborhoodBySlug('university-heights')?.id).toBe('university_heights');
    expect(getNeighborhoodBySlug('bankers-hill')?.id).toBe('bankers_hill');
  });

  it('covers key San Diego proper corridors with no dead-zone gaps', () => {
    expect(getNeighborhoodId(32.758, -117.141)).toBe('university_heights'); // Park Blvd between Hillcrest & North Park
    expect(getNeighborhoodId(32.732, -117.160)).toBe('bankers_hill');       // 5th Ave north of Little Italy
    expect(getNeighborhoodId(32.763, -117.095)).toBe('kensington_talmadge'); // Adams Ave / El Cajon Blvd Talmadge
    expect(getNeighborhoodId(32.748, -117.095)).toBe('little_saigon');      // El Cajon Blvd Little Saigon / City Heights
    expect(getNeighborhoodId(32.825, -117.155)).toBe('convoy');             // Convoy St Kearny Mesa
    // 30th St & Upas corridor (Dunedin, Underbelly North Park, Smoking Goat) belongs to North Park
    expect(getNeighborhoodId(32.742335, -117.129861)).toBe('north_park');
    expect(getNeighborhoodId(32.74126, -117.12995)).toBe('north_park');
    // West North Park (University Ave & El Cajon Blvd west of Texas St: Louisiana Purchase, Pomegranate/Gilly's)
    expect(getNeighborhoodId(32.74830, -117.13980)).toBe('north_park');
    expect(getNeighborhoodId(32.75552, -117.13985)).toBe('north_park');
    // Fern St / Juniper St remains South Park
    expect(getNeighborhoodId(32.728, -117.130)).toBe('south_park');
    // Grantville / Mission Gorge (San Diego Brewing Co, McGregor's) falls in Mission Valley without stealing Talmadge
    expect(getNeighborhoodId(32.79227, -117.09897)).toBe('mission_valley');
  });

  it('computes covered neighborhoods using COVERAGE_THRESHOLD', () => {
    const places = [
      ...Array.from({ length: COVERAGE_THRESHOLD }, () => makePlace({ neighborhood: 'north_park' })),
      ...Array.from({ length: COVERAGE_THRESHOLD - 1 }, () => makePlace({ neighborhood: 'la_jolla' })),
    ];
    expect(computeCoveredNeighborhoodIds(places)).toEqual(['north_park']);
  });

  it('builds valid Schema.org ItemList JSON-LD with BarOrPub entries', () => {
    const ld = buildItemListJsonLd(
      [makePlace()],
      'North Park Happy Hours',
      `${SITE_URL}/happy-hours/north-park`,
    );
    expect(ld['@type']).toBe('ItemList');
    expect(ld.numberOfItems).toBe(1);
    const items = ld.itemListElement as Array<{ position: number; item: Record<string, unknown> }>;
    expect(items).toHaveLength(1);
    expect(items[0].position).toBe(1);
    expect(items[0].item['@type']).toBe('BarOrPub');
    expect(items[0].item.name).toBe('Test Bar');
    expect(items[0].item.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.6,
      reviewCount: 210,
    });
  });
});
