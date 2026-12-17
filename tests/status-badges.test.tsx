import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import SpotDetailCard from '@/app/components/SpotDetailCard';
import { HappyHourPlace } from '@/types/happy-hour';
import { DEFAULT_TIER_BENCHMARKS, evaluateMealValue } from '@/lib/value-parity';

function renderCard(place: HappyHourPlace, isActive: boolean, now: Date) {
  return render(
    <SpotDetailCard
      restaurant={place}
      evaluation={evaluateMealValue(place, isActive, DEFAULT_TIER_BENCHMARKS)}
      isActive={isActive}
      selectedDateTime={now}
      priceMode="all_in"
      onClose={vi.fn()}
    />,
  );
}

const BASE: HappyHourPlace = {
  place_id: 'p1',
  restaurant_name: 'Status Spot',
  address: '100 Main St',
  phone_number: '',
  website_url: '',
  happy_hour_times: '',
  regular_hours: '',
  rating: '4.5',
  review_count: '200',
  price_level: 'PRICE_LEVEL_MODERATE',
  source: 'Website',
  freshness_date: '2026-12-15',
};

describe('SpotDetailCard - Status Pills', () => {
  const thu5pm = new Date(2026, 11, 17, 17, 0, 0);

  it('displays live HH pill with today window when happy hour is active', () => {
    renderCard({ ...BASE, happy_hour_times: 'Thursday: 4:00 PM - 7:00 PM' }, true, thu5pm);
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('HH Live · 4:00 PM - 7:00 PM');
  });

  it('displays HH Later pill when happy hour starts later today', () => {
    renderCard({ ...BASE, happy_hour_times: 'Thursday: 8:00 PM - 10:00 PM' }, false, thu5pm);
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('HH Later · 8:00 PM - 10:00 PM');
  });

  it('displays All-Day Value pill for priced all-day deals without live HH', () => {
    renderCard(
      {
        ...BASE,
        value_menu: {
          dining_tier: 'casual',
          meal_price_usd: 11,
          key_dishes: [{ name: 'Ribs', price: 9, window: 'all_day' }],
        },
      },
      false,
      thu5pm,
    );
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('All-Day Value');
  });

  it('displays Happy Hour Ended when window passed today', () => {
    renderCard({ ...BASE, happy_hour_times: 'Thursday: 2:00 PM - 4:00 PM' }, false, thu5pm);
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('Happy Hour Ended');
  });

  it('displays Closed Today when marked closed on current day', () => {
    renderCard({ ...BASE, happy_hour_times: 'Thursday: Closed | Friday: 4:00 PM - 6:00 PM' }, false, thu5pm);
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('Closed Today');
  });

  it('displays No Happy Hour when unpriced and no schedule', () => {
    renderCard(BASE, false, thu5pm);
    expect(screen.getByTestId('spot-status-pill')).toHaveTextContent('No Happy Hour');
  });
});
