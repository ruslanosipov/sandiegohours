"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { HappyHourPlace, TierBenchmarks } from "@/types/happy-hour";
import { hasHappyHour, isHappyHourActive } from "@/lib/happy-hour-utils";
import { calculateDistance } from "@/lib/distance-utils";
import {
  DEAL_VERDICT_PRIORITY,
  DEFAULT_TIER_BENCHMARKS,
  DealVerdict,
  MealValueEvaluation,
  PriceDisplayMode,
  classifyDealVerdict,
  computeAllInPrice,
  evaluateMealValue,
} from "@/lib/value-parity";
import {
  COVERAGE_THRESHOLD,
  NEIGHBORHOODS,
  getNeighborhoodById,
  getNeighborhoodId,
  getNeighborhoodLabel,
  getNeighborhoodPath,
  matchesNeighborhood,
} from "../data/neighborhoods";
import RestaurantMap, { MapBoundsBox, MapFocusTarget, MapVenueItem } from "./RestaurantMap";
import SpotDetailCard from "./SpotDetailCard";
import TopDealsSheet, { RankedSpotItem, SheetSortOption } from "./TopDealsSheet";
import FiltersPopover, { TierFilterOption } from "./FiltersPopover";

export type FinderMode = "value" | "happy_hour" | "all";

interface HappyHourFinderProps {
  restaurants: HappyHourPlace[];
  /** Pre-selected neighborhood ID (used on dedicated /happy-hours/[slug] pages) */
  initialNeighborhood?: string;
  /** Pre-computed covered neighborhood IDs */
  coveredNeighborhoodIds?: string[];
  /** When true, neighborhood links navigate to dedicated /happy-hours/[slug] routes */
  neighborhoodLinkMode?: boolean;
  /** Optional URL to lazy-load full CSV (all 2,195 places) when user toggles Include All */
  allPlacesCsvUrl?: string;
  /** Tier median benchmarks computed from parsed menus */
  tierBenchmarks?: TierBenchmarks;
  /** Kept optional for backwards prop compatibility */
  initialMode?: FinderMode;
  /** Kept optional for backwards prop compatibility */
  headerStats?: string;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TOP_DEALS_CAP = 8;

function getPlaceKey(place: HappyHourPlace, fallbackIdx: number): string {
  return place.place_id?.trim() || `${place.restaurant_name}__${place.address || fallbackIdx}`;
}

function formatCompactTimeButton(day: string, time24: string, isCustom: boolean): string {
  if (!isCustom) return "Now";
  const shortDay = day.slice(0, 3);
  const hour = parseInt(time24.split(":")[0] || "12", 10);
  const suffix = hour >= 12 ? "p" : "a";
  const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${shortDay} ${h12}${suffix}`;
}

export default function HappyHourFinder({
  restaurants,
  initialNeighborhood,
  coveredNeighborhoodIds,
  neighborhoodLinkMode = false,
  allPlacesCsvUrl,
  tierBenchmarks = DEFAULT_TIER_BENCHMARKS,
}: HappyHourFinderProps) {
  // Hydration-safe time initialization
  const [selectedDay, setSelectedDay] = useState<string>("Monday");
  const [selectedTime, setSelectedTime] = useState<string>("12:00");
  const [isCustomTime, setIsCustomTime] = useState<boolean>(false);

  // Quick chip filters
  const [liveHhOnly, setLiveHhOnly] = useState<boolean>(false);
  const [stealsOnly, setStealsOnly] = useState<boolean>(false);
  const [maxMealPrice, setMaxMealPrice] = useState<number | null>(null);
  const [upscaleDealsOnly, setUpscaleDealsOnly] = useState<boolean>(false);

  // Secondary popover filters
  const [priceMode, setPriceMode] = useState<PriceDisplayMode>("all_in");
  const [tierFilter, setTierFilter] = useState<TierFilterOption>("all");
  // Show ALL San Diego places by default so nothing is mysteriously missing; user can toggle deals-only anytime
  const [dealsOnly, setDealsOnly] = useState<boolean>(false);

  // Search & area
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchCommitted, setSearchCommitted] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [selectedNeighborhood, setSelectedNeighborhood] = useState<string | undefined>(
    initialNeighborhood,
  );

  // Overlays & selection
  const [selectedPlaceKey, setSelectedPlaceKey] = useState<string | null>(null);
  const [topDealsOpen, setTopDealsOpen] = useState<boolean>(false);
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);
  const [sheetSortBy, setSheetSortBy] = useState<SheetSortOption>("value");
  const [mapBounds, setMapBounds] = useState<MapBoundsBox | null>(null);

  // Focus camera target (initialized to neighborhood bounds if provided)
  const focusSeqRef = useRef(1);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget>(() => {
    if (initialNeighborhood) {
      const n = getNeighborhoodById(initialNeighborhood);
      if (n) {
        return {
          type: "bounds",
          bounds: [
            [n.south, n.west],
            [n.north, n.east],
          ],
          seq: 1,
        };
      }
    }
    return null;
  });

  // Geolocation
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationLoading, setLocationLoading] = useState<boolean>(false);

  // Lazy-loaded full CSV places
  const [extraPlaces, setExtraPlaces] = useState<HappyHourPlace[] | null>(null);
  const [loadingExtraPlaces, setLoadingExtraPlaces] = useState<boolean>(false);
  const loadingExtraPlacesRef = useRef<boolean>(false);

  // Initialize live local time on client mount
  const syncTimeToNow = useCallback(() => {
    const now = new Date();
    setSelectedDay(DAYS[now.getDay()]);
    setSelectedTime(`${now.getHours().toString().padStart(2, "0")}:00`);
    setIsCustomTime(false);
  }, []);

  useEffect(() => {
    syncTimeToNow();
  }, [syncTimeToNow]);

  // Esc key closes open overlays cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (filtersOpen) setFiltersOpen(false);
        else if (topDealsOpen) setTopDealsOpen(false);
        else if (selectedPlaceKey) setSelectedPlaceKey(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filtersOpen, topDealsOpen, selectedPlaceKey]);

  // Background-load remaining non-HH/non-value places from full CSV on mount so ALL San Diego spots appear on the map
  useEffect(() => {
    if (!allPlacesCsvUrl || extraPlaces !== null || loadingExtraPlacesRef.current) {
      return;
    }
    let cancelled = false;
    loadingExtraPlacesRef.current = true;
    setLoadingExtraPlaces(true);
    fetch(allPlacesCsvUrl)
      .then((res) => (res.ok ? res.text() : ""))
      .then((csvText) => {
        if (cancelled || !csvText) return;
        const parsed = Papa.parse<HappyHourPlace>(csvText, {
          header: true,
          skipEmptyLines: true,
        });
        const existingIds = new Set(restaurants.map((r) => r.place_id?.trim()).filter(Boolean));
        const existingNames = new Set(restaurants.map((r) => r.restaurant_name));
        const additions: HappyHourPlace[] = [];
        for (const row of parsed.data) {
          if (!row.restaurant_name) continue;
          const pid = row.place_id?.trim();
          if ((pid && existingIds.has(pid)) || existingNames.has(row.restaurant_name)) continue;
          const lat = parseFloat(row.latitude ?? "");
          const lng = parseFloat(row.longitude ?? "");
          const neighborhood = !isNaN(lat) && !isNaN(lng) ? getNeighborhoodId(lat, lng) : undefined;
          if (
            neighborhoodLinkMode &&
            initialNeighborhood &&
            !matchesNeighborhood(neighborhood, row.address, initialNeighborhood)
          ) {
            continue;
          }
          additions.push({ ...row, neighborhood });
        }
        setExtraPlaces(additions);
      })
      .catch(() => {
        if (!cancelled) setExtraPlaces([]);
      })
      .finally(() => {
        loadingExtraPlacesRef.current = false;
        if (!cancelled) setLoadingExtraPlaces(false);
      });
    return () => {
      cancelled = true;
      loadingExtraPlacesRef.current = false;
    };
  }, [
    allPlacesCsvUrl,
    extraPlaces,
    restaurants,
    neighborhoodLinkMode,
    initialNeighborhood,
  ]);

  const allLoadedRestaurants = useMemo(() => {
    if (!extraPlaces || extraPlaces.length === 0) return restaurants;
    return [...restaurants, ...extraPlaces];
  }, [restaurants, extraPlaces]);

  const selectedDateTime = useMemo(() => {
    const date = new Date();
    const dayIndex = DAYS.indexOf(selectedDay);
    const currentDayIndex = date.getDay();
    date.setDate(date.getDate() + (dayIndex - currentDayIndex));
    const [hours, minutes] = selectedTime.split(":").map(Number);
    date.setHours(hours || 0, minutes || 0, 0, 0);
    return date;
  }, [selectedDay, selectedTime]);

  const coveredNeighborhoodSet = useMemo(() => {
    if (coveredNeighborhoodIds && coveredNeighborhoodIds.length > 0) {
      return new Set(coveredNeighborhoodIds);
    }
    const counts = new Map<string, number>();
    for (const r of allLoadedRestaurants) {
      if (r.neighborhood) counts.set(r.neighborhood, (counts.get(r.neighborhood) ?? 0) + 1);
    }
    const covered = new Set<string>();
    for (const [id, count] of counts) {
      if (count >= COVERAGE_THRESHOLD) covered.add(id);
    }
    return covered;
  }, [coveredNeighborhoodIds, allLoadedRestaurants]);

  // Evaluate every loaded restaurant once per time/benchmark/location change
  const evaluatedSpots = useMemo(() => {
    const isAllIn = priceMode === "all_in";
    return allLoadedRestaurants.map((raw, idx) => {
      let restaurant = raw;
      if (userLocation) {
        const lat = parseFloat(raw.latitude || "");
        const lng = parseFloat(raw.longitude || "");
        if (!isNaN(lat) && !isNaN(lng)) {
          restaurant = {
            ...raw,
            distance: calculateDistance(userLocation.lat, userLocation.lng, lat, lng),
          };
        }
      }
      const key = getPlaceKey(restaurant, idx);
      const hasHH = hasHappyHour(restaurant);
      const isActive = hasHH && isHappyHourActive(restaurant.happy_hour_times, selectedDateTime);
      const evaluation: MealValueEvaluation = evaluateMealValue(
        restaurant,
        isActive,
        tierBenchmarks,
      );
      const verdict: DealVerdict = classifyDealVerdict(evaluation);
      const displayMealPrice =
        evaluation.hasValueData && evaluation.effectiveMealPrice !== null
          ? isAllIn
            ? computeAllInPrice(evaluation.effectiveMealPrice, evaluation.tier)
            : evaluation.effectiveMealPrice
          : null;
      const pinLabel =
        displayMealPrice !== null
          ? `$${Math.round(displayMealPrice)}`
          : evaluation.hasHhItemPrices && evaluation.hhMenuMinPrice !== null
            ? `$${Math.round(evaluation.hhMenuMinPrice)}+`
            : null;
      return { key, restaurant, hasHH, isActive, evaluation, verdict, displayMealPrice, pinLabel };
    });
  }, [allLoadedRestaurants, userLocation, selectedDateTime, tierBenchmarks, priceMode]);

  // Apply map-first filters (includes ALL places by default; dealsOnly opt-in)
  const filteredSpots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return evaluatedSpots.filter((item) => {
      const { restaurant, hasHH, isActive, evaluation, verdict, displayMealPrice } = item;

      // Neighborhood filter
      if (
        selectedNeighborhood &&
        !matchesNeighborhood(restaurant.neighborhood, restaurant.address, selectedNeighborhood)
      ) {
        return false;
      }

      // Search filter (matches name, address, neighborhood label, dishes, menu summary)
      if (q) {
        const areaLabel = restaurant.neighborhood
          ? getNeighborhoodLabel(restaurant.neighborhood).toLowerCase()
          : "";
        const dishMatch =
          restaurant.value_menu?.key_dishes?.some((d) => d.name.toLowerCase().includes(q)) ?? false;
        const textMatch =
          restaurant.restaurant_name.toLowerCase().includes(q) ||
          (restaurant.address || "").toLowerCase().includes(q) ||
          (restaurant.menu_summary || "").toLowerCase().includes(q) ||
          (restaurant.cheapest_food || "").toLowerCase().includes(q) ||
          (restaurant.cheapest_drink || "").toLowerCase().includes(q) ||
          areaLabel.includes(q) ||
          dishMatch;
        if (!textMatch) return false;
      }

      // Optional "Deals & happy hours only" filter
      if (dealsOnly && !q) {
        if (!evaluation.hasValueData && !evaluation.hasHhItemPrices && !hasHH) return false;
      }

      // Quick chip: Live HH
      if (liveHhOnly && !isActive) return false;

      // Quick chip: Steals Only
      if (stealsOnly && verdict !== "steal") return false;

      // Quick chip: Budget Cap (full meal price or HH food price)
      if (maxMealPrice !== null) {
        const comparablePrice = displayMealPrice ?? evaluation.hhFoodPrice;
        if (comparablePrice === null || comparablePrice > maxMealPrice) return false;
      }

      // Quick chip: $$$ Deals (upscale HH steals)
      if (upscaleDealsOnly && !evaluation.isUpscaleSteal) return false;

      // Secondary filter: Dining Tier
      if (tierFilter !== "all" && evaluation.tier !== tierFilter) return false;

      return true;
    });
  }, [
    evaluatedSpots,
    selectedNeighborhood,
    searchQuery,
    dealsOnly,
    liveHhOnly,
    stealsOnly,
    maxMealPrice,
    upscaleDealsOnly,
    tierFilter,
  ]);

  // Venues passed to Leaflet map
  const mapVenues: MapVenueItem[] = useMemo(
    () =>
      filteredSpots.map((item) => ({
        key: item.key,
        restaurant: item.restaurant,
        hasHH: item.hasHH,
        isActive: item.isActive,
        verdict: item.verdict,
        displayMealPrice: item.displayMealPrice,
        pinLabel: item.pinLabel,
      })),
    [filteredSpots],
  );

  // Instant search dropdown matches (top 5) when user types >= 2 chars
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return [...filteredSpots]
      .sort((a, b) => {
        const aStarts = a.restaurant.restaurant_name.toLowerCase().startsWith(q) ? 1 : 0;
        const bStarts = b.restaurant.restaurant_name.toLowerCase().startsWith(q) ? 1 : 0;
        if (aStarts !== bStarts) return bStarts - aStarts;
        const vp = DEAL_VERDICT_PRIORITY[b.verdict] - DEAL_VERDICT_PRIORITY[a.verdict];
        if (vp !== 0) return vp;
        return b.evaluation.bayesianRating - a.evaluation.bayesianRating;
      })
      .slice(0, 5);
  }, [filteredSpots, searchQuery]);

  // Currently selected spot (lookup across all evaluated spots so selection stays stable)
  const selectedSpot = useMemo(() => {
    if (!selectedPlaceKey) return null;
    return evaluatedSpots.find((s) => s.key === selectedPlaceKey) ?? null;
  }, [evaluatedSpots, selectedPlaceKey]);

  // Spots currently inside visible map bounds (for "Top Deals Here")
  const spotsInBounds = useMemo(() => {
    if (!mapBounds) return filteredSpots;
    const inBox = filteredSpots.filter((s) => {
      const lat = parseFloat(s.restaurant.latitude || "");
      const lng = parseFloat(s.restaurant.longitude || "");
      if (isNaN(lat) || isNaN(lng)) return false;
      return (
        lat >= mapBounds.south &&
        lat <= mapBounds.north &&
        lng >= mapBounds.west &&
        lng <= mapBounds.east
      );
    });
    return inBox;
  }, [filteredSpots, mapBounds]);

  // Ranked Top-8 deals for the optional on-demand peek sheet
  const topDealsInBounds: RankedSpotItem[] = useMemo(() => {
    const sorted = [...spotsInBounds].sort((a, b) => {
      if (sheetSortBy === "distance" && userLocation) {
        const da = a.restaurant.distance ?? Infinity;
        const db = b.restaurant.distance ?? Infinity;
        if (da !== db) return da - db;
      } else if (sheetSortBy === "name") {
        return a.restaurant.restaurant_name.localeCompare(b.restaurant.restaurant_name);
      }
      // Default: Best Deal (verdict priority -> internalRank -> active HH -> rating)
      const vp = DEAL_VERDICT_PRIORITY[b.verdict] - DEAL_VERDICT_PRIORITY[a.verdict];
      if (vp !== 0) return vp;
      if (b.evaluation.internalRank !== a.evaluation.internalRank) {
        return b.evaluation.internalRank - a.evaluation.internalRank;
      }
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.evaluation.bayesianRating - a.evaluation.bayesianRating;
    });

    return sorted.slice(0, TOP_DEALS_CAP).map((s) => ({
      key: s.key,
      restaurant: s.restaurant,
      evaluation: s.evaluation,
      verdict: s.verdict,
      isActive: s.isActive,
    }));
  }, [spotsInBounds, sheetSortBy, userLocation]);

  const goodOrStealInViewCount = useMemo(
    () =>
      spotsInBounds.filter((s) => s.verdict === "steal" || s.verdict === "good_deal").length ||
      spotsInBounds.length,
    [spotsInBounds],
  );

  // Handlers
  const handleSelectNeighborhood = useCallback((id?: string) => {
    setSelectedNeighborhood(id);
    setSelectedPlaceKey(null);
    focusSeqRef.current += 1;
    if (id) {
      const n = getNeighborhoodById(id);
      if (n) {
        setFocusTarget({
          type: "bounds",
          bounds: [
            [n.south, n.west],
            [n.north, n.east],
          ],
          seq: focusSeqRef.current,
        });
        return;
      }
    }
    setFocusTarget({ type: "fit_all", seq: focusSeqRef.current });
  }, []);

  const handleResetAll = useCallback(() => {
    setSearchQuery("");
    setSearchCommitted(false);
    setLiveHhOnly(false);
    setStealsOnly(false);
    setMaxMealPrice(null);
    setUpscaleDealsOnly(false);
    setTierFilter("all");
    setSelectedPlaceKey(null);
    setTopDealsOpen(false);
    setFiltersOpen(false);
    if (!neighborhoodLinkMode) {
      handleSelectNeighborhood(undefined);
    }
  }, [neighborhoodLinkMode, handleSelectNeighborhood]);

  const handleSelectPlaceFromMap = useCallback((key: string | null) => {
    setSelectedPlaceKey(key);
    if (key) {
      setTopDealsOpen(false);
      setFiltersOpen(false);
    }
  }, []);

  const handleSelectPlaceFromSheet = useCallback(
    (key: string) => {
      const match = evaluatedSpots.find((s) => s.key === key);
      setTopDealsOpen(false);
      setFiltersOpen(false);
      setSearchCommitted(true);
      setSelectedPlaceKey(key);
      if (match) {
        const lat = parseFloat(match.restaurant.latitude || "");
        const lng = parseFloat(match.restaurant.longitude || "");
        if (!isNaN(lat) && !isNaN(lng)) {
          focusSeqRef.current += 1;
          setFocusTarget({
            type: "point",
            lat,
            lng,
            zoom: 16,
            seq: focusSeqRef.current,
          });
        }
      }
    },
    [evaluatedSpots],
  );

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!searchQuery.trim()) return;
      setSearchCommitted(true);
      setFiltersOpen(false);
      setTopDealsOpen(false);
      searchInputRef.current?.blur();

      const withCoords = filteredSpots
        .map((s) => ({
          spot: s,
          lat: parseFloat(s.restaurant.latitude || ""),
          lng: parseFloat(s.restaurant.longitude || ""),
        }))
        .filter((item) => !isNaN(item.lat) && !isNaN(item.lng));

      if (withCoords.length === 0) return;

      focusSeqRef.current += 1;
      if (withCoords.length === 1) {
        const only = withCoords[0];
        setSelectedPlaceKey(only.spot.key);
        setFocusTarget({
          type: "point",
          lat: only.lat,
          lng: only.lng,
          zoom: 16,
          seq: focusSeqRef.current,
        });
        return;
      }

      // Multiple matches: clear open card and fit map to encompass every matching spot
      setSelectedPlaceKey(null);
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const item of withCoords) {
        if (item.lat < minLat) minLat = item.lat;
        if (item.lat > maxLat) maxLat = item.lat;
        if (item.lng < minLng) minLng = item.lng;
        if (item.lng > maxLng) maxLng = item.lng;
      }
      if (minLat === maxLat && minLng === maxLng) {
        setFocusTarget({
          type: "point",
          lat: minLat,
          lng: minLng,
          zoom: 16,
          seq: focusSeqRef.current,
        });
      } else {
        setFocusTarget({
          type: "bounds",
          bounds: [
            [minLat, minLng],
            [maxLat, maxLng],
          ],
          seq: focusSeqRef.current,
        });
      }
    },
    [searchQuery, filteredSpots],
  );

  const handleGetLocation = useCallback(() => {
    if (userLocation) {
      setUserLocation(null);
      setSheetSortBy("value");
      setLocationError(null);
      return;
    }
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setLocationError("Location requires HTTPS or localhost.");
      return;
    }
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by your browser.");
      return;
    }
    setLocationLoading(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = { lat: position.coords.latitude, lng: position.coords.longitude };
        setUserLocation(coords);
        setSheetSortBy("distance");
        setLocationLoading(false);
        focusSeqRef.current += 1;
        setFocusTarget({
          type: "point",
          lat: coords.lat,
          lng: coords.lng,
          zoom: 14.5,
          seq: focusSeqRef.current,
        });
      },
      (err) => {
        let message = "Unable to retrieve your location.";
        if (err.code === err.PERMISSION_DENIED) {
          message = "Location access denied. Enable location services in browser settings.";
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          message = "Location information unavailable.";
        } else if (err.code === err.TIMEOUT) {
          message = "Location request timed out.";
        }
        setLocationError(message);
        setLocationLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, [userLocation]);

  const activeFilterCount =
    (isCustomTime ? 1 : 0) +
    (priceMode === "menu" ? 1 : 0) +
    (tierFilter !== "all" ? 1 : 0) +
    (dealsOnly ? 1 : 0);

  const timeChipLabel = formatCompactTimeButton(selectedDay, selectedTime, isCustomTime);
  const activeAreaLabel = selectedNeighborhood ? getNeighborhoodLabel(selectedNeighborhood) : "";

  const isOverlayOpen = Boolean(selectedSpot || topDealsOpen);

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-slate-100 select-none">
      {/* Full-Bleed Map Canvas (100dvh) */}
      <div className="absolute inset-0 z-[1]">
        <RestaurantMap
          venues={mapVenues}
          selectedDateTime={selectedDateTime}
          userLocation={userLocation}
          tierBenchmarks={tierBenchmarks}
          priceMode={priceMode}
          selectedPlaceKey={selectedPlaceKey}
          focusTarget={focusTarget}
          onSelectPlace={handleSelectPlaceFromMap}
          onBoundsChange={setMapBounds}
          isVisible={true}
        />
      </div>

      {/* Floating Top Chrome: Search Pill + 1-Row Quick Filter Chips */}
      <div className="pointer-events-none absolute top-0 left-0 right-0 z-[460] pt-[max(10px,env(safe-area-inset-top))] px-2.5 lg:px-4">
        <div className="w-full lg:max-w-[448px] space-y-2">
          {/* Row 1: Floating Search & Time/Filter Bar */}
          <div className="pointer-events-auto h-12 bg-white/[0.97] border border-slate-200/95 rounded-2xl shadow-[0_6px_20px_rgba(15,23,42,0.12)] px-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleResetAll}
              title="San Diego Hours — Reset map"
              aria-label="San Diego Hours home"
              className="w-8 h-8 rounded-xl bg-[#047857] text-white font-black text-[12px] tracking-tight flex items-center justify-center shrink-0 hover:bg-[#065f46] transition-colors"
            >
              SD
            </button>

            {activeAreaLabel && (
              <span
                data-testid="active-neighborhood-chip"
                className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11.5px] font-bold shrink-0 max-w-[130px]"
              >
                <span className="truncate">{activeAreaLabel}</span>
                {neighborhoodLinkMode ? (
                  <Link
                    href="/"
                    prefetch={false}
                    aria-label={`Clear ${activeAreaLabel}`}
                    className="w-4 h-4 rounded-full hover:bg-emerald-200/70 flex items-center justify-center text-emerald-800"
                  >
                    ×
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSelectNeighborhood(undefined)}
                    aria-label={`Clear ${activeAreaLabel}`}
                    className="w-4 h-4 rounded-full hover:bg-emerald-200/70 flex items-center justify-center text-emerald-800"
                  >
                    ×
                  </button>
                )}
              </span>
            )}

            <form onSubmit={handleSearchSubmit} className="flex-1 min-w-0 flex items-center">
              <label htmlFor="sdh-search-input" className="sr-only">
                Search spots, dishes, or neighborhoods
              </label>
              <input
                ref={searchInputRef}
                id="sdh-search-input"
                type="text"
                enterKeyHint="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchCommitted(false);
                }}
                onFocus={() => setSearchCommitted(false)}
                placeholder={activeAreaLabel ? "Search dishes or spots…" : "Search spots or food…"}
                className="w-full min-w-0 bg-transparent text-[14px] text-slate-900 placeholder-slate-400 focus:outline-none px-1"
              />
            </form>

            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchCommitted(false);
                }}
                aria-label="Clear search"
                className="w-7 h-7 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center shrink-0"
              >
                ×
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setFiltersOpen((prev) => !prev);
                setTopDealsOpen(false);
              }}
              aria-expanded={filtersOpen}
              aria-label="Open time and filters"
              data-testid="filters-trigger"
              className={`h-9 px-2.5 rounded-xl border text-[12px] font-bold flex items-center gap-1.5 shrink-0 transition-colors ${
                filtersOpen || activeFilterCount > 0
                  ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                  : "bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isCustomTime ? "bg-amber-500" : "bg-emerald-500"
                }`}
              />
              <span className="whitespace-nowrap">{timeChipLabel} · Filter</span>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0 rounded-full bg-[#047857] text-white text-[10px] font-extrabold">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          {/* Instant Search Dropdown (tap any match to fly to pin & open card) */}
          {searchQuery.trim().length >= 2 && !searchCommitted && !selectedSpot && !filtersOpen && !topDealsOpen && (
            <div
              data-testid="search-results-dropdown"
              className="pointer-events-auto bg-white rounded-2xl border border-slate-200 shadow-[0_12px_32px_rgba(15,23,42,0.18)] overflow-hidden divide-y divide-slate-100"
            >
              {searchMatches.length === 0 ? (
                <div className="px-3.5 py-3 text-[13px] text-slate-500">
                  No places matching &ldquo;{searchQuery.trim()}&rdquo;
                </div>
              ) : (
                searchMatches.map((m) => {
                  const area = m.restaurant.neighborhood
                    ? getNeighborhoodLabel(m.restaurant.neighborhood)
                    : "";
                  const pillCls =
                    m.verdict === "steal"
                      ? "bg-[#047857] text-white"
                      : m.verdict === "good_deal"
                        ? "bg-[#FBBF24] text-[#111827]"
                        : m.isActive
                          ? "bg-emerald-100 text-emerald-900"
                          : "bg-slate-100 text-slate-600";
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => handleSelectPlaceFromSheet(m.key)}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 active:bg-slate-100 flex items-center justify-between gap-2 min-h-[48px]"
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-bold text-slate-900 truncate">
                          {m.restaurant.restaurant_name}
                        </div>
                        <div className="text-[11.5px] text-slate-500 truncate">
                          {area}
                          {m.restaurant.rating ? `${area ? " · " : ""}${m.restaurant.rating}★` : ""}
                          {m.hasHH ? (m.isActive ? " · ⚡ HH Live" : " · Has HH") : ""}
                        </div>
                      </div>
                      {m.pinLabel && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold shrink-0 ${pillCls}`}
                        >
                          {m.isActive ? "⚡ " : ""}
                          {m.pinLabel}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* Row 2: 5 High-Signal Quick Filter Chips */}
          <div
            className="pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            role="group"
            aria-label="Quick deal filters"
          >
            <button
              type="button"
              onClick={() => setLiveHhOnly((prev) => !prev)}
              aria-pressed={liveHhOnly}
              className={`h-9 px-3 rounded-full text-[12.5px] font-bold whitespace-nowrap shrink-0 border shadow-sm transition-colors flex items-center gap-1 ${
                liveHhOnly
                  ? "bg-[#047857] text-white border-[#047857]"
                  : "bg-white/[0.97] text-slate-800 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <span aria-hidden="true">⚡</span>
              Live HH
            </button>

            <button
              type="button"
              onClick={() => setStealsOnly((prev) => !prev)}
              aria-pressed={stealsOnly}
              className={`h-9 px-3 rounded-full text-[12.5px] font-bold whitespace-nowrap shrink-0 border shadow-sm transition-colors flex items-center gap-1 ${
                stealsOnly
                  ? "bg-[#047857] text-white border-[#047857]"
                  : "bg-white/[0.97] text-slate-800 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <span aria-hidden="true">★</span>
              Steals
            </button>

            <button
              type="button"
              onClick={() => setMaxMealPrice((prev) => (prev === 15 ? null : 15))}
              aria-pressed={maxMealPrice === 15}
              className={`h-9 px-3 rounded-full text-[12.5px] font-bold whitespace-nowrap shrink-0 border shadow-sm transition-colors ${
                maxMealPrice === 15
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white/[0.97] text-slate-800 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Under $15
            </button>

            <button
              type="button"
              onClick={() => setMaxMealPrice((prev) => (prev === 20 ? null : 20))}
              aria-pressed={maxMealPrice === 20}
              className={`h-9 px-3 rounded-full text-[12.5px] font-bold whitespace-nowrap shrink-0 border shadow-sm transition-colors ${
                maxMealPrice === 20
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white/[0.97] text-slate-800 border-slate-200 hover:bg-slate-50"
              }`}
            >
              Under $20
            </button>

            <button
              type="button"
              onClick={() => setUpscaleDealsOnly((prev) => !prev)}
              aria-pressed={upscaleDealsOnly}
              className={`h-9 px-3 rounded-full text-[12.5px] font-bold whitespace-nowrap shrink-0 border shadow-sm transition-colors ${
                upscaleDealsOnly
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white/[0.97] text-slate-800 border-slate-200 hover:bg-slate-50"
              }`}
            >
              $$$ Deals
            </button>
          </div>

          {/* Inline Location Error Toast */}
          {locationError && (
            <div
              role="alert"
              className="pointer-events-auto bg-rose-50 border border-rose-200 text-rose-800 text-[12px] font-medium px-3 py-2 rounded-xl shadow-sm flex items-center justify-between gap-2"
            >
              <span>{locationError}</span>
              <button
                type="button"
                onClick={() => setLocationError(null)}
                aria-label="Dismiss location error"
                className="font-bold px-1.5"
              >
                ×
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Filters Popover */}
      {filtersOpen && (
        <FiltersPopover
          selectedDay={selectedDay}
          selectedTime={selectedTime}
          isCustomTime={isCustomTime}
          priceMode={priceMode}
          tierFilter={tierFilter}
          dealsOnly={dealsOnly}
          loadingExtraPlaces={loadingExtraPlaces}
          selectedNeighborhood={selectedNeighborhood}
          coveredNeighborhoodIds={coveredNeighborhoodSet}
          neighborhoodLinkMode={neighborhoodLinkMode}
          onDayChange={(day) => {
            setSelectedDay(day);
            setIsCustomTime(true);
          }}
          onTimeChange={(time) => {
            setSelectedTime(time);
            setIsCustomTime(true);
          }}
          onResetToNow={syncTimeToNow}
          onPriceModeChange={setPriceMode}
          onTierFilterChange={setTierFilter}
          onToggleDealsOnly={setDealsOnly}
          onSelectNeighborhood={handleSelectNeighborhood}
          onClose={() => setFiltersOpen(false)}
        />
      )}

      {/* Bottom Floating Legend + Top Deals Pill + GPS Button (hidden on mobile when card open) */}
      {!isOverlayOpen && (
        <>
          {/* Compact 1-Line Legend */}
          <div
            data-testid="deal-legend"
            className="pointer-events-none absolute left-2.5 bottom-[max(68px,calc(env(safe-area-inset-bottom)+58px))] lg:left-4 lg:bottom-4 z-[440] bg-white/[0.96] border border-slate-200/90 rounded-full px-3 py-1.5 shadow-md flex items-center gap-2.5 text-[11px] font-bold text-slate-700"
          >
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#047857] inline-block" />
              Steal
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#FBBF24] inline-block border border-amber-500/40" />
              Good
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-white inline-block border border-slate-400" />
              Fair
            </span>
            <span className="text-slate-300">·</span>
            <span className="inline-flex items-center gap-0.5 text-emerald-800">
              <span aria-hidden="true">⚡</span>
              Live HH
            </span>
          </div>

          {/* Optional On-Demand "Top Deals Here" Peek Pill */}
          <button
            type="button"
            data-testid="top-deals-trigger"
            onClick={() => {
              setFiltersOpen(false);
              setTopDealsOpen(true);
            }}
            className="absolute left-1/2 -translate-x-1/2 bottom-[max(16px,env(safe-area-inset-bottom))] lg:bottom-5 z-[450] h-11 px-4 rounded-full bg-[#0F172A] hover:bg-slate-800 text-white text-[13px] font-extrabold shadow-[0_8px_22px_rgba(15,23,42,0.3)] flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <span className="text-amber-400" aria-hidden="true">
              ★
            </span>
            <span>Top Deals Here</span>
            <span className="px-2 py-0.5 rounded-full bg-[#047857] text-white text-[11px] font-extrabold tabular-nums">
              {goodOrStealInViewCount}
            </span>
          </button>
        </>
      )}

      {/* Floating GPS Crosshair Button (Bottom-Right, >=44x44px) */}
      <button
        type="button"
        onClick={handleGetLocation}
        disabled={locationLoading}
        aria-label={userLocation ? "Clear my location" : "Use my location"}
        title={userLocation ? "Clear my location" : "Center on my location"}
        data-testid="gps-button"
        className={`absolute right-3 lg:right-4 z-[450] w-11 h-11 rounded-full border shadow-md flex items-center justify-center transition-colors ${
          isOverlayOpen
            ? "hidden lg:flex lg:bottom-[98px]"
            : "bottom-[max(68px,calc(env(safe-area-inset-bottom)+58px))] lg:bottom-[98px]"
        } ${
          userLocation
            ? "bg-blue-600 border-blue-700 text-white hover:bg-blue-700"
            : "bg-white/[0.97] border-slate-200 text-slate-700 hover:bg-slate-50"
        }`}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={locationLoading ? "animate-spin" : ""}
        >
          <circle cx="12" cy="12" r="3.5" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      </button>

      {/* Click-to-Reveal Popup Detail Card */}
      {selectedSpot && (
        <SpotDetailCard
          restaurant={selectedSpot.restaurant}
          evaluation={selectedSpot.evaluation}
          isActive={selectedSpot.isActive}
          selectedDateTime={selectedDateTime}
          priceMode={priceMode}
          onClose={() => setSelectedPlaceKey(null)}
        />
      )}

      {/* On-Demand Capped Top-8 Deals Sheet */}
      {topDealsOpen && !selectedSpot && (
        <TopDealsSheet
          items={topDealsInBounds}
          totalInView={spotsInBounds.length}
          priceMode={priceMode}
          sortBy={sheetSortBy}
          hasUserLocation={Boolean(userLocation)}
          onSortChange={setSheetSortBy}
          onSelectSpot={handleSelectPlaceFromSheet}
          onClose={() => setTopDealsOpen(false)}
        />
      )}

      {/* Crawlable Neighborhood Links for SEO without adding vertical page scroll */}
      <nav aria-label="San Diego neighborhoods" className="sr-only">
        <Link href="/" prefetch={false}>All San Diego</Link>
        {NEIGHBORHOODS.filter(
          (n) => coveredNeighborhoodSet.size === 0 || coveredNeighborhoodSet.has(n.id),
        ).map((n) => (
          <Link key={n.id} href={getNeighborhoodPath(n.id)} prefetch={false}>
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
