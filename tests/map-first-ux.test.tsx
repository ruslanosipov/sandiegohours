import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';
import { clearMockState, mockMarkers } from './__mocks__/leaflet';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const FIXTURE_PLACES: HappyHourPlace[] = [
  {
    place_id: 'coin-op',
    restaurant_name: 'Coin-Op Game Room',
    address: '789 Sixth Ave, San Diego, CA 92101',
    phone_number: '(619) 546-6441',
    website_url: 'https://coinopsd.com',
    google_maps_url: 'https://maps.google.com/?q=Coin-Op',
    happy_hour_times: 'Thursday: 4:00 PM - 7:00 PM',
    regular_hours: 'Thursday: 2:00 PM - 2:00 AM',
    rating: '4.5',
    review_count: '1581',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website (AI parsed)',
    freshness_date: '2026-12-15',
    latitude: '32.7135',
    longitude: '-117.1592',
    neighborhood: 'gaslamp',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 18,
      hh_meal_price_usd: 10,
      key_dishes: [
        { name: 'Cheese Slices', price: 2, window: 'happy_hour' },
        { name: 'Pepperoni Slices', price: 3, window: 'happy_hour' },
      ],
    },
  },
  {
    place_id: 'nunus',
    restaurant_name: "Nunu's Tavern",
    address: '3537 Fifth Ave, San Diego, CA 92103',
    phone_number: '(619) 295-2878',
    website_url: 'https://nunustavern.com',
    happy_hour_times: '',
    regular_hours: 'Thursday: 11:00 AM - 2:00 AM',
    rating: '4.5',
    review_count: '450',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.7420',
    longitude: '-117.1600',
    neighborhood: 'hillcrest',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 9.5,
      key_dishes: [
        { name: '1/4 Rack Pork Ribs', price: 9, window: 'all_day' },
        { name: 'Patty Melt', price: 9.75, window: 'all_day' },
      ],
    },
  },
  {
    place_id: 'ironside-live',
    restaurant_name: 'Ironside Fish & Oyster',
    address: '1654 India St, San Diego, CA 92101',
    phone_number: '(619) 269-3033',
    website_url: 'https://ironsidefishandoyster.com',
    happy_hour_times: 'Thursday: 3:00 PM - 6:00 PM',
    regular_hours: 'Thursday: 11:30 AM - 10:00 PM',
    rating: '4.6',
    review_count: '3100',
    price_level: 'PRICE_LEVEL_EXPENSIVE',
    source: 'Google Places API (Happy Hours)',
    freshness_date: '2026-12-15',
    latitude: '32.7229',
    longitude: '-117.1684',
    neighborhood: 'little_italy',
    menu_summary: '$1 oysters and $8 cocktails',
  },
  {
    place_id: 'unpriced-later',
    restaurant_name: 'Late Night Lounge',
    address: '400 G St, San Diego, CA 92101',
    phone_number: '',
    website_url: '',
    happy_hour_times: 'Thursday: 9:00 PM - 11:00 PM',
    regular_hours: 'Thursday: 5:00 PM - 2:00 AM',
    rating: '4.4',
    review_count: '200',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Google Places API (Happy Hours)',
    freshness_date: '2026-12-15',
    latitude: '32.7625',
    longitude: '-117.1205',
    neighborhood: 'normal_heights',
  },
];

describe('Map-First UX Redesign (BDD Contract)', () => {
  beforeEach(() => {
    clearMockState();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Thursday 5:00 PM local time
    vi.setSystemTime(new Date(2026, 11, 17, 17, 0, 0));
  });

  it('Scenario 1: opens map-first with zero default card list and includes all places by default', async () => {
    render(<HappyHourFinder restaurants={FIXTURE_PLACES} />);

    expect(screen.getByTestId('restaurant-map')).toBeInTheDocument();
    // Zero default detail card or endless vertical list on load
    expect(screen.queryByTestId('spot-detail-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('top-deals-sheet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^List$/i })).not.toBeInTheDocument();

    // Wait for Leaflet async import & marker render
    await waitFor(() => {
      expect(mockMarkers.length).toBeGreaterThan(0);
    });

    // All 4 places are mapped by default (including Late Night Lounge later HH)
    const totalMapped = mockMarkers.reduce((sum, m) => {
      const countMatch = m.options?.icon?.html?.match?.(/cluster-count">(\d+)/);
      return sum + (countMatch ? Number(countMatch[1]) : 1);
    }, 0);
    expect(totalMapped).toBe(4);
  });

  it('Scenario 6: searching for a menu_data.csv HH spot (Dunedin) shows instant match and opens full HH card', async () => {
    const withDunedin: HappyHourPlace[] = [
      ...FIXTURE_PLACES,
      {
        place_id: 'dunedin',
        restaurant_name: 'Dunedin New Zealand Eats',
        address: '3501 30th St, San Diego, CA 92104',
        phone_number: '(619) 255-8566',
        website_url: 'https://dunedinsd.com/',
        happy_hour_times: 'Thursday: 3:00 PM - 6:00 PM',
        regular_hours: 'Thursday: 11:00 AM - 9:00 PM',
        rating: '4.5',
        review_count: '1465',
        price_level: 'PRICE_LEVEL_MODERATE',
        source: 'Google Places API (Happy Hours)',
        freshness_date: '2026-11-23',
        latitude: '32.742335',
        longitude: '-117.129861',
        neighborhood: 'north_park',
        cheapest_drink: 'Any Draft Beer',
        cheapest_drink_price: 7,
        cheapest_food: 'NZ Onion Dip',
        cheapest_food_price: 9,
        menu_summary: "$9 NZ Onion Dip, $10 Fish N' Chips, $7 Draft Beer and Cocktails",
        menu_url: 'https://dunedinsd.com/menus/happy-hour',
      },
    ];

    render(<HappyHourFinder restaurants={withDunedin} />);
    fireEvent.change(screen.getByPlaceholderText(/Search spots/i), { target: { value: 'Dunedin' } });

    const dropdown = await screen.findByTestId('search-results-dropdown');
    expect(dropdown).toHaveTextContent('Dunedin New Zealand Eats');
    fireEvent.click(screen.getByRole('button', { name: /Dunedin New Zealand Eats/i }));

    const card = await screen.findByTestId('spot-detail-card');
    expect(card).toHaveTextContent('Dunedin New Zealand Eats');
    expect(card).toHaveTextContent('NZ Onion Dip');
    expect(card).toHaveTextContent('Any Draft Beer');
    expect(card).toHaveTextContent("Fish N' Chips");
  });

  it('Scenario 7: pressing Enter on a single search match zooms to that spot and opens SpotDetailCard; multiple matches fit bounds', async () => {
    const leafletMock = await import('./__mocks__/leaflet');
    render(<HappyHourFinder restaurants={FIXTURE_PLACES} />);
    await waitFor(() => expect(leafletMock.lastMockMap).not.toBeNull());
    const mapInstance = leafletMock.lastMockMap;
    mapInstance.setView.mockClear();
    mapInstance.fitBounds.mockClear();

    const input = screen.getByPlaceholderText(/Search spots/i);

    // 1 match ("Coin-Op"): hitting Enter zooms to Coin-Op, opens SpotDetailCard, and hides dropdown
    fireEvent.change(input, { target: { value: 'Coin-Op' } });
    fireEvent.submit(input.closest('form')!);

    expect(await screen.findByTestId('spot-detail-card')).toHaveTextContent('Coin-Op Game Room');
    expect(screen.queryByTestId('search-results-dropdown')).not.toBeInTheDocument();
    expect(mapInstance.setView).toHaveBeenCalledWith([32.7135, -117.1592], expect.any(Number), { animate: true });

    // Multiple matches ("San Diego" matches all 4 addresses): hitting Enter closes card and fits bounds around all 4
    mapInstance.fitBounds.mockClear();
    fireEvent.change(input, { target: { value: 'San Diego' } });
    fireEvent.submit(input.closest('form')!);

    expect(screen.queryByTestId('spot-detail-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-results-dropdown')).not.toBeInTheDocument();
    expect(mapInstance.fitBounds).toHaveBeenCalledWith(
      [
        [32.7135, -117.1684],
        [32.7625, -117.1205],
      ],
      expect.objectContaining({ maxZoom: expect.any(Number) }),
    );
  });

  it('Scenario 2 & 3: separates 2-axis deal colors vs live HH bolt, and clicking a pin opens SpotDetailCard', async () => {
    render(<HappyHourFinder restaurants={FIXTURE_PLACES} />);

    await waitFor(() => {
      expect(mockMarkers.length).toBeGreaterThan(0);
    });

    // Find Coin-Op (Steal + Live HH) and Nunu's (Steal + All-Day) markers
    const coinOpMarker = mockMarkers.find((m) =>
      m.options?.icon?.html?.includes('deal-pin--steal') && m.options?.icon?.html?.includes('deal-bolt'),
    );
    const nunuMarker = mockMarkers.find((m) =>
      m.options?.icon?.html?.includes('deal-pin--steal') && !m.options?.icon?.html?.includes('deal-bolt'),
    );
    const ironsideDot = mockMarkers.find((m) =>
      m.options?.icon?.html?.includes('deal-dot--live'),
    );

    expect(coinOpMarker).toBeDefined();
    expect(nunuMarker).toBeDefined();
    expect(ironsideDot).toBeDefined();

    // Clicking Coin-Op pin opens SpotDetailCard with STEAL verdict & plain-English savings
    act(() => {
      coinOpMarker.clickHandler?.({ originalEvent: { stopPropagation: vi.fn() } });
    });

    const card = await screen.findByTestId('spot-detail-card');
    expect(card).toHaveTextContent('Coin-Op Game Room');
    expect(card).toHaveTextContent('STEAL');
    expect(card).toHaveTextContent(/Save ~\$\d+ vs Sit-Down/);
    expect(card).toHaveTextContent('Cheese Slices');
    expect(screen.getByRole('link', { name: /Directions/i })).toHaveAttribute(
      'href',
      'https://maps.google.com/?q=Coin-Op',
    );

    // Close button dismisses card
    fireEvent.click(screen.getByRole('button', { name: /Close details/i }));
    expect(screen.queryByTestId('spot-detail-card')).not.toBeInTheDocument();
  });

  it('Scenario 4: quick chip filtering and capped Top Deals Here peek sheet opens card on row tap', async () => {
    render(<HappyHourFinder restaurants={FIXTURE_PLACES} />);

    await waitFor(() => {
      expect(mockMarkers.length).toBeGreaterThan(0);
    });

    // Tap Live HH chip
    fireEvent.click(screen.getByRole('button', { name: /Live HH/i }));

    // Open Top Deals Here sheet
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = await screen.findByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Coin-Op Game Room');
    expect(sheet).not.toHaveTextContent("Nunu's Tavern"); // All-day, not live HH

    // Clicking a row closes sheet and opens SpotDetailCard
    fireEvent.click(screen.getByRole('button', { name: /Coin-Op Game Room/i }));
    expect(screen.queryByTestId('top-deals-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('spot-detail-card')).toHaveTextContent('Coin-Op Game Room');
  });

  it('Scenario 5: initialNeighborhood shows dismissible area chip and scopes results', async () => {
    render(<HappyHourFinder restaurants={FIXTURE_PLACES} initialNeighborhood="gaslamp" />);

    expect(screen.getByTestId('active-neighborhood-chip')).toHaveTextContent('Gaslamp');
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = await screen.findByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Coin-Op Game Room');
    expect(sheet).not.toHaveTextContent("Nunu's Tavern");
  });
});
