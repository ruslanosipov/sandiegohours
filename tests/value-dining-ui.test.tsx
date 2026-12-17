import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'la-puerta',
    restaurant_name: 'La Puerta',
    address: '560 Fourth Ave, San Diego, CA 92101',
    phone_number: '(619) 696-3466',
    website_url: 'https://lapuertasd.com',
    happy_hour_times: 'Thursday: 3:00 PM - 6:00 PM',
    regular_hours: '',
    rating: '4.5',
    review_count: '2400',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.711',
    longitude: '-117.160',
    neighborhood: 'gaslamp',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 19,
      hh_meal_price_usd: 12,
      key_dishes: [{ name: 'Carnitas Quesadilla', price: 8, window: 'happy_hour' }],
    },
  },
  {
    place_id: 'mona-lisa',
    restaurant_name: 'Mona Lisa Deli',
    address: '2061 India St, San Diego, CA 92101',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.7',
    review_count: '3800',
    price_level: 'PRICE_LEVEL_INEXPENSIVE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.726',
    longitude: '-117.168',
    neighborhood: 'little_italy',
    value_menu: {
      dining_tier: 'quick',
      meal_price_usd: 11,
      key_dishes: [{ name: 'Deluxe Sub Sandwich', price: 11, window: 'all_day' }],
    },
  },
  {
    place_id: 'np-spot',
    restaurant_name: 'North Park Tacos',
    address: '3000 University Ave, San Diego, CA 92104',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.6',
    review_count: '800',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.748',
    longitude: '-117.129',
    neighborhood: 'north_park',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 11,
      key_dishes: [{ name: 'Birria Tacos', price: 9, window: 'all_day' }],
    },
  },
];

describe('Value Dining UI (Map-First Deal Clarity)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 17, 0, 0)); // Thu 5 PM
  });

  it('searches across parsed dish names as well as restaurant names', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.change(screen.getByPlaceholderText(/Search spots/i), { target: { value: 'Quesadilla' } });

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('La Puerta');
    expect(sheet).not.toHaveTextContent('Mona Lisa Deli');
  });

  it('filters by Under $15 budget chip using All-In pricing by default and toggles cleanly to Menu $', () => {
    render(<HappyHourFinder restaurants={PLACES} />);

    // Open La Puerta detail card and verify All-In default -> switch to Menu $
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    fireEvent.click(screen.getByRole('button', { name: /La Puerta/i }));
    expect(screen.getByTestId('spot-detail-card')).toHaveTextContent(/~\$\d+ all-in/);

    // Switch to Menu $ inside FiltersPopover
    fireEvent.click(screen.getByTestId('filters-trigger'));
    fireEvent.click(screen.getByRole('button', { name: /Menu \$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Close filters/i }));

    expect(screen.getByTestId('spot-detail-card')).toHaveTextContent('~$12 menu');

    // Expand transparent benchmark explanation
    fireEvent.click(screen.getByRole('button', { name: /Hours & info/i }));
    expect(screen.getByTestId('spot-expanded-details')).toHaveTextContent(/Why this verdict/i);
  });

  it('filters with Under $15 chip', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Under $15' }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    // Mona Lisa $11 quick -> ~$13 all-in (under $15), North Park $11 casual -> ~$14 all-in (under $15)
    expect(sheet).toHaveTextContent('Mona Lisa Deli');
    expect(sheet).toHaveTextContent('North Park Tacos');
  });

  it('scopes results to North Park when initialNeighborhood is north_park', () => {
    render(<HappyHourFinder restaurants={PLACES} initialNeighborhood="north_park" />);
    expect(screen.getByTestId('active-neighborhood-chip')).toHaveTextContent('North Park');

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('North Park Tacos');
    expect(sheet).not.toHaveTextContent('La Puerta');
  });
});
