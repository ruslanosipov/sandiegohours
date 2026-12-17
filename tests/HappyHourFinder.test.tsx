import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import HappyHourFinder from '@/app/components/HappyHourFinder';
import { HappyHourPlace } from '@/types/happy-hour';

vi.mock('leaflet', () => import('./__mocks__/leaflet'));

const PLACES: HappyHourPlace[] = [
  {
    place_id: 'coin-op',
    restaurant_name: 'Coin-Op Game Room',
    address: '789 Sixth Ave, San Diego, CA 92101',
    phone_number: '(619) 546-6441',
    website_url: 'https://coinopsd.com',
    google_maps_url: 'https://maps.google.com/?q=Coin-Op',
    happy_hour_times: 'Thursday: 4:00 PM - 7:00 PM',
    regular_hours: 'Thursday: 2:00 PM - 2:00 AM',
    rating: '4.5',
    review_count: '1581',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website (AI parsed)',
    freshness_date: '2026-12-15',
    latitude: '32.7135',
    longitude: '-117.1592',
    neighborhood: 'gaslamp',
    value_menu: {
      dining_tier: 'casual',
      meal_price_usd: 18,
      hh_meal_price_usd: 10,
      menu_source_url: 'https://coinopsd.com/menu',
      key_dishes: [
        { name: 'Cheese Slices', price: 2, window: 'happy_hour' },
        { name: 'Pepperoni Slices', price: 3, window: 'happy_hour' },
      ],
    },
  },
];

describe('HappyHourFinder - Legend, Card Details & Keyboard Escape', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 17, 17, 0, 0));
  });

  it('displays compact deal legend on default map screen', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    const legend = screen.getByTestId('deal-legend');
    expect(legend).toHaveTextContent('Steal');
    expect(legend).toHaveTextContent('Good');
    expect(legend).toHaveTextContent('Fair');
    expect(legend).toHaveTextContent('Live HH');
  });

  it('renders Menu, Call, Directions, schedule, and source inside SpotDetailCard and dismisses on Esc', () => {
    render(<HappyHourFinder restaurants={PLACES} />);
    fireEvent.click(screen.getByTestId('top-deals-trigger'));
    fireEvent.click(screen.getByRole('button', { name: /Coin-Op Game Room/i }));

    const card = screen.getByTestId('spot-detail-card');
    expect(card).toHaveTextContent('Coin-Op Game Room');
    expect(screen.getByRole('link', { name: /^Menu$/i })).toHaveAttribute('href', 'https://coinopsd.com/menu');
    expect(screen.getByRole('link', { name: /^Call$/i })).toHaveAttribute('href', 'tel:(619) 546-6441');
    expect(screen.getByRole('link', { name: /Directions/i })).toHaveAttribute('href', 'https://maps.google.com/?q=Coin-Op');

    fireEvent.click(screen.getByRole('button', { name: /Hours & info/i }));
    const expanded = screen.getByTestId('spot-expanded-details');
    expect(expanded).toHaveTextContent('Thursday: 4:00 PM - 7:00 PM');
    expect(expanded).toHaveTextContent('Website (AI parsed)');

    // Pressing Escape dismisses the open card
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('spot-detail-card')).not.toBeInTheDocument();
  });
});
