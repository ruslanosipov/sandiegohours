export interface Neighborhood {
  id: string;
  slug: string;
  label: string;
  south: number;
  west: number;
  north: number;
  east: number;
}

export const COVERAGE_THRESHOLD = 40;

export const NEIGHBORHOODS: Neighborhood[] = [
  { id: 'north_park', slug: 'north-park', label: 'North Park', south: 32.745, west: -117.135, north: 32.755, east: -117.115 },
  { id: 'south_park', slug: 'south-park', label: 'South Park', south: 32.715, west: -117.142, north: 32.745, east: -117.115 },
  { id: 'normal_heights', slug: 'normal-heights', label: 'Normal Heights', south: 32.755, west: -117.135, north: 32.775, east: -117.110 },
  { id: 'hillcrest', slug: 'hillcrest', label: 'Hillcrest', south: 32.735, west: -117.170, north: 32.760, east: -117.145 },
  { id: 'university_heights', slug: 'university-heights', label: 'University Heights', south: 32.752, west: -117.150, north: 32.768, east: -117.133 },
  { id: 'little_italy', slug: 'little-italy', label: 'Little Italy', south: 32.715, west: -117.170, north: 32.730, east: -117.155 },
  { id: 'bankers_hill', slug: 'bankers-hill', label: 'Bankers Hill', south: 32.725, west: -117.172, north: 32.743, east: -117.152 },
  { id: 'gaslamp', slug: 'gaslamp', label: 'Gaslamp', south: 32.705, west: -117.165, north: 32.720, east: -117.155 },
  { id: 'downtown', slug: 'downtown', label: 'Downtown', south: 32.702, west: -117.175, north: 32.728, east: -117.142 },
  { id: 'kensington_talmadge', slug: 'kensington-talmadge', label: 'Kensington / Talmadge', south: 32.755, west: -117.112, north: 32.778, east: -117.075 },
  { id: 'little_saigon', slug: 'little-saigon', label: 'Little Saigon / City Heights', south: 32.735, west: -117.115, north: 32.756, east: -117.075 },
  { id: 'pacific_beach', slug: 'pacific-beach', label: 'Pacific Beach', south: 32.785, west: -117.260, north: 32.805, east: -117.230 },
  { id: 'ocean_beach', slug: 'ocean-beach', label: 'Ocean Beach', south: 32.735, west: -117.260, north: 32.755, east: -117.235 },
  { id: 'mission_valley', slug: 'mission-valley', label: 'Mission Valley', south: 32.755, west: -117.200, north: 32.782, east: -117.130 },
  { id: 'clairemont', slug: 'clairemont', label: 'Clairemont', south: 32.785, west: -117.225, north: 32.835, east: -117.165 },
  { id: 'convoy', slug: 'convoy', label: 'Convoy', south: 32.805, west: -117.165, north: 32.845, east: -117.125 },
  { id: 'la_jolla', slug: 'la-jolla', label: 'La Jolla', south: 32.830, west: -117.280, north: 32.860, east: -117.240 },
  { id: 'utc', slug: 'utc', label: 'UTC', south: 32.860, west: -117.240, north: 32.880, east: -117.220 },
];

export function getNeighborhoodId(lat: number, lng: number): string | undefined {
  for (const n of NEIGHBORHOODS) {
    if (lat >= n.south && lat <= n.north && lng >= n.west && lng <= n.east) {
      return n.id;
    }
  }
  return undefined;
}

export function getNeighborhoodLabel(id: string): string {
  return NEIGHBORHOODS.find((n) => n.id === id)?.label ?? id;
}

export function getNeighborhoodBySlug(slug: string): Neighborhood | undefined {
  return NEIGHBORHOODS.find((n) => n.slug === slug);
}

export function getNeighborhoodById(id: string): Neighborhood | undefined {
  return NEIGHBORHOODS.find((n) => n.id === id);
}

export function getNeighborhoodPath(idOrSlug: string): string {
  const n = NEIGHBORHOODS.find((item) => item.id === idOrSlug || item.slug === idOrSlug);
  return `/happy-hours/${n ? n.slug : idOrSlug}`;
}

const DOWNTOWN_SUB_IDS = new Set(['downtown', 'gaslamp', 'little_italy']);

/**
 * Check if a restaurant belongs to the selected neighborhood filter.
 * Selecting 'downtown' encompasses all 92101 sub-areas (Downtown, Gaslamp, Little Italy).
 */
export function matchesNeighborhood(
  neighborhood: string | undefined,
  address: string | undefined,
  selectedId: string | undefined,
): boolean {
  if (!selectedId) return true;
  if (neighborhood === selectedId) return true;
  if (selectedId === 'downtown') {
    if (neighborhood && DOWNTOWN_SUB_IDS.has(neighborhood)) return true;
    if (address && address.includes('92101')) return true;
  }
  return false;
}
