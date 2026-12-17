import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'alpha',
    restaurant_name: 'Alpha Steal',
    address: '100 Main St',
    phone_number: '',
    website_url: '',
    happy_hour_times: 'Thursday: 4:00 PM - 6:00 PM',
    regular_hours: '',
    rating: '4.6',
    review_count: '400',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.715',
    longitude: '-117.161',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 12,
      key_dishes: [{ name: 'Tacos', price: 8, window: 'all_day' }],
    },
  },
];

describe('HappyHourFinder - Map-First Navigation (Zero List/Map Tabs)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 17, 0, 0));
  });

  it('renders full-bleed map without legacy List/Map tab buttons', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    expect(screen.getByTestId('restaurant-map')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^List$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Map$/i })).not.toBeInTheDocument();
  });

  it('opens and closes the on-demand Top Deals Here sheet cleanly', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    expect(screen.queryByTestId('top-deals-sheet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Alpha Steal');

    fireEvent.click(screen.getByRole('button', { name: /Close top deals/i }));
    expect(screen.queryByTestId('top-deals-sheet')).not.toBeInTheDocument();
  });

  it('opens SpotDetailCard when selecting a row from Top Deals Here', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    fireEvent.click(screen.getByRole('button', { name: /Alpha Steal/i }));

    expect(screen.queryByTestId('top-deals-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('spot-detail-card')).toHaveTextContent('Alpha Steal');
  });
});
