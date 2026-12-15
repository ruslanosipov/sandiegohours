import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '../src/app/components/HappyHourFinder';
import { HappyHourPlace } from '../src/types/happy-hour';

const FIXED_DATE = new Date('2026-04-20T16:00:00'); // Monday 4:00 PM

const places: HappyHourPlace[] = [
  {
    restaurant_name: 'La Puerta',
    address: '560 Fourth Ave, San Diego, CA 92101',
    phone_number: '',
    website_url: 'https://lapuertasd.com',
    happy_hour_times: 'Monday: 3:00 PM - 5:00 PM',
    regular_hours: '',
    rating: '4.5',
    review_count: '5562',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website (AI parsed)',
    freshness_date: '2026-12-14',
    neighborhood: 'gaslamp',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 16.5,
      hh_meal_price_usd: 14,
      menu_source_url: 'https://lapuertasd.com/menu',
      key_dishes: [
        { name: 'Carnitas Plate', price: 16.5, window: 'all_day', note: 'Full entrée with rice & beans' },
        { name: 'Street Tacos', price: 3.0, window: 'happy_hour', note: 'HH 3-5 PM' },
      ],
    },
  },
  {
    restaurant_name: 'Mona Lisa Italian Foods',
    address: '2061 India St, San Diego, CA 92101',
    phone_number: '',
    website_url: 'https://monalisalittleitaly.com',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.5',
    review_count: '5251',
    price_level: 'PRICE_LEVEL_INEXPENSIVE',
    source: 'Google Maps',
    freshness_date: '2026-12-14',
    neighborhood: 'little_italy',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 14,
      hh_meal_price_usd: null,
      key_dishes: [
        { name: '#1 Deluxe Italian Sub', price: 13.25, window: 'all_day', note: 'Massive deli sub' },
      ],
    },
  },
  {
    restaurant_name: 'Pricey Trap',
    address: '999 Fifth Ave, San Diego, CA 92101',
    phone_number: '',
    website_url: 'https://trap.example.com',
    happy_hour_times: '',
    regular_hours: '',
    rating: '3.6',
    review_count: '400',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Google Maps',
    freshness_date: '2026-12-14',
    neighborhood: 'gaslamp',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 12,
      key_dishes: [{ name: 'Frozen Sliders', price: 12, window: 'all_day' }],
    },
  },
];

describe('Value Dining UI (real dollars, zero fake scores)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FIXED_DATE);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows non-HH value heroes alongside HH spots and filters out sub-4.2★ places in Best Value mode', () => {
    render(<HappyHourFinder restaurants={places} initialMode="value" />);

    expect(screen.getByText('La Puerta')).toBeInTheDocument();
    expect(screen.getByText('Mona Lisa Italian Foods')).toBeInTheDocument();
    expect(screen.queryByText('Pricey Trap')).not.toBeInTheDocument();

    // Concrete dollar meal badges shown (defaults to All-In $ with tax+tip; no fake 0-100 score badges)
    const badges = screen.getAllByTestId('meal-price-badge');
    expect(badges.map((b) => b.textContent?.trim())).toEqual(
      expect.arrayContaining(['~$18 HH all-in', '~$16 all-in']),
    );
  });

  it('expands real-dollar benchmark comparison drawer on Compare click', () => {
    render(<HappyHourFinder restaurants={places} initialMode="value" />);

    const compareButtons = screen.getAllByRole('button', { name: /Compare/i });
    fireEvent.click(compareButtons[0]);

    expect(screen.getByTestId('price-compare-drawer')).toBeInTheDocument();
    expect(screen.getByText(/Meal Cost vs\. Area/i)).toBeInTheDocument();
  });

  it('searches across parsed dish names in addition to restaurant names', () => {
    render(<HappyHourFinder restaurants={places} initialMode="value" />);

    const searchInput = screen.getByPlaceholderText('Restaurant name or address...');
    fireEvent.change(searchInput, { target: { value: 'Carnitas' } });

    expect(screen.getByText('La Puerta')).toBeInTheDocument();
    expect(screen.queryByText('Mona Lisa Italian Foods')).not.toBeInTheDocument();
  });

  it('filters by meal price cap chip', () => {
    render(<HappyHourFinder restaurants={places} initialMode="value" />);

    // Under $20 total includes both La Puerta (~$18 all-in) and Mona Lisa (~$16 all-in)
    fireEvent.click(screen.getByRole('button', { name: 'Under $20' }));
    expect(screen.getByText('La Puerta')).toBeInTheDocument();
    expect(screen.getByText('Mona Lisa Italian Foods')).toBeInTheDocument();

    // Under $15 total filters out both (since $14 menu becomes ~$16-$18 after tax+tip)
    fireEvent.click(screen.getByRole('button', { name: 'Under $15' }));
    expect(screen.queryByText('La Puerta')).not.toBeInTheDocument();
    expect(screen.queryByText('Mona Lisa Italian Foods')).not.toBeInTheDocument();
  });

  it('scopes Best Value results to North Park when initialNeighborhood is north_park', () => {
    const mixed: HappyHourPlace[] = [
      ...places,
      {
        restaurant_name: 'Working Class',
        address: '4095 30th St, San Diego, CA 92104',
        phone_number: '',
        website_url: 'https://workingclasssd.com',
        happy_hour_times: '',
        regular_hours: '',
        rating: '4.6',
        review_count: '900',
        price_level: 'PRICE_LEVEL_MODERATE',
        source: 'Google Maps',
        freshness_date: '2026-12-14',
        neighborhood: 'north_park',
        value_menu: {
          dining_tier: 'casual',
          meal_price_usd: 14,
          hh_meal_price_usd: null,
          key_dishes: [
            { name: 'Working Class Burger', price: 12, window: 'all_day' },
          ],
        },
      },
    ];
    render(
      <HappyHourFinder
        restaurants={mixed}
        initialNeighborhood="north_park"
        initialMode="value"
      />,
    );

    expect(screen.getByText('Working Class')).toBeInTheDocument();
    expect(screen.queryByText('La Puerta')).not.toBeInTheDocument();
    expect(screen.queryByText('Mona Lisa Italian Foods')).not.toBeInTheDocument();
  });

  it('defaults Best Value to All-In $ pricing and toggles cleanly to Menu $', () => {
    render(<HappyHourFinder restaurants={places} initialMode="value" />);

    // Default All-In $: La Puerta $14 HH (casual -> ~18 all-in), Mona Lisa $14 (quick -> ~16 all-in)
    const allInBadges = screen.getAllByTestId('meal-price-badge').map((b) => b.textContent?.trim());
    expect(allInBadges.some((t) => t?.includes('all-in'))).toBe(true);

    // Switching to Menu $ restores pre-tax menu badges
    fireEvent.click(screen.getByRole('button', { name: 'Menu $' }));
    const menuBadges = screen.getAllByTestId('meal-price-badge').map((b) => b.textContent?.trim());
    expect(menuBadges).toEqual(expect.arrayContaining(['~$14 HH', '~$14 meal']));
  });
});
