import { DiningTier, HappyHourPlace, TierBenchmarks } from '@/types/happy-hour';

export const DEFAULT_TIER_BENCHMARKS: TierBenchmarks = {
  quick: 15,
  casual: 24,
  upscale: 40,
};

export const BAYESIAN_PRIOR_RATING = 4.3;
export const BAYESIAN_PRIOR_REVIEWS = 150;
export const VALUE_QUALITY_FLOOR = 4.2;

export const SD_SALES_TAX_RATE = 0.0775;
export const SIT_DOWN_TIP_RATE = 0.18;
export const QUICK_COUNTER_TIP_RATE = 0.10;

export type PriceDisplayMode = 'all_in' | 'menu';

export function getTipPercent(tier: DiningTier): number {
  return tier === 'quick' ? Math.round(QUICK_COUNTER_TIP_RATE * 100) : Math.round(SIT_DOWN_TIP_RATE * 100);
}

export function getAllInMultiplier(tier: DiningTier): number {
  const tip = tier === 'quick' ? QUICK_COUNTER_TIP_RATE : SIT_DOWN_TIP_RATE;
  return 1 + SD_SALES_TAX_RATE + tip;
}

export function computeAllInPrice(menuPrice: number, tier: DiningTier): number {
  return Math.round(menuPrice * getAllInMultiplier(tier) * 100) / 100;
}

export interface MealValueEvaluation {
  hasValueData: boolean;
  /** True when venue has menu_data.csv cheapest_food_price / cheapest_drink_price without full value_menu */
  hasHhItemPrices: boolean;
  hhMenuMinPrice: number | null;
  hhFoodPrice: number | null;
  hhDrinkPrice: number | null;
  isHhItemPriceInactive: boolean;
  tier: DiningTier;
  tierLabel: string;
  bayesianRating: number;
  rawRating: number;
  reviewCount: number;
  passesQualityFloor: boolean;
  /** Real meal price currently relevant (uses HH meal price when HH is active & cheaper) */
  effectiveMealPrice: number | null;
  allDayMealPrice: number | null;
  hhMealPrice: number | null;
  isUsingHhPrice: boolean;
  /** True when the only parsed meal price is a Happy Hour deal that is currently NOT active */
  isHhPriceInactive: boolean;
  /** Expected neighborhood meal price for this dining tier & quality */
  expectedPrice: number;
  /** Positive dollar savings vs expected benchmark (expectedPrice - effectiveMealPrice) */
  dollarSavings: number | null;
  /** Fraction below expected price; used ONLY for internal ranking, never displayed as a score */
  pctBelowParity: number | null;
  /** True when an upscale ($$$/$$$$) room offers a sub-$24 HH meal */
  isUpscaleSteal: boolean;
  /** Internal hidden ranking key (higher = stronger value) */
  internalRank: number;
}

export function getTierLabel(tier: DiningTier): string {
  switch (tier) {
    case 'quick':
      return 'Quick / Counter';
    case 'casual':
      return 'Sit-Down';
    case 'upscale':
      return 'Upscale';
  }
}

/**
 * Bayesian-adjusted rating shrinks sparse review counts toward the San Diego
 * mean (4.3★) so a 4.5★ workhorse with 5,000 reviews beats a 4.8★ with 15.
 */
export function computeBayesianRating(rating: number, reviewCount: number): number {
  if (!Number.isFinite(rating) || rating <= 0) return 0;
  const v = Math.max(0, Number.isFinite(reviewCount) ? reviewCount : 0);
  return (
    (v / (v + BAYESIAN_PRIOR_REVIEWS)) * rating +
    (BAYESIAN_PRIOR_REVIEWS / (v + BAYESIAN_PRIOR_REVIEWS)) * BAYESIAN_PRIOR_RATING
  );
}

const QUICK_COUNTER_NAME_RE =
  /\b(coffee|roasters?|caf[eé]|deli|bakery|juicery|tacos?|express|xpress|market|bistro\s*cafe|donut|bagel|sandwich)\b/i;

export function inferDiningTier(place: HappyHourPlace): DiningTier {
  const pl = (place.price_level || '').toUpperCase();
  if (pl === 'PRICE_LEVEL_EXPENSIVE' || pl === 'PRICE_LEVEL_VERY_EXPENSIVE') {
    return 'upscale';
  }
  // Counter/cafe/deli/$ spots should compete against Quick/Counter ($15),
  // never against full-service Sit-Down ($24) benchmarks.
  if (pl === 'PRICE_LEVEL_INEXPENSIVE' || QUICK_COUNTER_NAME_RE.test(place.restaurant_name || '')) {
    return 'quick';
  }
  const mp = place.value_menu?.meal_price_usd;
  // Prevent $$ venues with moderate entrées from borrowing the $$$ ($40+) Upscale benchmark
  if (pl === 'PRICE_LEVEL_MODERATE' && (typeof mp !== 'number' || mp < 28)) {
    return 'casual';
  }
  if (place.value_menu?.dining_tier) {
    return place.value_menu.dining_tier;
  }
  if (typeof mp === 'number' && mp > 0) {
    if (mp >= 30) return 'upscale';
    if (mp <= 14) return 'quick';
  }
  return 'casual';
}

/**
 * Compute expected neighborhood meal price for a restaurant of a given dining
 * tier and Bayesian quality rating (+6% per +0.1★ above 4.3★, clamped).
 */
export function computeExpectedMealPrice(
  tier: DiningTier,
  bayesianRating: number,
  benchmarks: TierBenchmarks = DEFAULT_TIER_BENCHMARKS,
): number {
  const base = benchmarks[tier] ?? DEFAULT_TIER_BENCHMARKS.casual;
  const delta = bayesianRating > 0 ? (bayesianRating - BAYESIAN_PRIOR_RATING) * 0.6 : 0;
  const clampedDelta = Math.max(-0.15, Math.min(0.25, delta));
  return Math.round(base * (1 + clampedDelta));
}

/**
 * Dynamically compute tier medians from loaded restaurants when enough parsed
 * samples exist, falling back cleanly to San Diego Downtown defaults.
 */
export function computeTierBenchmarks(restaurants: HappyHourPlace[]): TierBenchmarks {
  const buckets: Record<DiningTier, number[]> = { quick: [], casual: [], upscale: [] };
  for (const r of restaurants) {
    const vm = r.value_menu;
    if (vm?.meal_price_usd && vm.meal_price_usd > 0) {
      buckets[vm.dining_tier].push(vm.meal_price_usd);
    }
  }
  const median = (vals: number[], fallback: number) => {
    if (vals.length < 8) return fallback;
    const sorted = [...vals].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const raw = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    return Math.round(raw);
  };
  return {
    quick: Math.max(14, median(buckets.quick, DEFAULT_TIER_BENCHMARKS.quick)),
    casual: Math.max(22, median(buckets.casual, DEFAULT_TIER_BENCHMARKS.casual)),
    upscale: Math.max(38, median(buckets.upscale, DEFAULT_TIER_BENCHMARKS.upscale)),
  };
}

/**
 * Evaluate a restaurant's concrete dollar value against its expected tier+quality
 * benchmark. Produces real dollar figures for display and a hidden rank for sorting.
 */
export function evaluateMealValue(
  place: HappyHourPlace,
  isHappyHourActiveNow: boolean,
  benchmarks: TierBenchmarks = DEFAULT_TIER_BENCHMARKS,
): MealValueEvaluation {
  const rawRating = parseFloat(place.rating || '') || 0;
  const reviewCount = parseInt(place.review_count || '', 10) || 0;
  const bayesianRating = computeBayesianRating(rawRating, reviewCount);
  const passesQualityFloor = rawRating > 0 && bayesianRating >= VALUE_QUALITY_FLOOR;

  const tier = inferDiningTier(place);
  const expectedPrice = computeExpectedMealPrice(tier, bayesianRating, benchmarks);

  const vm = place.value_menu;
  const allDayMealPrice =
    vm?.meal_price_usd && vm.meal_price_usd > 0 ? Math.round(vm.meal_price_usd * 100) / 100 : null;
  const hhMealPrice =
    vm?.hh_meal_price_usd && vm.hh_meal_price_usd > 0
      ? Math.round(vm.hh_meal_price_usd * 100) / 100
      : null;

  let effectiveMealPrice: number | null = null;
  let isUsingHhPrice = false;

  if (isHappyHourActiveNow && hhMealPrice !== null) {
    if (allDayMealPrice === null || hhMealPrice < allDayMealPrice) {
      effectiveMealPrice = hhMealPrice;
      isUsingHhPrice = true;
    } else {
      effectiveMealPrice = allDayMealPrice;
    }
  } else if (allDayMealPrice !== null) {
    effectiveMealPrice = allDayMealPrice;
  } else if (hhMealPrice !== null) {
    effectiveMealPrice = hhMealPrice;
    isUsingHhPrice = true;
  }

  const hasValueData = effectiveMealPrice !== null && (vm?.key_dishes?.length ?? 0) > 0;
  const hhFoodPrice =
    typeof place.cheapest_food_price === 'number' &&
    Number.isFinite(place.cheapest_food_price) &&
    place.cheapest_food_price > 0
      ? Math.round(place.cheapest_food_price * 100) / 100
      : null;
  const hhDrinkPrice =
    typeof place.cheapest_drink_price === 'number' &&
    Number.isFinite(place.cheapest_drink_price) &&
    place.cheapest_drink_price > 0
      ? Math.round(place.cheapest_drink_price * 100) / 100
      : null;
  const hhPrices = [hhFoodPrice, hhDrinkPrice].filter((v): v is number => v !== null);
  const hhMenuMinPrice = hhPrices.length > 0 ? Math.min(...hhPrices) : null;
  const hasHhItemPrices = !hasValueData && hhMenuMinPrice !== null;
  const hasAnyHhSchedule = Boolean(place.happy_hour_times && place.happy_hour_times.trim() !== '');
  const isHhItemPriceInactive = hasHhItemPrices && hasAnyHhSchedule && !isHappyHourActiveNow;

  const isHhPriceInactive = isUsingHhPrice && !isHappyHourActiveNow;
  const dollarSavings =
    effectiveMealPrice !== null ? Math.round(expectedPrice - effectiveMealPrice) : null;
  const pctBelowParity =
    effectiveMealPrice !== null && expectedPrice > 0
      ? (expectedPrice - effectiveMealPrice) / expectedPrice
      : null;

  const isUpscaleSteal =
    tier === 'upscale' && hhMealPrice !== null && hhMealPrice <= 24;

  // Internal hidden sort rank (never surfaced to user)
  let internalRank = -999;
  if (hasValueData && pctBelowParity !== null) {
    // Confidence multiplier rewards well-reviewed, higher-rated places gently
    const qualityFactor = passesQualityFloor ? 1 + (bayesianRating - VALUE_QUALITY_FLOOR) * 0.5 : 0.25;
    // Slight bonus if HH deal is active right now; demote ended HH-only spots below live All-Day meals
    const liveBonus = isUsingHhPrice && isHappyHourActiveNow ? 0.05 : 0;
    const inactiveHhPenalty = isHhPriceInactive ? 0.55 : 0;
    internalRank = (pctBelowParity + liveBonus) * qualityFactor - inactiveHhPenalty;
  } else if (hasHhItemPrices && hhMenuMinPrice !== null) {
    const qualityFactor = passesQualityFloor ? 1 + (bayesianRating - VALUE_QUALITY_FLOOR) * 0.35 : 0.25;
    const cheapness = Math.max(0, (12 - hhMenuMinPrice) / 24);
    internalRank = cheapness * qualityFactor - (isHhItemPriceInactive ? 0.45 : 0);
  }

  return {
    hasValueData,
    hasHhItemPrices,
    hhMenuMinPrice,
    hhFoodPrice,
    hhDrinkPrice,
    isHhItemPriceInactive,
    tier,
    tierLabel: getTierLabel(tier),
    bayesianRating,
    rawRating,
    reviewCount,
    passesQualityFloor,
    effectiveMealPrice,
    allDayMealPrice,
    hhMealPrice,
    isUsingHhPrice,
    isHhPriceInactive,
    expectedPrice,
    dollarSavings,
    pctBelowParity,
    isUpscaleSteal,
    internalRank,
  };
}

/** Format a whole-dollar meal estimate like "~$15" */
export function formatMealBadgePrice(price: number): string {
  return `~$${Math.round(price)}`;
}

/** Format an exact dish price like "$13.50" or "$14" */
export function formatDishPrice(price: number): string {
  return Number.isInteger(price) ? `$${price}` : `$${price.toFixed(2)}`;
}

export type DealVerdict = 'steal' | 'good_deal' | 'fair' | 'inactive_hh' | 'info_only';

export const DEAL_VERDICT_PRIORITY: Record<DealVerdict, number> = {
  steal: 4,
  good_deal: 3,
  fair: 2,
  inactive_hh: 1,
  info_only: 0,
};

/**
 * Calibrated deal quality verdict (Axis 1) separated cleanly from live HH status (Axis 2).
 * Thresholds are calibrated to San Diego Hours real dataset quantiles:
 * - Steal (~top 22%): >=4.2★ Bayes AND (>=30% below peer avg & >=$5 menu savings, OR active/all-day $$$ HH <=$24)
 * - Good Deal (p50-p75): >=4.2★ Bayes AND (>=12% below peer avg OR >=$3 menu savings)
 * - Fair: remaining priced spots (including <4.2★ spots capped here)
 * - Inactive HH: priced only via Happy Hour when HH is not currently active
 * - Info Only: no parsed menu meal price
 */
export function classifyDealVerdict(evaluation: MealValueEvaluation): DealVerdict {
  // Path A: Full value_menu meal evaluation
  if (evaluation.hasValueData && evaluation.effectiveMealPrice !== null) {
    if (evaluation.isHhPriceInactive) {
      return 'inactive_hh';
    }
    if (
      evaluation.passesQualityFloor &&
      evaluation.pctBelowParity !== null &&
      evaluation.dollarSavings !== null
    ) {
      const isLiveUpscaleSteal =
        evaluation.isUpscaleSteal &&
        evaluation.isUsingHhPrice &&
        !evaluation.isHhPriceInactive &&
        evaluation.effectiveMealPrice <= 24;
      if (
        ((evaluation.pctBelowParity >= 0.3 && evaluation.dollarSavings >= 5) ||
          isLiveUpscaleSteal) &&
        evaluation.effectiveMealPrice <= 24
      ) {
        return 'steal';
      }
      if (evaluation.pctBelowParity >= 0.12 && evaluation.dollarSavings >= 3) {
        return 'good_deal';
      }
    }
    return 'fair';
  }

  // Path B: menu_data.csv Happy Hour item pricing (190+ spots incl. Dunedin)
  if (evaluation.hasHhItemPrices && evaluation.hhMenuMinPrice !== null) {
    if (evaluation.isHhItemPriceInactive) {
      return 'inactive_hh';
    }
    if (evaluation.passesQualityFloor) {
      const cheapDrink = evaluation.hhDrinkPrice !== null && evaluation.hhDrinkPrice <= 5;
      const cheapFood = evaluation.hhFoodPrice !== null && evaluation.hhFoodPrice <= 7;
      if ((cheapDrink && cheapFood) || (evaluation.hhMenuMinPrice <= 4 && evaluation.hhDrinkPrice !== null && evaluation.hhFoodPrice !== null)) {
        return 'steal';
      }
      if (
        (evaluation.hhDrinkPrice !== null && evaluation.hhDrinkPrice <= 7) ||
        (evaluation.hhFoodPrice !== null && evaluation.hhFoodPrice <= 9)
      ) {
        return 'good_deal';
      }
    }
    return 'fair';
  }

  return 'info_only';
}

export interface DealVerdictHeadline {
  verdict: DealVerdict;
  badgeLabel: string;
  priceText: string;
  comparisonText: string;
}

/**
 * Plain-English verdict copy for SpotDetailCard & TopDealsSheet.
 * Scales both meal price and expected peer average consistently in All-In mode.
 */
export function formatVerdictHeadline(
  evaluation: MealValueEvaluation,
  priceMode: PriceDisplayMode = 'all_in',
): DealVerdictHeadline {
  const verdict = classifyDealVerdict(evaluation);
  const isAllIn = priceMode === 'all_in';
  const unitLabel = isAllIn ? 'all-in' : 'menu';

  // Path B: menu_data.csv HH item prices (honest starting item price, never fake full-meal math)
  if (evaluation.hasHhItemPrices && evaluation.hhMenuMinPrice !== null) {
    const minStr = formatDishPrice(evaluation.hhMenuMinPrice);
    const parts: string[] = [];
    if (evaluation.hhFoodPrice !== null) parts.push(`${formatDishPrice(evaluation.hhFoodPrice)} food`);
    if (evaluation.hhDrinkPrice !== null) parts.push(`${formatDishPrice(evaluation.hhDrinkPrice)} drinks`);
    const summaryDetail = parts.join(' · ');

    if (verdict === 'inactive_hh') {
      return {
        verdict,
        badgeLabel: 'HH LATER',
        priceText: `HH from ${minStr}`,
        comparisonText: summaryDetail ? `${summaryDetail} during HH` : 'Available during Happy Hour',
      };
    }
    const badgeLabel =
      verdict === 'steal' ? 'STEAL' : verdict === 'good_deal' ? 'GOOD DEAL' : 'TYPICAL';
    return {
      verdict,
      badgeLabel,
      priceText: `HH from ${minStr}`,
      comparisonText: summaryDetail || 'Happy Hour specials',
    };
  }

  if (verdict === 'info_only' || evaluation.effectiveMealPrice === null) {
    return {
      verdict: 'info_only',
      badgeLabel: 'HH HOURS',
      priceText: '',
      comparisonText: 'Happy hour specials — tap Menu for prices',
    };
  }

  const shownPrice = Math.round(
    isAllIn
      ? computeAllInPrice(evaluation.effectiveMealPrice, evaluation.tier)
      : evaluation.effectiveMealPrice,
  );
  const shownExpected = Math.round(
    isAllIn
      ? computeAllInPrice(evaluation.expectedPrice, evaluation.tier)
      : evaluation.expectedPrice,
  );
  const shownSavings = shownExpected - shownPrice;
  const priceText = `~$${shownPrice} ${unitLabel}`;

  if (verdict === 'inactive_hh') {
    return {
      verdict,
      badgeLabel: 'HH LATER',
      priceText: `~$${shownPrice} HH ${unitLabel}`,
      comparisonText: `During Happy Hour (typical ${evaluation.tierLabel}: $${shownExpected})`,
    };
  }

  if (verdict === 'steal') {
    return {
      verdict,
      badgeLabel: 'STEAL',
      priceText,
      comparisonText:
        shownSavings > 0
          ? `Save ~$${shownSavings} vs ${evaluation.tierLabel}`
          : `Upscale Happy Hour steal`,
    };
  }

  if (verdict === 'good_deal') {
    return {
      verdict,
      badgeLabel: 'GOOD DEAL',
      priceText,
      comparisonText:
        shownSavings > 0
          ? `Save ~$${shownSavings} vs ${evaluation.tierLabel}`
          : `Below ${evaluation.tierLabel} avg ($${shownExpected})`,
    };
  }

  return {
    verdict: 'fair',
    badgeLabel: 'TYPICAL',
    priceText,
    comparisonText:
      shownSavings >= 2
        ? `Save ~$${shownSavings} vs ${evaluation.tierLabel} ($${shownExpected})`
        : shownSavings <= -3
          ? `Above ${evaluation.tierLabel} avg ($${shownExpected})`
          : `Near ${evaluation.tierLabel} avg ($${shownExpected})`,
  };
}

