import { promises as fs } from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { HappyHourPlace, TierBenchmarks, ValueMenuData } from '@/types/happy-hour';
import { hasHappyHour } from '@/lib/happy-hour-utils';
import { DEFAULT_TIER_BENCHMARKS, computeTierBenchmarks } from '@/lib/value-parity';
import {
  COVERAGE_THRESHOLD,
  NEIGHBORHOODS,
  Neighborhood,
  getNeighborhoodId,
  matchesNeighborhood,
} from '@/app/data/neighborhoods';

export const SITE_URL = 'https://sandiegohours.com';

interface ValueMenusFile {
  generated_at?: string;
  neighborhood_benchmarks?: Record<string, TierBenchmarks>;
  venues?: Record<string, ValueMenuData & { place_id?: string; restaurant_name?: string }>;
}

interface MenuDataRow {
  place_id?: string;
  restaurant_name: string;
  cheapest_drink: string;
  cheapest_drink_price: string;
  cheapest_food: string;
  cheapest_food_price: string;
  menu_summary: string;
  menu_url?: string;
}

interface OverrideRow {
  place_id?: string;
  restaurant_name: string;
  happy_hour_times?: string;
  source?: string;
  freshness_date?: string;
}

async function loadOverrides(): Promise<{
  byPlaceId: Map<string, OverrideRow>;
  byName: Map<string, OverrideRow>;
}> {
  const overridesPath = path.join(process.cwd(), 'public', 'manual_overrides.csv');
  const maps = {
    byPlaceId: new Map<string, OverrideRow>(),
    byName: new Map<string, OverrideRow>(),
  };
  try {
    const content = await fs.readFile(overridesPath, 'utf-8');
    const rows = parse(content, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as OverrideRow[];
    for (const r of rows) {
      if (!r.restaurant_name) continue;
      maps.byName.set(r.restaurant_name, r);
      const pid = r.place_id?.trim();
      if (pid) maps.byPlaceId.set(pid, r);
    }
    return maps;
  } catch {
    return maps;
  }
}

export async function getAllRestaurants(): Promise<HappyHourPlace[]> {
  const csvPath = path.join(process.cwd(), 'public', 'happy_hours.csv');
  const fileContent = await fs.readFile(csvPath, 'utf-8');

  const records = parse(fileContent, {
    columns: true,
    skip_empty_lines: true,
  }) as HappyHourPlace[];

  // Apply manual overrides (kept out of upstream CSV so they survive re-fetches)
  const overrides = await loadOverrides();
  for (const restaurant of records) {
    const pid = restaurant.place_id?.trim();
    const override =
      (pid && overrides.byPlaceId.get(pid)) ||
      overrides.byName.get(restaurant.restaurant_name);
    if (override?.happy_hour_times) {
      restaurant.happy_hour_times = override.happy_hour_times;
      restaurant.source = override.source || 'Manual Override';
      if (override.freshness_date) {
        restaurant.freshness_date = override.freshness_date;
      }
    }
  }

  // Assign neighborhoods based on lat/lng
  for (const restaurant of records) {
    const lat = parseFloat(restaurant.latitude ?? '');
    const lng = parseFloat(restaurant.longitude ?? '');
    if (!isNaN(lat) && !isNaN(lng)) {
      restaurant.neighborhood = getNeighborhoodId(lat, lng);
    }
  }

  // Merge menu data
  try {
    const menuCsvPath = path.join(process.cwd(), 'public', 'menu_data.csv');
    const menuContent = await fs.readFile(menuCsvPath, 'utf-8');
    const menuRecords = parse(menuContent, {
      columns: true,
      skip_empty_lines: true,
    }) as MenuDataRow[];

    const menuByPlaceId = new Map<string, MenuDataRow>();
    const menuByName = new Map<string, MenuDataRow>();
    for (const m of menuRecords) {
      menuByName.set(m.restaurant_name, m);
      const mid = m.place_id?.trim();
      if (mid) menuByPlaceId.set(mid, m);
    }

    for (const restaurant of records) {
      const pid = restaurant.place_id?.trim();
      const menu =
        (pid && menuByPlaceId.get(pid)) ||
        menuByName.get(restaurant.restaurant_name);
      if (menu) {
        restaurant.cheapest_drink = menu.cheapest_drink || undefined;
        restaurant.cheapest_drink_price = menu.cheapest_drink_price
          ? parseFloat(menu.cheapest_drink_price)
          : undefined;
        restaurant.cheapest_food = menu.cheapest_food || undefined;
        restaurant.cheapest_food_price = menu.cheapest_food_price
          ? parseFloat(menu.cheapest_food_price)
          : undefined;
        restaurant.menu_summary = menu.menu_summary || undefined;
        restaurant.menu_url = menu.menu_url || undefined;
      }
    }
  } catch (error) {
    console.log('Menu data not loaded yet:', error);
  }

  // Merge full-menu value dining data (public/value_menus.json)
  try {
    const valuePath = path.join(process.cwd(), 'public', 'value_menus.json');
    const valueContent = await fs.readFile(valuePath, 'utf-8');
    const valueJson = JSON.parse(valueContent) as ValueMenusFile;
    const venues = valueJson.venues ?? {};

    const valueByPlaceId = new Map<string, ValueMenuData>();
    const valueByName = new Map<string, ValueMenuData>();
    for (const [key, v] of Object.entries(venues)) {
      if (!v) continue;
      const entry: ValueMenuData = {
        dining_tier: v.dining_tier,
        meal_price_usd: v.meal_price_usd ?? null,
        hh_meal_price_usd: v.hh_meal_price_usd ?? null,
        menu_source_url: v.menu_source_url,
        freshness_date: v.freshness_date,
        key_dishes: Array.isArray(v.key_dishes) ? v.key_dishes : [],
      };
      const pid = (v.place_id || key).trim();
      if (pid) valueByPlaceId.set(pid, entry);
      if (v.restaurant_name) valueByName.set(v.restaurant_name, entry);
    }

    for (const restaurant of records) {
      const pid = restaurant.place_id?.trim();
      const vm =
        (pid && valueByPlaceId.get(pid)) ||
        valueByName.get(restaurant.restaurant_name);
      if (vm) {
        restaurant.value_menu = vm;
      }
    }
  } catch {
    // Optional file before value-menu pass has run
  }

  return records;
}

export function computeCoveredNeighborhoodIds(restaurants: HappyHourPlace[]): string[] {
  return NEIGHBORHOODS.filter((n) => {
    let count = 0;
    for (const r of restaurants) {
      if (matchesNeighborhood(r.neighborhood, r.address, n.id)) {
        count += 1;
        if (count >= COVERAGE_THRESHOLD) return true;
      }
    }
    return false;
  }).map((n) => n.id);
}

export interface SiteData {
  allRestaurants: HappyHourPlace[];
  happyHourRestaurants: HappyHourPlace[];
  initialRestaurants: HappyHourPlace[];
  coveredNeighborhoodIds: string[];
  coveredNeighborhoods: Neighborhood[];
  tierBenchmarks: TierBenchmarks;
  latestFreshnessDate: string | undefined;
}

export async function getSiteData(): Promise<SiteData> {
  const allRestaurants = await getAllRestaurants();
  const happyHourRestaurants = allRestaurants.filter((r) => hasHappyHour(r));
  // Include venues that have either Happy Hour OR parsed Value Meal data in initial payload
  const initialRestaurants = allRestaurants.filter(
    (r) => hasHappyHour(r) || Boolean(r.value_menu && r.value_menu.key_dishes.length > 0),
  );
  const coveredNeighborhoodIds = computeCoveredNeighborhoodIds(allRestaurants);
  const coveredSet = new Set(coveredNeighborhoodIds);
  const coveredNeighborhoods = NEIGHBORHOODS.filter((n) => coveredSet.has(n.id));
  const tierBenchmarks =
    initialRestaurants.length > 0
      ? computeTierBenchmarks(allRestaurants)
      : DEFAULT_TIER_BENCHMARKS;

  let latestFreshnessDate: string | undefined;
  for (const r of allRestaurants) {
    if (r.freshness_date && (!latestFreshnessDate || r.freshness_date > latestFreshnessDate)) {
      latestFreshnessDate = r.freshness_date;
    }
  }

  return {
    allRestaurants,
    happyHourRestaurants,
    initialRestaurants,
    coveredNeighborhoodIds,
    coveredNeighborhoods,
    tierBenchmarks,
    latestFreshnessDate,
  };
}

export function buildItemListJsonLd(
  restaurants: HappyHourPlace[],
  name: string,
  url: string,
  maxItems = 50,
): Record<string, unknown> {
  const items = restaurants.slice(0, maxItems).map((r, idx) => {
    const place: Record<string, unknown> = {
      '@type': 'BarOrPub',
      name: r.restaurant_name,
    };
    if (r.address) {
      place.address = {
        '@type': 'PostalAddress',
        streetAddress: r.address,
        addressLocality: 'San Diego',
        addressRegion: 'CA',
        addressCountry: 'US',
      };
    }
    if (r.latitude && r.longitude) {
      place.geo = {
        '@type': 'GeoCoordinates',
        latitude: parseFloat(r.latitude),
        longitude: parseFloat(r.longitude),
      };
    }
    if (r.website_url) place.url = r.website_url;
    if (r.phone_number) place.telephone = r.phone_number;
    if (r.rating && r.review_count && parseInt(r.review_count, 10) > 0) {
      place.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: parseFloat(r.rating),
        reviewCount: parseInt(r.review_count, 10),
      };
    }
    return {
      '@type': 'ListItem',
      position: idx + 1,
      item: place,
    };
  });

  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url,
    numberOfItems: restaurants.length,
    itemListElement: items,
  };
}
