import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'spot-1',
    restaurant_name: 'Nearby Spot',
    address: '100 Main St',
    phone_number: '',
    website_url: '',
    happy_hour_times: 'Thursday: 4:00 PM - 6:00 PM',
    regular_hours: '',
    rating: '4.5',
    review_count: '200',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website',
    freshness_date: '2026-12-15',
    latitude: '32.7157',
    longitude: '-117.1611',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 14,
      key_dishes: [{ name: 'Tacos', price: 10, window: 'all_day' }],
    },
  },
];

describe('HappyHourFinder - Geolocation Flow (Map-First)', () => {
  const originalGeolocation = navigator.geolocation;
  const originalIsSecureContext = window.isSecureContext;

  beforeEach(() => {
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    });
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: originalIsSecureContext,
    });
  });

  it('activates GPS, switches Top Deals sort to Nearest, and toggles to Clear my location', () => {
    const mockGetPosition = vi.fn((success) => {
      success({ coords: { latitude: 32.7157, longitude: -117.1611 } });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: mockGetPosition },
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    const gpsBtn = screen.getByTestId('gps-button');
    expect(gpsBtn).toHaveAttribute('aria-label', 'Use my location');

    act(() => {
      fireEvent.click(gpsBtn);
    });

    expect(mockGetPosition).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('gps-button')).toHaveAttribute('aria-label', 'Clear my location');

    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    expect((screen.getByLabelText(/Sort deals/i) as HTMLSelectElement).value).toBe('distance');

    // Clear location resets sort to Best Deal
    fireEvent.click(screen.getByRole('button', { name: /Close top deals/i }));
    fireEvent.click(screen.getByTestId('gps-button'));
    expect(screen.getByTestId('gps-button')).toHaveAttribute('aria-label', 'Use my location');
  });

  it('shows HTTPS error on insecure context without invoking geolocation', () => {
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: false,
    });
    const mockGetPosition = vi.fn();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: mockGetPosition },
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('gps-button'));
    expect(screen.getByRole('alert')).toHaveTextContent(/HTTPS or localhost/i);
    expect(mockGetPosition).not.toHaveBeenCalled();
  });

  it('shows permission denied error message', () => {
    const mockGetPosition = vi.fn((_success, error) => {
      error({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: mockGetPosition },
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('gps-button'));
    expect(screen.getByRole('alert')).toHaveTextContent(/Location access denied/i);
  });

  it('shows timeout error message', () => {
    const mockGetPosition = vi.fn((_success, error) => {
      error({ code: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: mockGetPosition },
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('gps-button'));
    expect(screen.getByRole('alert')).toHaveTextContent(/timed out/i);
  });

  it('shows unsupported error when navigator.geolocation is absent', () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: undefined,
    });

    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('gps-button'));
    expect(screen.getByRole('alert')).toHaveTextContent(/not supported/i);
  });
});
