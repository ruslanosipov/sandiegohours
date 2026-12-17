"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import Papa from "papaparse";
import { DiningTier, HappyHourPlace, TierBenchmarks } from "@/types/happy-hour";
import { hasHappyHour, isHappyHourActive } from "@/lib/happy-hour-utils";
import { sortByDistance } from "@/lib/distance-utils";
import {
  DEFAULT_TIER_BENCHMARKS,
  PriceDisplayMode,
  computeAllInPrice,
  evaluateMealValue,
} from "@/lib/value-parity";
import Link from "next/link";
import {
  COVERAGE_THRESHOLD,
  NEIGHBORHOODS,
  getNeighborhoodId,
  getNeighborhoodPath,
  matchesNeighborhood,
} from "../data/neighborhoods";
import RestaurantList from "./RestaurantList";
import RestaurantMap from "./RestaurantMap";

export type FinderMode = "value" | "happy_hour" | "all";
type TierFilter = "all" | DiningTier | "upscale_steal";
type SortOption = "value" | "name" | "distance";

interface HappyHourFinderProps {
  restaurants: HappyHourPlace[];
  /** Pre-selected neighborhood ID (used on dedicated /happy-hours/[slug] pages) */
  initialNeighborhood?: string;
  /** Pre-computed covered neighborhood IDs (keeps badges accurate when non-HH rows are lazy-loaded) */
  coveredNeighborhoodIds?: string[];
  /** When true, clicking neighborhood badges navigates to dedicated /happy-hours/[slug] routes */
  neighborhoodLinkMode?: boolean;
  /** Optional URL to lazy-load full CSV (including venues without happy hour) when user unchecks "Has happy hour" */
  allPlacesCsvUrl?: string;
  /** Tier median benchmarks computed from parsed menus */
  tierBenchmarks?: TierBenchmarks;
  /** Initial browse mode (defaults to 'happy_hour' for backwards compatibility) */
  initialMode?: FinderMode;
  /** Optional concise stats summary shown in desktop top bar */
  headerStats?: string;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const BUDGET_OPTIONS: { label: string; cap: number | null }[] = [
  { label: "Any $", cap: null },
  { label: "Under $15", cap: 15 },
  { label: "Under $20", cap: 20 },
  { label: "Under $25", cap: 25 },
];

export default function HappyHourFinder({
  restaurants,
  initialNeighborhood,
  coveredNeighborhoodIds,
  neighborhoodLinkMode = false,
  allPlacesCsvUrl,
  tierBenchmarks = DEFAULT_TIER_BENCHMARKS,
  initialMode = "happy_hour",
  headerStats,
}: HappyHourFinderProps) {
  const [mode, setMode] = useState<FinderMode>(initialMode);
  const [selectedDay, setSelectedDay] = useState<string>("Monday");
  const [selectedTime, setSelectedTime] = useState<string>("12:00");
  const [showHasHappyHour, setShowHasHappyHour] = useState(initialMode === "happy_hour");
  const [showHappyHourNow, setShowHappyHourNow] = useState(false);
  const [priceMode, setPriceMode] = useState<PriceDisplayMode>("all_in");
  const [maxMealPrice, setMaxMealPrice] = useState<number | null>(null);
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>(initialMode === "value" ? "value" : "name");
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"list" | "map">(initialMode === "value" ? "list" : "map");
  const [hasMountedMap, setHasMountedMap] = useState(true);
  const [selectedNeighborhood, setSelectedNeighborhood] = useState<string | undefined>(initialNeighborhood);
  const [extraPlaces, setExtraPlaces] = useState<HappyHourPlace[] | null>(null);
  const [loadingExtraPlaces, setLoadingExtraPlaces] = useState(false);
  const loadingExtraPlacesRef = useRef(false);
  const [filtersOpen, setFiltersOpen] = useState(initialMode === "happy_hour");
  const [showTaxTipInfo, setShowTaxTipInfo] = useState(false);
  const [desktopShowMap, setDesktopShowMap] = useState(true);
  const [isDesktopViewport, setIsDesktopViewport] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktopViewport(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  const handleModeChange = useCallback((nextMode: FinderMode) => {
    setMode(nextMode);
    if (nextMode === "value") {
      setShowHasHappyHour(false);
      setFiltersOpen(false);
      setSortBy((prev) => (prev === "distance" ? "distance" : "value"));
    } else if (nextMode === "happy_hour") {
      setShowHasHappyHour(true);
      setMaxMealPrice(null);
      setTierFilter("all");
      setFiltersOpen(true);
      setSortBy((prev) => (prev === "value" ? "name" : prev));
    } else {
      setShowHasHappyHour(false);
    }
  }, []);

  // Lazy-load non-happy-hour places only if user switches to All or unchecks "Has happy hour"
  useEffect(() => {
    if (showHasHappyHour || mode === "value" || !allPlacesCsvUrl || extraPlaces !== null || loadingExtraPlacesRef.current) {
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
        const existingIds = new Set(
          restaurants.map((r) => r.place_id?.trim()).filter(Boolean),
        );
        const existingNames = new Set(restaurants.map((r) => r.restaurant_name));
        const additions: HappyHourPlace[] = [];
        for (const row of parsed.data) {
          if (!row.restaurant_name) continue;
          const pid = row.place_id?.trim();
          if ((pid && existingIds.has(pid)) || existingNames.has(row.restaurant_name)) {
            continue;
          }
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
    showHasHappyHour,
    mode,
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

  useEffect(() => {
    const now = new Date();
    setSelectedDay(DAYS[now.getDay()]);
    setSelectedTime(`${now.getHours().toString().padStart(2, "0")}:00`);
  }, []);

  const selectedDateTime = useMemo(() => {
    const date = new Date();
    const dayIndex = DAYS.indexOf(selectedDay);
    const currentDayIndex = date.getDay();
    const dayDiff = dayIndex - currentDayIndex;
    date.setDate(date.getDate() + dayDiff);
    const [hours, minutes] = selectedTime.split(":").map(Number);
    date.setHours(hours, minutes, 0, 0);
    return date;
  }, [selectedDay, selectedTime]);

  const handleGetLocation = useCallback(() => {
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setLocationError("Location access requires a secure connection (HTTPS or localhost).");
      return;
    }
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by your browser");
      return;
    }
    setLocationLoading(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
        setSortBy("distance");
        setLocationLoading(false);
      },
      (err) => {
        let message = "Unable to retrieve your location";
        switch (err.code) {
          case err.PERMISSION_DENIED:
            message = "Location access denied. Please enable location services in your browser settings.";
            break;
          case err.POSITION_UNAVAILABLE:
            message = "Location information unavailable";
            break;
          case err.TIMEOUT:
            message = "Location request timed out";
            break;
        }
        setLocationError(message);
        setLocationLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, []);

  const handleClearLocation = useCallback(() => {
    setUserLocation(null);
    setSortBy(mode === "value" ? "value" : "name");
    setLocationError(null);
  }, [mode]);

  const coveredNeighborhoods = useMemo(() => {
    if (coveredNeighborhoodIds) {
      return new Set(coveredNeighborhoodIds);
    }
    const counts = new Map<string, number>();
    for (const r of allLoadedRestaurants) {
      if (r.neighborhood) {
        counts.set(r.neighborhood, (counts.get(r.neighborhood) ?? 0) + 1);
      }
    }
    const ids = new Set<string>();
    for (const [id, count] of counts) {
      if (count >= COVERAGE_THRESHOLD) ids.add(id);
    }
    return ids;
  }, [allLoadedRestaurants, coveredNeighborhoodIds]);

  const valueMealCount = useMemo(() => {
    return allLoadedRestaurants.filter((r) => {
      const isActive = hasHappyHour(r) && isHappyHourActive(r.happy_hour_times, selectedDateTime);
      const ev = evaluateMealValue(r, isActive, tierBenchmarks);
      return ev.hasValueData && ev.passesQualityFloor;
    }).length;
  }, [allLoadedRestaurants, selectedDateTime, tierBenchmarks]);

  const sortedAndFilteredRestaurants = useMemo(() => {
    const scored = allLoadedRestaurants
      .map((restaurant) => {
        const hasHH = hasHappyHour(restaurant);
        const isActive = hasHH && isHappyHourActive(restaurant.happy_hour_times, selectedDateTime);
        const valueEval = evaluateMealValue(restaurant, isActive, tierBenchmarks);
        return { restaurant, hasHH, isActive, valueEval };
      })
      .filter(({ restaurant, hasHH, isActive, valueEval }) => {
        if (searchQuery) {
          const query = searchQuery.toLowerCase();
          const nameMatch = restaurant.restaurant_name.toLowerCase().includes(query);
          const addressMatch = restaurant.address.toLowerCase().includes(query);
          const dishMatch = (restaurant.value_menu?.key_dishes ?? []).some((d) =>
            d.name.toLowerCase().includes(query),
          );
          if (!nameMatch && !addressMatch && !dishMatch) return false;
        }

        if (
          selectedNeighborhood &&
          !matchesNeighborhood(restaurant.neighborhood, restaurant.address, selectedNeighborhood)
        ) {
          return false;
        }

        if (mode === "value") {
          if (!valueEval.hasValueData || !valueEval.passesQualityFloor) return false;
        }

        if (showHasHappyHour && !hasHH) return false;
        if (showHappyHourNow && !isActive) return false;

        if (maxMealPrice !== null) {
          if (valueEval.effectiveMealPrice === null) return false;
          const comparedPrice =
            priceMode === "all_in"
              ? computeAllInPrice(valueEval.effectiveMealPrice, valueEval.tier)
              : valueEval.effectiveMealPrice;
          if (comparedPrice > maxMealPrice) {
            return false;
          }
        }

        if (tierFilter !== "all") {
          if (tierFilter === "upscale_steal") {
            if (!valueEval.isUpscaleSteal) return false;
          } else if (valueEval.tier !== tierFilter) {
            return false;
          }
        }

        return true;
      });

    if (sortBy === "distance" && userLocation) {
      return sortByDistance(
        scored.map((s) => s.restaurant),
        userLocation.lat,
        userLocation.lng,
      );
    }

    if (sortBy === "value") {
      return scored
        .sort((a, b) => {
          if (b.valueEval.internalRank !== a.valueEval.internalRank) {
            return b.valueEval.internalRank - a.valueEval.internalRank;
          }
          const pa = a.valueEval.effectiveMealPrice ?? 999;
          const pb = b.valueEval.effectiveMealPrice ?? 999;
          return pa - pb;
        })
        .map((s) => s.restaurant);
    }

    return scored.map((s) => s.restaurant);
  }, [
    allLoadedRestaurants,
    selectedDateTime,
    tierBenchmarks,
    searchQuery,
    selectedNeighborhood,
    mode,
    showHasHappyHour,
    showHappyHourNow,
    maxMealPrice,
    priceMode,
    tierFilter,
    sortBy,
    userLocation,
  ]);

  const happyHourCount = sortedAndFilteredRestaurants.filter((r) => hasHappyHour(r)).length;
  const activeCount = useMemo(() => {
    return sortedAndFilteredRestaurants.filter((r) =>
      isHappyHourActive(r.happy_hour_times, selectedDateTime),
    ).length;
  }, [sortedAndFilteredRestaurants, selectedDateTime]);

  const handlePlaceClick = useCallback(
    (index: number) => {
      const restaurant = sortedAndFilteredRestaurants[index];
      if (restaurant?.place_id) {
        const url = new URL(window.location.href);
        url.searchParams.set("place", restaurant.place_id);
        window.history.pushState({}, "", url);
      }
      setActiveTab("list");
      setTimeout(() => {
        const el = document.getElementById(`restaurant-card-${index}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("ring-2", "ring-emerald-400", "transition-all");
          setTimeout(() => {
            el.classList.remove("ring-2", "ring-emerald-400", "transition-all");
          }, 2500);
        }
      }, 200);
    },
    [sortedAndFilteredRestaurants],
  );

  const handleMarkerClick = useCallback(
    (index: number) => {
      const restaurant = sortedAndFilteredRestaurants[index];
      if (restaurant?.place_id) {
        const url = new URL(window.location.href);
        url.searchParams.set("place", restaurant.place_id);
        window.history.pushState({}, "", url);
      }
      setActiveTab("list");
      setTimeout(() => {
        const el = document.getElementById(`restaurant-card-${index}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("ring-2", "ring-emerald-400", "transition-all");
          setTimeout(() => {
            el.classList.remove("ring-2", "ring-emerald-400", "transition-all");
          }, 1500);
        }
      }, 150);
    },
    [sortedAndFilteredRestaurants],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const scrollToPlace = () => {
      const params = new URLSearchParams(window.location.search);
      const placeId = params.get("place");
      if (!placeId) return;

      const index = sortedAndFilteredRestaurants.findIndex((r) => r.place_id === placeId);
      if (index === -1) return;

      setActiveTab("list");
      const timer = setTimeout(() => {
        const el = document.getElementById(`restaurant-card-${index}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("ring-2", "ring-emerald-400", "transition-all");
          setTimeout(() => {
            el.classList.remove("ring-2", "ring-emerald-400", "transition-all");
          }, 2500);
        }
      }, 250);
      return () => clearTimeout(timer);
    };

    const cleanup = scrollToPlace();
    const handlePopState = () => scrollToPlace();
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("popstate", handlePopState);
      if (cleanup) cleanup();
    };
  }, [sortedAndFilteredRestaurants]);

  const switchTab = useCallback((tab: "list" | "map") => {
    setActiveTab(tab);
    if (tab === "map") {
      setHasMountedMap(true);
    }
  }, []);

  const coveredList = useMemo(
    () => NEIGHBORHOODS.filter((n) => coveredNeighborhoods.has(n.id)),
    [coveredNeighborhoods],
  );

  const handleNeighborhoodChange = useCallback(
    (nextVal: string) => {
      const nextId = nextVal || undefined;
      if (neighborhoodLinkMode && typeof window !== "undefined") {
        window.location.href = nextId ? getNeighborhoodPath(nextId) : "/";
        return;
      }
      setSelectedNeighborhood(nextId);
    },
    [neighborhoodLinkMode],
  );

  const activeFilterCount = (showHasHappyHour && mode !== "happy_hour" ? 1 : 0) + (showHappyHourNow ? 1 : 0);

  const formattedSelectedTime = useMemo(() => {
    const h = parseInt(selectedTime.split(":")[0] || "12", 10);
    if (h === 0) return "12a";
    if (h < 12) return `${h}a`;
    if (h === 12) return "12p";
    return `${h - 12}p`;
  }, [selectedTime]);

  const showPriceToggle = mode !== "happy_hour" && valueMealCount > 0;

  return (
    <div className="w-full">
      {/* Slim Unified Top Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-2.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link href="/" className="flex items-center gap-2 shrink-0 group">
              <span className="sm:hidden inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-600 text-amber-300 font-black text-[11px] tracking-tight">
                SD
              </span>
              <span className="sm:hidden font-montserrat font-extrabold text-[15px] text-gray-900 tracking-tight whitespace-nowrap">
                San Diego Hours
              </span>
              <img
                src="/banner.png"
                alt="San Diego Happy Hours"
                className="hidden sm:block h-8 w-auto"
              />
            </Link>

            {coveredList.length > 0 && (
              <select
                aria-label="Neighborhood"
                value={selectedNeighborhood ?? ""}
                onChange={(e) => handleNeighborhoodChange(e.target.value)}
                className="text-xs sm:text-[13px] font-semibold bg-gray-50 border border-gray-200 rounded-lg px-2 sm:px-2.5 py-1.5 text-gray-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 max-w-[165px] sm:max-w-[220px] truncate"
              >
                <option value="">All San Diego</option>
                {coveredList.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label}
                  </option>
                ))}
              </select>
            )}

            {headerStats && (
              <span className="hidden lg:inline text-xs text-gray-500 whitespace-nowrap">
                {headerStats}
              </span>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDesktopShowMap((v) => !v)}
              className="hidden lg:inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 transition-colors"
            >
              {desktopShowMap ? "Hide Map" : "Show Map"}
            </button>
          </div>
        </div>
      </header>

      {/* Compact 2-Row Filter Toolbar */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 py-2 sm:py-2.5 space-y-2">
          {/* Toolbar Row 1: Mode Switcher + Search + Filters + Price Toggle + Desktop Sort/Location */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-2 flex-1 min-w-0">
              <div
                role="tablist"
                aria-label="Browse mode"
                className="inline-flex bg-gray-100 p-0.5 rounded-lg text-xs font-semibold shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "value"}
                  onClick={() => handleModeChange("value")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                    mode === "value"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  Best Value
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "happy_hour"}
                  onClick={() => handleModeChange("happy_hour")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                    mode === "happy_hour"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  Happy Hours
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "all"}
                  onClick={() => handleModeChange("all")}
                  className={`px-2 sm:px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                    mode === "all"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900"
                  }`}
                >
                  All
                </button>
              </div>

              {/* Single Responsive All-In $ / Menu $ toggle (right of tabs on mobile, inline on desktop) */}
              {showPriceToggle && (
                <div className="relative flex items-center gap-1.5 shrink-0 sm:order-last">
                  <button
                    type="button"
                    onClick={() => setShowTaxTipInfo((v) => !v)}
                    title="All-In $ includes 7.75% SD tax + 18% sit-down tip (10% quick/counter)"
                    aria-label="Price estimate formula"
                    className="hidden sm:inline-flex w-6 h-6 rounded-full border border-gray-200 text-[11px] font-bold text-gray-500 hover:text-gray-800 hover:bg-gray-50 items-center justify-center"
                  >
                    ?
                  </button>
                  {showTaxTipInfo && (
                    <div className="absolute right-0 top-8 z-50 w-64 bg-gray-900 text-white text-[11px] rounded-lg px-3 py-2 shadow-lg">
                      All-In $ adds 7.75% SD sales tax + 18% tip for sit-down/upscale (10% quick/counter). Exact menu prices stay on every dish.
                    </div>
                  )}
                  <div
                    role="group"
                    aria-label="Price display"
                    className="inline-flex bg-gray-100 p-0.5 rounded-lg text-[11px] sm:text-xs font-semibold shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => setPriceMode("menu")}
                      aria-pressed={priceMode === "menu"}
                      className={`px-2 sm:px-2.5 py-1 rounded-md transition-colors ${
                        priceMode === "menu"
                          ? "bg-gray-900 text-white shadow-xs"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Menu $
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceMode("all_in")}
                      aria-pressed={priceMode === "all_in"}
                      className={`px-2 sm:px-2.5 py-1 rounded-md transition-colors ${
                        priceMode === "all_in"
                          ? "bg-gray-900 text-white shadow-xs"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      All-In $
                    </button>
                  </div>
                </div>
              )}

              {/* Single Responsive Search + Filters button (full row on mobile, inline on sm+) */}
              <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto sm:flex-1 min-w-0">
                <div className="relative flex-1 sm:max-w-md min-w-0">
                  <label htmlFor="search-input" className="sr-only">
                    Search
                  </label>
                  <input
                    id="search-input"
                    type="text"
                    placeholder="Restaurant name or address..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-white border border-gray-200 rounded-lg px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-expanded={filtersOpen}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    filtersOpen || activeFilterCount > 0
                      ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                      : "bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100"
                  }`}
                >
                  <span className="sm:hidden">
                    Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""} ▾
                  </span>
                  <span className="hidden sm:inline">
                    {selectedDay.slice(0, 3)} · {formattedSelectedTime}
                    {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""} ▾
                  </span>
                </button>
              </div>
            </div>

            {/* Desktop Right: keep spacer clean; single Sort/Location/List-Map toolbar sits in unified sub-bar below */}
          </div>

          {/* Collapsible Secondary Filters (Day, Time, HH checkboxes — always mounted for accessibility/tests) */}
          <div
            className={
              filtersOpen
                ? "flex flex-wrap items-center gap-2.5 pt-2 border-t border-gray-100"
                : "hidden"
            }
          >
            <div className="flex items-center gap-1.5">
              <label htmlFor="day-select" className="text-xs font-medium text-gray-500">
                Day
              </label>
              <select
                id="day-select"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="bg-white border border-gray-200 rounded-md px-2 py-1 text-xs text-gray-900 focus:outline-none focus:border-emerald-600"
              >
                {DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <label htmlFor="time-select" className="text-xs font-medium text-gray-500">
                Time
              </label>
              <select
                id="time-select"
                value={selectedTime}
                onChange={(e) => setSelectedTime(e.target.value)}
                className="bg-white border border-gray-200 rounded-md px-2 py-1 text-xs text-gray-900 focus:outline-none focus:border-emerald-600"
              >
                {Array.from({ length: 24 }, (_, i) => (
                  <option key={i} value={`${i.toString().padStart(2, "0")}:00`}>
                    {i === 0
                      ? "12:00 AM"
                      : i < 12
                        ? `${i}:00 AM`
                        : i === 12
                          ? "12:00 PM"
                          : `${i - 12}:00 PM`}
                  </option>
                ))}
              </select>
            </div>
            <label htmlFor="hh-has-toggle" className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                id="hh-has-toggle"
                type="checkbox"
                checked={showHasHappyHour}
                onChange={(e) => setShowHasHappyHour(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span className="text-xs text-gray-700">Has happy hour</span>
            </label>
            <label htmlFor="hh-now-toggle" className="flex items-center gap-1.5 cursor-pointer select-none">
              <input
                id="hh-now-toggle"
                type="checkbox"
                checked={showHappyHourNow}
                onChange={(e) => setShowHappyHourNow(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600"
              />
              <span className="text-xs text-gray-700">Happy hour now</span>
            </label>
          </div>

          {/* Toolbar Row 2: Unified Single-Row Quick Chips (Caps + Tiers + HH Active Now) + Desktop Stats */}
          {mode !== "happy_hour" && valueMealCount > 0 && (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto sm:overflow-visible flex-nowrap sm:flex-wrap pb-0.5 sm:pb-0">
                {BUDGET_OPTIONS.map((opt) => {
                  const active = maxMealPrice === opt.cap;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setMaxMealPrice(opt.cap)}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? "bg-amber-100 text-amber-900 border-amber-400 font-semibold"
                          : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}

                <span className="hidden sm:inline-block w-px h-4 bg-gray-200 mx-0.5 shrink-0" />

                {(
                  [
                    { id: "all", label: "All Tiers" },
                    { id: "quick", label: "Quick / Counter" },
                    { id: "casual", label: "Sit-Down" },
                    { id: "upscale_steal", label: "$$$ HH Steal" },
                  ] as { id: TierFilter; label: string }[]
                ).map((t) => {
                  const active = tierFilter === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTierFilter(t.id)}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? "bg-emerald-600 text-white border-emerald-600 font-semibold"
                          : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}

                <span className="hidden sm:inline-block w-px h-4 bg-gray-200 mx-0.5 shrink-0" />

                <button
                  type="button"
                  onClick={() => setShowHappyHourNow((v) => !v)}
                  className={`hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11.5px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                    showHappyHourNow
                      ? "bg-emerald-600 text-white border-emerald-600 font-semibold"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  HH Active Now
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 pt-2 pb-6 space-y-2.5">
        {/* Single Unified Compact Sub-bar: Stats + Sort + Location + Mobile List/Map */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs text-gray-500">
            {`Showing ${sortedAndFilteredRestaurants.length} ${
              sortedAndFilteredRestaurants.length === 1 ? "place" : "places"
            }`}
            {loadingExtraPlaces && " (loading...)"}
            {sortedAndFilteredRestaurants.length > 0 && (
              <>
                {" "}
                &middot; {happyHourCount} with Happy Hour &middot;{" "}
                <span className="text-emerald-600 font-bold">{activeCount} Active Now</span>
              </>
            )}
          </p>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="flex items-center gap-1.5">
              <label htmlFor="sort-select" className="sr-only sm:not-sr-only text-xs text-gray-500 whitespace-nowrap">
                Sort by
              </label>
              <select
                id="sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="text-xs font-medium bg-white border border-gray-200 rounded-lg px-2 py-1 text-gray-900 focus:outline-none focus:border-emerald-600"
              >
                <option value="value">Best Value</option>
                <option value="name">Name</option>
                <option value="distance" disabled={!userLocation}>
                  Distance
                </option>
              </select>
            </div>

            {!userLocation ? (
              <button
                type="button"
                onClick={handleGetLocation}
                disabled={locationLoading}
                className="inline-flex items-center gap-1 text-xs font-semibold bg-emerald-600 text-white px-2 sm:px-2.5 py-1 rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                {locationLoading ? "Getting location..." : "Use my location"}
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-semibold whitespace-nowrap">
                  Location active
                </span>
                <button
                  type="button"
                  onClick={handleClearLocation}
                  className="text-xs text-gray-400 hover:text-gray-600"
                >
                  Clear
                </button>
              </div>
            )}

            <div className="flex lg:hidden rounded-lg border border-gray-200 overflow-hidden bg-white">
              <button
                type="button"
                onClick={() => switchTab("list")}
                className={`px-2.5 py-1 text-xs font-semibold transition-colors ${
                  activeTab === "list"
                    ? "bg-emerald-600 text-white"
                    : "bg-white text-gray-600 hover:bg-gray-50"
                }`}
                aria-pressed={activeTab === "list"}
              >
                List
              </button>
              <button
                type="button"
                onClick={() => switchTab("map")}
                className={`px-2.5 py-1 text-xs font-semibold transition-colors border-l border-gray-200 ${
                  activeTab === "map"
                    ? "bg-emerald-600 text-white"
                    : "bg-white text-gray-600 hover:bg-gray-50"
                }`}
                aria-pressed={activeTab === "map"}
              >
                Map
              </button>
            </div>
          </div>
        </div>

        {locationError && (
          <div className="text-xs sm:text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{locationError}</div>
        )}

        {/* Workspace: Mobile Tabbed List/Map, Desktop Split List (58%) + Sticky Map (42%) */}
        <div className={desktopShowMap ? "lg:grid lg:grid-cols-12 lg:gap-4 lg:items-start" : ""}>
          <div
            data-testid="list-view"
            className={`${activeTab === "list" ? "block" : "hidden"} ${
              desktopShowMap ? "lg:block lg:col-span-7" : "lg:block"
            }`}
          >
            <RestaurantList
              restaurants={sortedAndFilteredRestaurants}
              selectedDateTime={selectedDateTime}
              selectedDay={selectedDay}
              tierBenchmarks={tierBenchmarks}
              priceMode={priceMode}
              onPlaceClick={handlePlaceClick}
              twoColumnDesktop={desktopShowMap}
            />
          </div>

          {(activeTab === "map" || hasMountedMap) && (
            <div
              data-testid="map-view"
              className={`${activeTab === "map" ? "block" : "hidden"} ${
                desktopShowMap ? "lg:block lg:col-span-5 lg:sticky lg:top-3" : "lg:hidden"
              }`}
            >
              <RestaurantMap
                restaurants={sortedAndFilteredRestaurants}
                selectedDateTime={selectedDateTime}
                userLocation={userLocation}
                tierBenchmarks={tierBenchmarks}
                priceMode={priceMode}
                onMarkerClick={handleMarkerClick}
                isVisible={activeTab === "map" || (isDesktopViewport && desktopShowMap)}
                desktopSplit={desktopShowMap}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
