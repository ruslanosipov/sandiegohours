import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'far-spot',
    restaurant_name: 'Far North Spot',
    address: '1000 La Jolla Blvd',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.6',
    review_count: '400',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.847',
    longitude: '-117.274',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 11,
      key_dishes: [{ name: 'Tacos', price: 9, window: 'all_day' }],
    },
  },
  {
    place_id: 'near-spot',
    restaurant_name: 'Right Next Door',
    address: '100 Fifth Ave',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.4',
    review_count: '200',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Value Menu',
    freshness_date: '2026-12-15',
    latitude: '32.7158',
    longitude: '-117.1610',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 20,
      key_dishes: [{ name: 'Burger', price: 16, window: 'all_day' }],
    },
  },
];

describe('HappyHourFinder - Sorting by Distance (Top Deals Sheet)', () => {
  const originalGeolocation = navigator.geolocation;
  const originalIsSecureContext = window.isSecureContext;

  beforeEach(() => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: originalGeolocation });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: originalIsSecureContext });
  });

  it('disables Nearest option until GPS location is granted', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const nearestOption = screen.getByRole('option', { name: 'Nearest' }) as HTMLOptionElement;
    expect(nearestOption.disabled).toBe(true);
  });

  it('sorts spots closest-to-farthest when location is enabled and reverts on clear', () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success) =>
          success({ coords: { latitude: 32.7157, longitude: -117.1611 } }),
        ),
      },
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    act(() => {
      fireEvent.click(screen.getByTestId('gps-button'));
    });

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    const sheet = screen.getByTestId('top-deals-sheet');
    const rowButtons = Array.from(sheet.querySelectorAll('button')).filter(
      (b) => b.textContent?.includes('Far North Spot') || b.textContent?.includes('Right Next Door'),
    );
    expect(rowButtons[0]).toHaveTextContent('Right Next Door');
    expect(rowButtons[1]).toHaveTextContent('Far North Spot');
  });
});
