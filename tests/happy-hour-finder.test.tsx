import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'p1',
    restaurant_name: 'Emerald Bar',
    address: '100 Fifth Ave, San Diego, CA 92101',
    phone_number: '(619) 555-0199',
    website_url: 'https://emeraldbar.example.com',
    happy_hour_times: 'Friday: 4:00 PM - 6:00 PM',
    regular_hours: '',
    rating: '4.6',
    review_count: '420',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.712',
    longitude: '-117.160',
    neighborhood: 'gaslamp',
    menu_summary: '$5 beers and $6 sliders',
  },
  {
    place_id: 'p2',
    restaurant_name: 'Value Diner',
    address: '3000 Adams Ave, San Diego, CA 92116',
    phone_number: '(619) 555-0101',
    website_url: 'https://valuediner.example.com',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.6',
    review_count: '600',
    price_level: 'PRICE_LEVEL_INEXPENSIVE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.763',
    longitude: '-117.129',
    neighborhood: 'normal_heights',
    value_menu: {
      dining_tier: 'quick',
      meal_price_usd: 9,
      key_dishes: [{ name: 'Breakfast Burrito', price: 8, window: 'all_day' }],
    },
  },
];

describe('HappyHourFinder - FiltersPopover Controls', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Thursday 11:00 AM (Emerald Bar HH is Friday -> hidden by default until toggled or day switched)
    vi.setSystemTime(new Date(2026, 11, 17, 11, 0, 0));
  });

  it('shows all places by default and hides non-deal spots when Deals & happy hours only is checked', () => {
    const withRegular: HappyHourPlace[] = [
      ...PLACES,
      {
        place_id: 'p3',
        restaurant_name: 'Regular Cafe',
        address: '4000 30th St, San Diego, CA 92104',
        phone_number: '',
        website_url: '',
        happy_hour_times: '',
        regular_hours: 'Thursday: 8:00 AM - 4:00 PM',
        rating: '4.4',
        review_count: '150',
        price_level: 'PRICE_LEVEL_MODERATE',
        source: 'Google Places API',
        freshness_date: '2026-12-15',
        latitude: '32.750',
        longitude: '-117.130',
        neighborhood: 'north_park',
      },
    ];
    render(<HappyHourFinder restaurants={withRegular} />);

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Value Diner');
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Emerald Bar');
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Regular Cafe');

    fireEvent.click(screen.getByTestId('filters-trigger'));
    fireEvent.click(screen.getByLabelText(/Deals & happy hours only/i));
    fireEvent.click(screen.getByRole('button', { name: /Close filters/i }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Value Diner');
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Emerald Bar');
    expect(screen.getByTestId('top-deals-sheet')).not.toHaveTextContent('Regular Cafe');
  });

  it('updates active status when simulating another Day and Time, and resets to Now', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: 'Friday' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '17:00' } });

    expect(screen.getByTestId('filters-trigger')).toHaveTextContent('Fri 5p · Filter');

    // Emerald Bar is now active on Friday 5 PM so it appears automatically!
    fireEvent.click(screen.getByRole('button', { name: /Close filters/i }));
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Emerald Bar');

    // Reset to Now
    fireEvent.click(screen.getByTestId('filters-trigger'));
    fireEvent.click(screen.getByRole('button', { name: /Reset to Now/i }));
    expect(screen.getByTestId('filters-trigger')).toHaveTextContent('Now · Filter');
  });

  it('filters by Dining Style chips inside FiltersPopover', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('filters-trigger'));
    fireEvent.click(screen.getByRole('button', { name: 'Quick / Counter' }));
    fireEvent.click(screen.getByRole('button', { name: /Close filters/i }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent('Value Diner');
  });
});
