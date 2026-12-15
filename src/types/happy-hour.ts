export type DiningTier = 'quick' | 'casual' | 'upscale';

export type DishWindow = 'all_day' | 'lunch' | 'happy_hour';

export interface ValueDish {
  name: string;
  price: number;
  window: DishWindow;
  note?: string;
}

export interface ValueMenuData {
  dining_tier: DiningTier;
  meal_price_usd?: number | null;
  hh_meal_price_usd?: number | null;
  menu_source_url?: string;
  freshness_date?: string;
  key_dishes: ValueDish[];
}

export interface TierBenchmarks {
  quick: number;
  casual: number;
  upscale: number;
}

export interface HappyHourPlace {
  restaurant_name: string;
  address: string;
  phone_number: string;
  website_url: string;
  happy_hour_times: string;
  regular_hours: string;
  rating: string;
  review_count: string;
  price_level: string;
  source: string;
  freshness_date: string;
  latitude?: string;
  longitude?: string;
  place_id?: string;
  neighborhood?: string;
  distance?: number; // in miles, calculated at runtime
  // Google Maps data
  google_maps_url?: string;
  generative_summary?: string;
  // Menu data
  cheapest_drink?: string;
  cheapest_drink_price?: number;
  cheapest_food?: string;
  cheapest_food_price?: number;
  menu_summary?: string;
  menu_url?: string;
  // Value dining data (parsed full menu + HH meal pricing)
  value_menu?: ValueMenuData;
}

export interface ParsedHappyHour {
  day: string;
  startTime: string;
  endTime: string;
  isSecondSession?: boolean;
  startTime2?: string;
  endTime2?: string;
}
