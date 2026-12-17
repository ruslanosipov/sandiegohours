import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import RestaurantMap from '@/app/components/RestaurantMap';
import { HappyHourPlace } from '@/types/happy-hour';
import { clearMockState, mockLayers, mockMarkers } from './__mocks__/leaflet';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const SPOT_WITH_HH: HappyHourPlace = {
  place_id: 'p-hh',
  restaurant_name: 'Taco Bar',
  address: '100 Main St',
  phone_number: '',
  website_url: '',
  happy_hour_times: 'Thursday: 4:00 PM - 6:00 PM',
  regular_hours: '',
  rating: '4.6',
  review_count: '300',
  price_level: 'PRICE_LEVEL_MODERATE',
  source: 'Website',
  freshness_date: '2026-12-15',
  latitude: '32.7157',
  longitude: '-117.1611',
  value_menu: {
    dining_tier: 'casual',
    meal_price_usd: 13,
    hh_meal_price_usd: 10,
    key_dishes: [{ name: 'Tacos', price: 3, window: 'happy_hour' }],
  },
};

describe('RestaurantMap - Map-First Interactions', () => {
  beforeEach(() => {
    clearMockState();
  });

  it('updates live HH bolt state when selectedDateTime changes', async () => {
    const thu5pm = new Date(2026, 11, 17, 17, 0, 0);
    const thu9pm = new Date(2026, 11, 17, 21, 0, 0);

    const { rerender } = render(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH]}
        selectedDateTime={thu5pm}
        userLocation={null}
        onSelectPlace={vi.fn()}
      />,
    );

    await waitFor(() => expect(mockMarkers.length).toBe(1));
    expect(mockMarkers[0].options.icon.html).toContain('deal-bolt');

    rerender(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH]}
        selectedDateTime={thu9pm}
        userLocation={null}
        onSelectPlace={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mockMarkers[0].options.icon.html).not.toContain('deal-bolt');
    });
  });

  it('skips restaurants missing latitude or longitude without crashing', async () => {
    const missingCoords: HappyHourPlace = { ...SPOT_WITH_HH, place_id: 'no-coords', latitude: '', longitude: '' };
    const partialCoords: HappyHourPlace = { ...SPOT_WITH_HH, place_id: 'partial', latitude: '32.7', longitude: '' };

    render(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH, missingCoords, partialCoords]}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        userLocation={null}
      />,
    );

    await waitFor(() => expect(mockMarkers.length).toBe(1));
  });

  it('adds and removes user location marker when userLocation toggles', async () => {
    const { rerender } = render(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH]}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        userLocation={{ lat: 32.72, lng: -117.16 }}
      />,
    );

    await waitFor(() => {
      expect(mockLayers.some((l) => l.options?.icon?.className === 'user-location-marker')).toBe(true);
    });

    rerender(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH]}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        userLocation={null}
      />,
    );

    await waitFor(() => {
      expect(mockLayers.some((l) => l.options?.icon?.className === 'user-location-marker')).toBe(false);
    });
  });

  it('calls onSelectPlace with place key when a pin is clicked', async () => {
    const onSelectPlace = vi.fn();
    render(
      <RestaurantMap
        restaurants={[SPOT_WITH_HH]}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        userLocation={null}
        onSelectPlace={onSelectPlace}
      />,
    );

    await waitFor(() => expect(mockMarkers.length).toBe(1));
    act(() => {
      mockMarkers[0].clickHandler?.({ originalEvent: { stopPropagation: vi.fn() } });
    });

    expect(onSelectPlace).toHaveBeenCalledWith('p-hh');
  });

  it('handles zero restaurants cleanly', async () => {
    render(
      <RestaurantMap
        restaurants={[]}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        userLocation={null}
      />,
    );
    await waitFor(() => expect(mockMarkers.length).toBe(0));
  });
});
