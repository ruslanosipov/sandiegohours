import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'sushi-mon',
    restaurant_name: 'Sushi Monday',
    address: '100 Main St, San Diego, CA 92101',
    phone_number: '',
    website_url: '',
    happy_hour_times: 'Monday: 4:00 PM - 6:00 PM',
    regular_hours: '',
    rating: '4.5',
    review_count: '200',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.715',
    longitude: '-117.161',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 14,
      key_dishes: [{ name: 'Spicy Tuna Roll', price: 8, window: 'all_day' }],
    },
  },
  {
    place_id: 'sushi-palace',
    restaurant_name: 'Sushi Palace',
    address: '200 Fifth Ave, San Diego, CA 92101',
    phone_number: '',
    website_url: '',
    happy_hour_times: 'Tuesday: 3:00 PM - 5:00 PM',
    regular_hours: '',
    rating: '4.6',
    review_count: '310',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.716',
    longitude: '-117.160',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 15,
      key_dishes: [{ name: 'Salmon Sashimi', price: 9, window: 'happy_hour' }],
    },
  },
  {
    place_id: 'burger-spot',
    restaurant_name: 'Adams Burger House',
    address: '3000 Adams Ave, San Diego, CA 92116',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.5',
    review_count: '500',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.763',
    longitude: '-117.129',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 12,
      key_dishes: [{ name: 'Smash Burger', price: 10, window: 'all_day' }],
    },
  },
];

describe('HappyHourFinder - Filter Combinations (Map-First)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Tuesday 4:00 PM
    vi.setSystemTime(new Date(2026, 11, 15, 16, 0, 0));
  });

  it('filters by search query across restaurant names in Top Deals Here', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    const input = screen.getByPlaceholderText(/Search spots/i);
    fireEvent.change(input, { target: { value: 'Sushi' } });

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Sushi Monday');
    expect(sheet).toHaveTextContent('Sushi Palace');
    expect(sheet).not.toHaveTextContent('Adams Burger House');
  });

  it('combines search query with Live HH chip', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.change(screen.getByPlaceholderText(/Search spots/i), { target: { value: 'Sushi' } });
    fireEvent.click(screen.getByRole('button', { name: /Live HH/i }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Sushi Palace');
    expect(sheet).not.toHaveTextContent('Sushi Monday');
  });

  it('shows empty state when combined search and Live HH match zero places', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.change(screen.getByPlaceholderText(/Search spots/i), { target: { value: 'Burger' } });
    fireEvent.click(screen.getByRole('button', { name: /Live HH/i }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect(screen.getByTestId('top-deals-sheet')).toHaveTextContent(/No spots match/i);
  });

  it('restores all matching deals when search query is cleared', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    const input = screen.getByPlaceholderText(/Search spots/i);
    fireEvent.change(input, { target: { value: 'Burger' } });
    fireEvent.click(screen.getByRole('button', { name: /Clear search/i }));

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Sushi Monday');
    expect(sheet).toHaveTextContent('Adams Burger House');
  });

  it('matches address street names when searching', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.change(screen.getByPlaceholderText(/Search spots/i), { target: { value: 'Adams Ave' } });

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    expect(sheet).toHaveTextContent('Adams Burger House');
    expect(sheet).not.toHaveTextContent('Sushi Monday');
  });
});
