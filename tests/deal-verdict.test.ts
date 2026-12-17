import { describe, it, expect } from 'vitest';
import { HappyHourPlace } from '@/types/happy-hour';
import {
  DEFAULT_TIER_BENCHMARKS,
  classifyDealVerdict,
  evaluateMealValue,
  formatVerdictHeadline,
} from '@/lib/value-parity';
import { getTodayHappyHourWindow } from '@/lib/happy-hour-utils';

function makePlace(overrides: Partial<HappyHourPlace> = {}): HappyHourPlace {
  return {
    restaurant_name: 'Test Spot',
    address: '123 Fifth Ave, San Diego, CA 92101',
    phone_number: '(619) 555-0100',
    website_url: 'https://example.com',
    happy_hour_times: 'Thursday: 4:00 PM - 6:00 PM',
    regular_hours: 'Thursday: 11:00 AM - 10:00 PM',
    rating: '4.5',
    review_count: '500',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Website (AI parsed)',
    freshness_date: '2026-12-15',
    latitude: '32.7157',
    longitude: '-117.1611',
    ...overrides,
  };
}

describe('classifyDealVerdict & formatVerdictHeadline', () => {
  it('classifies >=30% below benchmark & >=$5 savings (>=4.2★) as steal', () => {
    const place = makePlace({
      restaurant_name: 'Coin-Op Game Room',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 15,
        hh_meal_price_usd: 10,
        key_dishes: [{ name: 'Cheese Slices', price: 2, window: 'happy_hour' }],
      },
    });
    const evalResult = evaluateMealValue(place, true, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('steal');

    const headline = formatVerdictHeadline(evalResult, 'all_in');
    expect(headline.verdict).toBe('steal');
    expect(headline.badgeLabel).toBe('STEAL');
    expect(headline.priceText).toMatch(/~\$\d+ all-in/);
    expect(headline.comparisonText).toMatch(/Save ~\$\d+ vs Sit-Down/);
  });

  it('classifies upscale $$$ HH <= $24 as steal when active or all-day', () => {
    const place = makePlace({
      restaurant_name: 'Room 56',
      price_level: 'PRICE_LEVEL_EXPENSIVE',
      value_menu: {
        dining_tier: 'upscale',
        meal_price_usd: 42,
        hh_meal_price_usd: 22,
        key_dishes: [{ name: 'Steak Bites', price: 15, window: 'happy_hour' }],
      },
    });
    const evalResult = evaluateMealValue(place, true, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('steal');

    // When HH is NOT active and the displayed price is the regular $42 dinner, it must NOT be a steal!
    const nonHhEval = evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(nonHhEval)).toBe('fair');

    // Even a 33% discount on an upscale $48 benchmark ($31 menu / ~$39 all-in) caps at good_deal, never steal
    const priceyDiscount = makePlace({
      price_level: 'PRICE_LEVEL_EXPENSIVE',
      rating: '4.7',
      review_count: '500',
      value_menu: {
        dining_tier: 'upscale',
        meal_price_usd: 31,
        key_dishes: [{ name: 'Tapas Flight', price: 31, window: 'all_day' }],
      },
    });
    expect(classifyDealVerdict(evaluateMealValue(priceyDiscount, false, DEFAULT_TIER_BENCHMARKS))).toBe('good_deal');
  });

  it('classifies >=12% below benchmark (below steal threshold) as good_deal', () => {
    const place = makePlace({
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 21,
        key_dishes: [{ name: 'Burger', price: 16, window: 'all_day' }],
      },
    });
    const evalResult = evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('good_deal');

    const headline = formatVerdictHeadline(evalResult, 'menu');
    expect(headline.badgeLabel).toBe('GOOD DEAL');
    expect(headline.priceText).toBe('~$21 menu');
  });

  it('caps sub-4.2★ spots at fair even if cheap', () => {
    const place = makePlace({
      rating: '3.7',
      review_count: '400',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 11,
        key_dishes: [{ name: 'Tacos', price: 9, window: 'all_day' }],
      },
    });
    const evalResult = evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('fair');
  });

  it('classifies inactive HH-only priced venues as inactive_hh', () => {
    const place = makePlace({
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: null,
        hh_meal_price_usd: 12,
        key_dishes: [{ name: 'Wings', price: 8, window: 'happy_hour' }],
      },
    });
    const evalResult = evaluateMealValue(place, false, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('inactive_hh');
  });

  it('classifies unpriced HH venues as info_only', () => {
    const place = makePlace({
      value_menu: undefined,
      menu_summary: '$5 drafts and $2 oysters',
    });
    const evalResult = evaluateMealValue(place, true, DEFAULT_TIER_BENCHMARKS);
    expect(classifyDealVerdict(evalResult)).toBe('info_only');
  });

  it('evaluates menu_data.csv-only HH venues (like Dunedin) with honest HH item pricing', () => {
    const dunedin = makePlace({
      restaurant_name: 'Dunedin New Zealand Eats',
      happy_hour_times: 'Wednesday: 3:00 PM - 6:00 PM',
      rating: '4.5',
      review_count: '1465',
      value_menu: undefined,
      cheapest_drink: 'Any Draft Beer',
      cheapest_drink_price: 7,
      cheapest_food: 'NZ Onion Dip',
      cheapest_food_price: 9,
      menu_summary: "$9 NZ Onion Dip, $10 Fish N' Chips, $7 Draft Beer and Cocktails",
    });

    const activeEval = evaluateMealValue(dunedin, true, DEFAULT_TIER_BENCHMARKS);
    expect(activeEval.hasHhItemPrices).toBe(true);
    expect(activeEval.hhMenuMinPrice).toBe(7);
    expect(classifyDealVerdict(activeEval)).toBe('good_deal');
    const activeHeadline = formatVerdictHeadline(activeEval, 'all_in');
    expect(activeHeadline.badgeLabel).toBe('GOOD DEAL');
    expect(activeHeadline.priceText).toBe('HH from $7');

    // Outside HH hours (e.g. 9:15 PM), still priced as inactive_hh so it stays visible on map
    const inactiveEval = evaluateMealValue(dunedin, false, DEFAULT_TIER_BENCHMARKS);
    expect(inactiveEval.hasHhItemPrices).toBe(true);
    expect(classifyDealVerdict(inactiveEval)).toBe('inactive_hh');
    const inactiveHeadline = formatVerdictHeadline(inactiveEval, 'all_in');
    expect(inactiveHeadline.badgeLabel).toBe('HH LATER');
    expect(inactiveHeadline.priceText).toBe('HH from $7');
  });
});

describe('getTodayHappyHourWindow', () => {
  it('returns concise window for current day and empty string when closed', () => {
    // Thursday Dec 17 2026, 5:00 PM
    const thu5pm = new Date(2026, 11, 17, 17, 0, 0);
    const times = 'Wednesday: 3:00 PM - 6:00 PM | Thursday: 4:00 PM - 7:00 PM | Friday: Closed';
    expect(getTodayHappyHourWindow(times, thu5pm)).toBe('4:00 PM - 7:00 PM');

    const fri5pm = new Date(2026, 11, 18, 17, 0, 0);
    expect(getTodayHappyHourWindow(times, fri5pm)).toBe('');
  });
});
