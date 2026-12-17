import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import SpotDetailCard from '@/app/components/SpotDetailCard';
import { HappyHourPlace } from '@/types/happy-hour';
import { DEFAULT_TIER_BENCHMARKS, evaluateMealValue } from '@/lib/value-parity';

const BASE_PLACE: HappyHourPlace = {
  place_id: 'p1',
  restaurant_name: 'Maps Spot',
  address: '123 Fifth Ave, San Diego, CA 92101',
  phone_number: '(619) 555-1234',
  website_url: 'https://example.com',
  happy_hour_times: 'Thursday: 4:00 PM - 6:00 PM',
  regular_hours: '',
  rating: '4.6',
  review_count: '400',
  price_level: 'PRICE_LEVEL_MODERATE',
  source: 'Website',
  freshness_date: '2026-12-15',
  latitude: '32.715',
  longitude: '-117.161',
  google_maps_url: 'https://maps.google.com/?cid=12345',
  value_menu: {
    dining_tier: 'casual',
    meal_price_usd: 14,
    key_dishes: [{ name: 'Burger', price: 11, window: 'all_day' }],
  },
};

describe('SpotDetailCard - Google Maps Links', () => {
  it('renders Directions CTA and expandable address link with google_maps_url in a new tab', () => {
    const evalResult = evaluateMealValue(BASE_PLACE, true, DEFAULT_TIER_BENCHMARKS);
    render(
      <SpotDetailCard
        restaurant={BASE_PLACE}
        evaluation={evalResult}
        isActive={true}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        priceMode="all_in"
        onClose={vi.fn()}
      />,
    );

    const directionsLink = screen.getByRole('link', { name: /Directions/i });
    expect(directionsLink).toHaveAttribute('href', 'https://maps.google.com/?cid=12345');
    expect(directionsLink).toHaveAttribute('target', '_blank');

    fireEvent.click(screen.getByRole('button', { name: /Hours & info/i }));
    const addressLink = screen.getByRole('link', { name: /123 Fifth Ave/i });
    expect(addressLink).toHaveAttribute('href', 'https://maps.google.com/?cid=12345');
    expect(addressLink.querySelector('svg')).toBeInTheDocument();
  });

  it('renders plain text address in expanded drawer when google_maps_url is absent', () => {
    const noMapsPlace: HappyHourPlace = { ...BASE_PLACE, google_maps_url: undefined };
    const evalResult = evaluateMealValue(noMapsPlace, true, DEFAULT_TIER_BENCHMARKS);
    render(
      <SpotDetailCard
        restaurant={noMapsPlace}
        evaluation={evalResult}
        isActive={true}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        priceMode="all_in"
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Hours & info/i }));
    expect(screen.getByText('123 Fifth Ave, San Diego, CA 92101')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /123 Fifth Ave/i })).not.toBeInTheDocument();
  });
});
