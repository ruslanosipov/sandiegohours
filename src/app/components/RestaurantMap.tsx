"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { HappyHourPlace, TierBenchmarks } from "@/types/happy-hour";
import { hasHappyHour, isHappyHourActive } from "@/lib/happy-hour-utils";
import {
  DEFAULT_TIER_BENCHMARKS,
  PriceDisplayMode,
  computeAllInPrice,
  evaluateMealValue,
  formatDishPrice,
  formatMealBadgePrice,
} from "@/lib/value-parity";

interface RestaurantMapProps {
  restaurants: HappyHourPlace[];
  selectedDateTime: Date;
  userLocation: { lat: number; lng: number } | null;
  tierBenchmarks?: TierBenchmarks;
  priceMode?: PriceDisplayMode;
  onMarkerClick: (index: number) => void;
  isVisible: boolean;
  desktopSplit?: boolean;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

interface MapPoint {
  lat: number;
  lng: number;
  index: number;
  restaurant: HappyHourPlace;
  isActive: boolean;
  displayMealPrice: number | null;
  isUsingHhPrice: boolean;
  isHhPriceInactive: boolean;
}

const MIN_CLUSTER_ZOOM = 15; // disable clustering above this zoom

function clusterPoints(
  L: any,
  map: any,
  points: MapPoint[],
  cellSize: number = 48
): (
  | { type: "cluster"; lat: number; lng: number; count: number; hasActive: boolean; points: MapPoint[] }
  | { type: "single"; point: MapPoint }
)[] {
  if (points.length === 0) return [];

  const zoom = map.getZoom();

  const projected = points.map((p) => ({
    point: p,
    px: map.project([p.lat, p.lng], zoom),
  }));

  const grid = new Map<string, typeof projected>();

  for (const item of projected) {
    const cellX = Math.floor(item.px.x / cellSize);
    const cellY = Math.floor(item.px.y / cellSize);
    const key = `${cellX},${cellY}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(item);
  }

  const results: ReturnType<typeof clusterPoints> = [];

  for (const cell of grid.values()) {
    if (zoom >= MIN_CLUSTER_ZOOM || cell.length === 1) {
      for (const c of cell) {
        results.push({ type: "single", point: c.point });
      }
    } else {
      const avgLat = cell.reduce((s, c) => s + c.point.lat, 0) / cell.length;
      const avgLng = cell.reduce((s, c) => s + c.point.lng, 0) / cell.length;
      const hasActive = cell.some((c) => c.point.isActive);
      results.push({
        type: "cluster",
        lat: avgLat,
        lng: avgLng,
        count: cell.length,
        hasActive,
        points: cell.map((c) => c.point),
      });
    }
  }

  return results;
}

function renderMarkers(
  L: any,
  map: any,
  layerGroup: any,
  restaurants: HappyHourPlace[],
  selectedDateTime: Date,
  tierBenchmarks: TierBenchmarks,
  priceMode: PriceDisplayMode
) {
  layerGroup.clearLayers();
  const isAllIn = priceMode === "all_in";

  const points: MapPoint[] = [];
  const paddedBounds =
    typeof map.getBounds === "function"
      ? (() => {
          try {
            const b = map.getBounds();
            return b && typeof b.pad === "function" ? b.pad(0.45) : null;
          } catch {
            return null;
          }
        })()
      : null;

  restaurants.forEach((restaurant, index) => {
    const lat = parseFloat(restaurant.latitude || "");
    const lng = parseFloat(restaurant.longitude || "");
    if (!isNaN(lat) && !isNaN(lng)) {
      if (paddedBounds && typeof paddedBounds.contains === "function" && !paddedBounds.contains([lat, lng])) {
        return;
      }
      const hasHH = hasHappyHour(restaurant);
      const isActive = hasHH && isHappyHourActive(restaurant.happy_hour_times, selectedDateTime);
      const valueEval = evaluateMealValue(restaurant, isActive, tierBenchmarks);
      const displayMealPrice =
        valueEval.hasValueData && valueEval.effectiveMealPrice !== null
          ? isAllIn
            ? computeAllInPrice(valueEval.effectiveMealPrice, valueEval.tier)
            : valueEval.effectiveMealPrice
          : null;
      points.push({
        lat,
        lng,
        index,
        restaurant,
        isActive,
        displayMealPrice,
        isUsingHhPrice: valueEval.isUsingHhPrice,
        isHhPriceInactive: valueEval.isHhPriceInactive,
      });
    }
  });

  const clustered = clusterPoints(L, map, points);

  clustered.forEach((item) => {
    if (item.type === "single") {
      const { point } = item;
      const hasHH = hasHappyHour(point.restaurant);

      let icon;
      if (point.displayMealPrice !== null) {
        const rounded = Math.round(point.displayMealPrice);
        const pinVariant = point.isHhPriceInactive
          ? "hh-inactive"
          : point.isActive
            ? "hh-active"
            : "value-meal";
        icon = L.divIcon({
          className: `price-marker ${pinVariant}`,
          html: `<div class="price-pin">$${rounded}</div>`,
          iconSize: [44, 24],
          iconAnchor: [22, 12],
        });
      } else {
        const statusClass = point.isActive ? "active" : "inactive";
        icon = L.divIcon({
          className: `custom-marker ${statusClass}`,
          html: `<div class="marker-pin"></div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
      }

      const marker = L.marker([point.lat, point.lng], { icon });

      const dishes = point.restaurant.value_menu?.key_dishes?.slice(0, 2) ?? [];
      const dishesHtml =
        dishes.length > 0
          ? `<div class="popup-dishes">${dishes
              .map(
                (d) =>
                  `<div class="popup-dish-line"><span>${escapeHtml(d.name)}</span><span class="popup-dish-price">${escapeHtml(
                    formatDishPrice(d.price)
                  )}</span></div>`
              )
              .join("")}</div>`
          : "";

      const mealLabel = isAllIn
        ? point.isUsingHhPrice
          ? "HH all-in"
          : "all-in"
        : point.isUsingHhPrice
          ? "HH"
          : "meal";
      const mealBadgeHtml =
        point.displayMealPrice !== null
          ? `<span class="popup-meal-badge ${point.isUsingHhPrice && !point.isHhPriceInactive ? "hh" : ""}">${escapeHtml(
              formatMealBadgePrice(point.displayMealPrice)
            )} ${mealLabel}</span>`
          : "";

      const popupHtml = `
        <div class="marker-popup">
          <div class="popup-meal-row">
            <h4>${escapeHtml(point.restaurant.restaurant_name)}</h4>
            ${mealBadgeHtml}
          </div>
          <span class="popup-status ${point.isActive ? "active" : "inactive"}">
            ${point.isActive ? "Active now" : hasHH ? "Not active now" : "All-Day Value"}
          </span>
          ${dishesHtml}
          ${point.restaurant.menu_summary ? `<div class="popup-deals">${escapeHtml(point.restaurant.menu_summary)}</div>` : ""}
          <div class="popup-link" data-index="${point.index}">View details</div>
        </div>
      `;

      marker.bindPopup(popupHtml);
      layerGroup.addLayer(marker);
    } else {
      const clusterClass = item.hasActive ? "custom-cluster active" : "custom-cluster inactive";
      const icon = L.divIcon({
        className: clusterClass,
        html: `<div class="cluster-pin">${item.count}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });

      const marker = L.marker([item.lat, item.lng], { icon });
      marker.on("click", () => {
        map.setZoom(map.getZoom() + 1);
      });
      layerGroup.addLayer(marker);
    }
  });
}

function fitToBounds(map: any, restaurants: HappyHourPlace[]) {
  const bounds: [number, number][] = [];
  restaurants.forEach((restaurant) => {
    const lat = parseFloat(restaurant.latitude || "");
    const lng = parseFloat(restaurant.longitude || "");
    if (!isNaN(lat) && !isNaN(lng)) {
      bounds.push([lat, lng]);
    }
  });

  if (bounds.length > 0) {
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
  }
}

export default function RestaurantMap({
  restaurants,
  selectedDateTime,
  userLocation,
  tierBenchmarks = DEFAULT_TIER_BENCHMARKS,
  priceMode = "all_in",
  onMarkerClick,
  isVisible,
  desktopSplit = false,
}: RestaurantMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const layerGroupRef = useRef<any>(null);
  const userMarkerRef = useRef<any>(null);
  const LRef = useRef<any>(null);
  const onMarkerClickRef = useRef(onMarkerClick);
  const restaurantsRef = useRef(restaurants);
  const selectedDateTimeRef = useRef(selectedDateTime);
  const tierBenchmarksRef = useRef(tierBenchmarks);
  const priceModeRef = useRef(priceMode);
  onMarkerClickRef.current = onMarkerClick;
  restaurantsRef.current = restaurants;
  selectedDateTimeRef.current = selectedDateTime;
  tierBenchmarksRef.current = tierBenchmarks;
  priceModeRef.current = priceMode;

  const hasAnyPricePins = useMemo(
    () => restaurants.some((r) => Boolean(r.value_menu && r.value_menu.key_dishes.length > 0)),
    [restaurants],
  );

  // Initialize map once when container becomes visible
  useEffect(() => {
    if (!isVisible || !mapContainerRef.current) return;
    if ((mapContainerRef.current as any)._leaflet_id) return;

    let cancelled = false;
    let map: any;
    let rafId: number | null = null;

    const initMap = async () => {
      const container = mapContainerRef.current;
      if (!container) return;
      if ((container as any)._leaflet_id) return;

      const L = await import("leaflet");
      if (cancelled) return;
      if ((container as any)._leaflet_id) return;

      map = L.map(container, {
        preferCanvas: true,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        wheelPxPerZoomLevel: 90,
        inertia: true,
        inertiaDeceleration: 2400,
        inertiaMaxSpeed: 1800,
        bounceAtZoomLimits: false,
        tapTolerance: 20,
      }).setView([32.7157, -117.1611], 13);

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        keepBuffer: 4,
        updateWhenIdle: false,
        updateWhenZooming: false,
        maxZoom: 19,
      }).addTo(map);

      const layerGroup = L.layerGroup().addTo(map);

      mapInstanceRef.current = map;
      layerGroupRef.current = layerGroup;
      LRef.current = L;

      fitToBounds(map, restaurantsRef.current);
      renderMarkers(
        L,
        map,
        layerGroup,
        restaurantsRef.current,
        selectedDateTimeRef.current,
        tierBenchmarksRef.current,
        priceModeRef.current
      );

      const scheduleRender = () => {
        if (rafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        const doRender = () => {
          rafId = null;
          const latestL = LRef.current;
          const latestMap = mapInstanceRef.current;
          const latestLayerGroup = layerGroupRef.current;
          if (!latestL || !latestMap || !latestLayerGroup) return;
          renderMarkers(
            latestL,
            latestMap,
            latestLayerGroup,
            restaurantsRef.current,
            selectedDateTimeRef.current,
            tierBenchmarksRef.current,
            priceModeRef.current
          );
        };
        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(doRender);
        } else {
          doRender();
        }
      };

      map.on("zoomend", scheduleRender);
      map.on("moveend", scheduleRender);
    };

    initMap();

    return () => {
      cancelled = true;
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      if (map) {
        try {
          map.remove();
        } catch {
          /* ignore */
        }
      }
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
      LRef.current = null;
      const container = mapContainerRef.current;
      if (container) {
        container.innerHTML = "";
        (container as any)._leaflet_id = undefined;
      }
    };
  }, [isVisible]);

  // Update markers when restaurants, time, or price mode changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    const L = LRef.current;
    if (!map || !layerGroup || !L) return;

    renderMarkers(L, map, layerGroup, restaurants, selectedDateTime, tierBenchmarks, priceMode);
  }, [restaurants, selectedDateTime, tierBenchmarks, priceMode]);

  // Invalidate size when visibility changes to visible
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isVisible) return;
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 0);
    return () => clearTimeout(timer);
  }, [isVisible]);

  // Update user location marker
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = LRef.current;
    if (!map || !L) return;

    if (userMarkerRef.current) {
      map.removeLayer(userMarkerRef.current);
      userMarkerRef.current = null;
    }

    if (userLocation) {
      const icon = L.divIcon({
        className: "custom-marker user-location",
        html: `<div class="marker-pin"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      userMarkerRef.current = L.marker([userLocation.lat, userLocation.lng], { icon }).addTo(map);
    }
  }, [userLocation]);

  // Handle popup "View details" clicks via delegation
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const link = target.closest(".popup-link") as HTMLElement | null;
      if (link) {
        const index = parseInt(link.getAttribute("data-index") || "", 10);
        if (!isNaN(index)) onMarkerClickRef.current(index);
      }
    };

    container.addEventListener("click", handleClick);
    return () => container.removeEventListener("click", handleClick);
  }, []);

  return (
    <div className="relative">
      <div
        ref={mapContainerRef}
        data-testid="restaurant-map"
        className={`w-full rounded-xl border border-gray-200 ${
          desktopSplit
            ? "h-[70vh] min-h-[460px] max-h-[640px] lg:h-[calc(100vh-176px)] lg:max-h-none"
            : "h-[70vh] min-h-[460px] max-h-[640px] sm:h-[600px]"
        }`}
      />
      {hasAnyPricePins && (
        <div className="absolute top-3 right-3 z-[400] bg-white/95 border border-gray-200 rounded-lg px-2.5 py-1.5 shadow-sm text-[11px] space-y-1 pointer-events-none">
          <div className="text-[10px] font-bold uppercase tracking-wide text-gray-500">
            {priceMode === "all_in" ? "All-In $ (tax+tip)" : "Menu $ (pre-tax)"}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="px-1.5 py-0 rounded-full bg-emerald-600 text-white font-bold text-[10px]">
              {priceMode === "all_in" ? "$19" : "$15"}
            </span>
            <span className="font-medium text-gray-700">HH Active Now</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="px-1.5 py-0 rounded-full bg-white text-gray-900 border border-amber-500 font-bold text-[10px]">
              {priceMode === "all_in" ? "$18" : "$14"}
            </span>
            <span className="font-medium text-gray-700">All-Day Meal</span>
          </div>
        </div>
      )}
    </div>
  );
}
