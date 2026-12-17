import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import SpotDetailCard from '@/app/components/SpotDetailCard';
import { HappyHourPlace } from '@/types/happy-hour';
import { DEFAULT_TIER_BENCHMARKS, evaluateMealValue } from '@/lib/value-parity';

function makeMinimal(overrides: Partial<HappyHourPlace> = {}): HappyHourPlace {
  return {
    place_id: 'min-1',
    restaurant_name: 'Minimal Tavern',
    address: '',
    phone_number: '',
    website_url: '',
    happy_hour_times: '',
    regular_hours: '',
    rating: '',
    review_count: '',
    price_level: '',
    source: '',
    freshness_date: '',
    ...overrides,
  };
}

describe('SpotDetailCard - Missing Data Resilience', () => {
  it('renders cleanly with completely minimal restaurant data', () => {
    const place = makeMinimal();
    render(
      <SpotDetailCard
        restaurant={place}
        evaluation={evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS)}
        isActive={false}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        priceMode="all_in"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Minimal Tavern')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Directions/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Menu$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Call$/i })).not.toBeInTheDocument();
  });

  it('displays rating, reviews, price level, and formatted distance when present', () => {
    const place = makeMinimal({
      rating: '4.7',
      review_count: '1250',
      price_level: 'PRICE_LEVEL_MODERATE',
      distance: 0.42,
      neighborhood: 'north_park',
    });
    render(
      <SpotDetailCard
        restaurant={place}
        evaluation={evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS)}
        isActive={false}
        selectedDateTime={new Date(2026, 11, 17, 17, 0, 0)}
        priceMode="all_in"
        onClose={vi.fn()}
      />,
    );

    const card = screen.getByTestId('spot-detail-card');
    expect(card).toHaveTextContent('4.7★');
    expect(card).toHaveTextContent('(1,250)');
    expect(card).toHaveTextContent('$$');
    expect(card).toHaveTextContent('North Park');
    expect(card).toHaveTextContent('0.4 mi');
  });
});
