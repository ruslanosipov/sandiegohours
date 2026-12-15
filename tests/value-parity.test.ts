import { describe, it, expect } from 'vitest';
import {
  computeBayesianRating,
  computeExpectedMealPrice,
  computeTierBenchmarks,
  evaluateMealValue,
  formatDishPrice,
  formatMealBadgePrice,
} from '@/lib/value-parity';
import { HappyHourPlace } from '@/types/happy-hour';

function makePlace(overrides: Partial<HappyHourPlace> = {}): HappyHourPlace {
  return {
    restaurant_name: 'Test Spot',
    address: '500 Fifth Ave, San Diego, CA 92101',
    phone_number: '',
    website_url: 'https://example.com',
    happy_hour_times: '',
    regular_hours: '',
    rating: '4.5',
    review_count: '2000',
    price_level: 'PRICE_LEVEL_MODERATE',
    source: 'Google',
    freshness_date: '2026-12-14',
    ...overrides,
  };
}

describe('value-parity engine', () => {
  it('shrinks sparse review counts toward 4.3★ Bayesian prior', () => {
    const highVolume = computeBayesianRating(4.5, 5000);
    const tinySample = computeBayesianRating(4.8, 15);
    expect(highVolume).toBeGreaterThan(4.48);
    expect(tinySample).toBeLessThan(4.36);
    expect(highVolume).toBeGreaterThan(tinySample);
  });

  it('computes realistic expected prices by tier and quality', () => {
    const casualAvg = computeExpectedMealPrice('casual', 4.3);
    const casualTop = computeExpectedMealPrice('casual', 4.6);
    const upscaleAvg = computeExpectedMealPrice('upscale', 4.3);
    expect(casualAvg).toBe(24);
    expect(casualTop).toBeGreaterThan(casualAvg);
    expect(upscaleAvg).toBe(40);
  });

  it('uses HH meal price when HH is active and cheaper, else all-day price', () => {
    const laPuerta = makePlace({
      restaurant_name: 'La Puerta',
      rating: '4.5',
      review_count: '5500',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 16.5,
        hh_meal_price_usd: 14,
        key_dishes: [{ name: 'Carnitas Plate', price: 16.5, window: 'all_day' }],
      },
    });

    const duringHH = evaluateMealValue(laPuerta, true);
    expect(duringHH.effectiveMealPrice).toBe(14);
    expect(duringHH.isUsingHhPrice).toBe(true);
    expect(duringHH.dollarSavings).toBeGreaterThanOrEqual(10);

    const outsideHH = evaluateMealValue(laPuerta, false);
    expect(outsideHH.effectiveMealPrice).toBe(16.5);
    expect(outsideHH.isUsingHhPrice).toBe(false);
  });

  it('flags upscale HH steals and enforces the 4.2★ quality floor', () => {
    const lionfish = makePlace({
      restaurant_name: 'Lionfish',
      rating: '4.3',
      review_count: '918',
      price_level: 'PRICE_LEVEL_EXPENSIVE',
      value_menu: {
        dining_tier: 'upscale',
        meal_price_usd: 42,
        hh_meal_price_usd: 18,
        key_dishes: [{ name: 'Oysters', price: 1.5, window: 'happy_hour' }],
      },
    });
    const evalLion = evaluateMealValue(lionfish, true);
    expect(evalLion.isUpscaleSteal).toBe(true);
    expect(evalLion.passesQualityFloor).toBe(true);
    expect(evalLion.dollarSavings).toBe(22);

    const badCheap = makePlace({
      restaurant_name: 'Bad Trap',
      rating: '3.6',
      review_count: '800',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 12,
        key_dishes: [{ name: 'Frozen Burger', price: 12, window: 'all_day' }],
      },
    });
    const evalBad = evaluateMealValue(badCheap, false);
    expect(evalBad.passesQualityFloor).toBe(false);
    expect(evalBad.internalRank).toBeLessThan(evalLion.internalRank);
  });

  it('formats meal and dish dollar strings cleanly', () => {
    expect(formatMealBadgePrice(14.6)).toBe('~$15');
    expect(formatDishPrice(14)).toBe('$14');
    expect(formatDishPrice(13.5)).toBe('$13.50');
  });

  it('computes dynamic tier benchmarks when enough samples exist', () => {
    const places = Array.from({ length: 9 }, (_, i) =>
      makePlace({
        value_menu: {
          dining_tier: 'casual',
          meal_price_usd: 18 + i,
          key_dishes: [{ name: 'Dish', price: 18 + i, window: 'all_day' }],
        },
      }),
    );
    const bm = computeTierBenchmarks(places);
    expect(bm.casual).toBe(22);
    expect(bm.upscale).toBe(40); // default fallback
  });

  it('computes tier-aware All-In (7.75% SD tax + 18% sit-down / 10% quick tip) prices', async () => {
    const mod = await import('@/lib/value-parity');
    expect(mod.computeAllInPrice(14, 'casual')).toBeCloseTo(17.61, 1);
    expect(mod.computeAllInPrice(14, 'quick')).toBeCloseTo(16.49, 1);
    expect(mod.computeAllInPrice(40, 'upscale')).toBeCloseTo(50.3, 1);
  });

  it('demotes ended HH-only spots below available All-Day meals and caps $$ venues under $28 to casual', () => {
    const endedHhOnly = makePlace({
      restaurant_name: 'Coin-Op',
      rating: '4.4',
      review_count: '1200',
      happy_hour_times: 'Monday: 3:00 PM - 5:00 PM',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: null,
        hh_meal_price_usd: 10,
        key_dishes: [{ name: 'Pizza Pie', price: 10, window: 'happy_hour' }],
      },
    });
    const allDayHero = makePlace({
      restaurant_name: 'Working Class',
      rating: '4.6',
      review_count: '900',
      value_menu: {
        dining_tier: 'casual',
        meal_price_usd: 14,
        hh_meal_price_usd: null,
        key_dishes: [{ name: 'Working Class Burger', price: 12, window: 'all_day' }],
      },
    });
    const evalEnded = evaluateMealValue(endedHhOnly, false);
    const evalAllDay = evaluateMealValue(allDayHero, false);
    expect(evalEnded.isHhPriceInactive).toBe(true);
    expect(evalAllDay.internalRank).toBeGreaterThan(evalEnded.internalRank);

    const moderateVenue = makePlace({
      restaurant_name: 'Vincenzo Cucina',
      price_level: 'PRICE_LEVEL_MODERATE',
      value_menu: {
        dining_tier: 'upscale',
        meal_price_usd: 18,
        key_dishes: [{ name: 'Breakfast', price: 18, window: 'all_day' }],
      },
    });
    expect(evaluateMealValue(moderateVenue, false).tier).toBe('casual');
  });
});
