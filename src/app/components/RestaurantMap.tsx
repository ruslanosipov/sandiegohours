"use client";

import React, { useEffect, useRef } from "react";
import { HappyHourPlace, TierBenchmarks } from "@/types/happy-hour";
import { hasHappyHour, isHappyHourActive } from "@/lib/happy-hour-utils";
import {
  DEAL_VERDICT_PRIORITY,
  DEFAULT_TIER_BENCHMARKS,
  DealVerdict,
  PriceDisplayMode,
  classifyDealVerdict,
  computeAllInPrice,
  evaluateMealValue,
} from "@/lib/value-parity";

export interface MapBoundsBox {
  north: number;
  south: number;
  east: number;
  west: number;
}

export type MapFocusTarget =
  | { type: "bounds"; bounds: [[number, number], [number, number]]; seq: number }
  | { type: "point"; lat: number; lng: number; zoom?: number; seq: number }
  | { type: "fit_all"; seq: number }
  | null;

export interface MapVenueItem {
  key: string;
  restaurant: HappyHourPlace;
  hasHH?: boolean;
  isActive: boolean;
  verdict: DealVerdict;
  displayMealPrice: number | null;
  pinLabel?: string | null;
}

interface RestaurantMapProps {
  venues?: MapVenueItem[];
  /** Legacy prop fallback if RestaurantMap is rendered directly in unit tests */
  restaurants?: HappyHourPlace[];
  selectedDateTime: Date;
  userLocation: { lat: number; lng: number } | null;
  tierBenchmarks?: TierBenchmarks;
  priceMode?: PriceDisplayMode;
  selectedPlaceKey?: string | null;
  focusTarget?: MapFocusTarget;
  onSelectPlace?: (key: string | null) => void;
  onBoundsChange?: (bounds: MapBoundsBox) => void;
  /** Legacy callback support */
  onMarkerClick?: (index: number) => void;
  isVisible?: boolean;
}

interface ProjectedPoint {
  key: string;
  index: number;
  lat: number;
  lng: number;
  restaurant: HappyHourPlace;
  hasHH: boolean;
  isActive: boolean;
  verdict: DealVerdict;
  pinLabel: string | null;
  px: { x: number; y: number };
}

type ClusterRenderItem =
  | {
      type: "cluster";
      lat: number;
      lng: number;
      count: number;
      bestVerdict: DealVerdict;
      hasSteal: boolean;
      points: ProjectedPoint[];
    }
  | {
      type: "single";
      point: ProjectedPoint;
    };

const UNCLUSTERED_ZOOM = 17;

const BOLT_SVG =
  '<svg class="deal-bolt" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true"><path d="M7.2 0L1 7.8h4.2L4.4 14 11 6.2H6.8L7.2 0z"/></svg>';

function verdictCssSuffix(verdict: DealVerdict): string {
  switch (verdict) {
    case "steal":
      return "steal";
    case "good_deal":
      return "good";
    case "inactive_hh":
      return "inactive";
    default:
      return "fair";
  }
}

function greedyCluster(
  map: any,
  rawPoints: Omit<ProjectedPoint, "px">[],
  selectedKey: string | null | undefined,
): ClusterRenderItem[] {
  if (rawPoints.length === 0) return [];
  const zoom = typeof map.getZoom === "function" ? map.getZoom() : 13;

  const projected: ProjectedPoint[] = rawPoints.map((p) => ({
    ...p,
    px: map.project([p.lat, p.lng], zoom),
  }));

  if (zoom >= UNCLUSTERED_ZOOM) {
    return projected.map((point) => ({ type: "single", point }));
  }

  // Sort by deal tier descending so steals anchor clusters cleanly
  projected.sort((a, b) => DEAL_VERDICT_PRIORITY[b.verdict] - DEAL_VERDICT_PRIORITY[a.verdict]);

  const radius = zoom < 14 ? 48 : zoom < 15 ? 42 : zoom < 16 ? 34 : 28;
  const radiusSq = radius * radius;
  const visited = new Uint8Array(projected.length);
  const items: ClusterRenderItem[] = [];

  for (let i = 0; i < projected.length; i++) {
    if (visited[i]) continue;
    const seed = projected[i];
    visited[i] = 1;

    // Never bury the currently selected pin inside a cluster
    if (selectedKey && seed.key === selectedKey) {
      items.push({ type: "single", point: seed });
      continue;
    }

    const group: ProjectedPoint[] = [seed];
    for (let j = i + 1; j < projected.length; j++) {
      if (visited[j]) continue;
      const cand = projected[j];
      if (selectedKey && cand.key === selectedKey) continue;
      const dx = seed.px.x - cand.px.x;
      const dy = seed.px.y - cand.px.y;
      if (dx * dx + dy * dy <= radiusSq) {
        visited[j] = 1;
        group.push(cand);
      }
    }

    if (group.length === 1) {
      items.push({ type: "single", point: seed });
    } else {
      let sumLat = 0;
      let sumLng = 0;
      let bestVerdict: DealVerdict = "info_only";
      let bestPriority = -1;

      for (const g of group) {
        sumLat += g.lat;
        sumLng += g.lng;
        const prio = DEAL_VERDICT_PRIORITY[g.verdict];
        if (prio > bestPriority) {
          bestPriority = prio;
          bestVerdict = g.verdict;
        }
      }

      items.push({
        type: "cluster",
        lat: sumLat / group.length,
        lng: sumLng / group.length,
        count: group.length,
        bestVerdict,
        hasSteal: bestVerdict === "steal",
        points: group,
      });
    }
  }

  return items;
}

function buildVenuesFromLegacyRestaurants(
  restaurants: HappyHourPlace[],
  selectedDateTime: Date,
  tierBenchmarks: TierBenchmarks,
  priceMode: PriceDisplayMode,
): MapVenueItem[] {
  const isAllIn = priceMode === "all_in";
  return restaurants.map((restaurant, idx) => {
    const hasHH = hasHappyHour(restaurant);
    const isActive = hasHH && isHappyHourActive(restaurant.happy_hour_times, selectedDateTime);
    const evaluation = evaluateMealValue(restaurant, isActive, tierBenchmarks);
    const verdict = classifyDealVerdict(evaluation);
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
    const key =
      restaurant.place_id?.trim() || `${restaurant.restaurant_name}__${restaurant.address || idx}`;
    return { key, restaurant, hasHH, isActive, verdict, displayMealPrice, pinLabel };
  });
}

function renderMarkers(
  L: any,
  map: any,
  layerGroup: any,
  venues: MapVenueItem[],
  selectedPlaceKey: string | null | undefined,
  onSelectPlace: (key: string | null, index: number) => void,
) {
  layerGroup.clearLayers();

  const paddedBounds =
    typeof map.getBounds === "function"
      ? (() => {
          try {
            const b = map.getBounds();
            return b && typeof b.pad === "function" ? b.pad(0.35) : null;
          } catch {
            return null;
          }
        })()
      : null;

  const rawPoints: Omit<ProjectedPoint, "px">[] = [];
  venues.forEach((v, index) => {
    const lat = parseFloat(v.restaurant.latitude || "");
    const lng = parseFloat(v.restaurant.longitude || "");
    if (isNaN(lat) || isNaN(lng)) return;
    if (
      paddedBounds &&
      typeof paddedBounds.contains === "function" &&
      v.key !== selectedPlaceKey &&
      !paddedBounds.contains([lat, lng])
    ) {
      return;
    }
    const resolvedPinLabel =
      v.pinLabel !== undefined
        ? v.pinLabel
        : v.displayMealPrice !== null
          ? `$${Math.round(v.displayMealPrice)}`
          : null;
    rawPoints.push({
      key: v.key,
      index,
      lat,
      lng,
      restaurant: v.restaurant,
      hasHH: v.hasHH ?? hasHappyHour(v.restaurant),
      isActive: v.isActive,
      verdict: v.verdict,
      pinLabel: resolvedPinLabel,
    });
  });

  const items = greedyCluster(map, rawPoints, selectedPlaceKey);

  items.forEach((item) => {
    if (item.type === "single") {
      const { point } = item;
      const isSelected = Boolean(selectedPlaceKey && point.key === selectedPlaceKey);
      const safeName = point.restaurant.restaurant_name.replace(/"/g, "&quot;");

      let icon;
      let zIndexOffset =
        point.pinLabel !== null
          ? DEAL_VERDICT_PRIORITY[point.verdict] * 50 + (point.isActive ? 25 : 0)
          : point.isActive
            ? 20
            : point.hasHH
              ? 0
              : -50;
      if (isSelected) zIndexOffset = 1200;

      if (point.pinLabel !== null) {
        const tierCls = verdictCssSuffix(point.verdict);
        const liveCls = point.isActive ? "deal-pin--live" : "";
        const selCls = isSelected ? "deal-pin--selected" : "";
        const boltHtml = point.isActive ? BOLT_SVG : "";
        const label = point.pinLabel;

        icon = L.divIcon({
          className: `deal-marker deal-marker--${tierCls}`,
          html: `<div class="deal-pin deal-pin--${tierCls} ${liveCls} ${selCls}" role="button" aria-label="${safeName} ${label}">${boltHtml}<span>${label}</span></div>`,
          iconSize: [point.isActive ? 56 : 46, 26],
          iconAnchor: [point.isActive ? 28 : 23, 13],
        });
      } else {
        const dotCls = point.isActive
          ? "deal-dot--live"
          : point.hasHH
            ? "deal-dot--idle"
            : "deal-dot--other";
        const selCls = isSelected ? "deal-dot--selected" : "";
        icon = L.divIcon({
          className: `deal-dot-marker ${point.isActive ? "active" : "inactive"}`,
          html: `<div class="deal-dot ${dotCls} ${selCls}" role="button" aria-label="${safeName}"></div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
      }

      const marker = L.marker([point.lat, point.lng], { icon, zIndexOffset });
      marker.on("click", (e: any) => {
        e?.originalEvent?.stopPropagation?.();
        onSelectPlace(point.key, point.index);
      });
      layerGroup.addLayer(marker);
    } else {
      const tierCls =
        item.bestVerdict === "steal"
          ? "steal"
          : item.bestVerdict === "good_deal"
            ? "good"
            : "fair";
      const sizeCls = item.count >= 25 ? "deal-cluster--lg" : "";
      const sizePx = item.count >= 25 ? 40 : 34;
      const starHtml = item.hasSteal ? '<span class="deal-cluster-star" aria-hidden="true">★</span>' : "";

      const icon = L.divIcon({
        className: `deal-cluster-marker deal-cluster-marker--${tierCls}`,
        html: `<div class="deal-cluster deal-cluster--${tierCls} ${sizeCls}" role="button" aria-label="${item.count} spots in cluster"><span class="cluster-count">${item.count}</span>${starHtml}</div>`,
        iconSize: [sizePx, sizePx],
        iconAnchor: [sizePx / 2, sizePx / 2],
      });

      const marker = L.marker([item.lat, item.lng], {
        icon,
        zIndexOffset: DEAL_VERDICT_PRIORITY[item.bestVerdict] * 60 + 100,
      });

      marker.on("click", (e: any) => {
        e?.originalEvent?.stopPropagation?.();
        const coords: [number, number][] = item.points.map((p) => [p.lat, p.lng]);
        const currentZoom = typeof map.getZoom === "function" ? map.getZoom() : 13;
        if (coords.length > 1 && typeof map.fitBounds === "function" && currentZoom < 15.5) {
          map.fitBounds(coords, { padding: [64, 64], maxZoom: UNCLUSTERED_ZOOM });
        } else if (typeof map.setView === "function") {
          map.setView([item.lat, item.lng], Math.min(UNCLUSTERED_ZOOM, currentZoom + 1.5), {
            animate: true,
          });
        } else if (typeof map.setZoom === "function") {
          map.setZoom(currentZoom + 1);
        }
      });

      layerGroup.addLayer(marker);
    }
  });
}

function fitToVenues(map: any, venues: MapVenueItem[]) {
  const coords: [number, number][] = [];
  for (const v of venues) {
    const lat = parseFloat(v.restaurant.latitude || "");
    const lng = parseFloat(v.restaurant.longitude || "");
    if (!isNaN(lat) && !isNaN(lng)) {
      coords.push([lat, lng]);
    }
  }
  if (coords.length > 0 && typeof map.fitBounds === "function") {
    map.fitBounds(coords, { padding: [56, 56], maxZoom: 15 });
  }
}

function readBoundsBox(map: any): MapBoundsBox | null {
  if (typeof map.getBounds !== "function") return null;
  try {
    const b = map.getBounds();
    if (!b || typeof b.getNorth !== "function") return null;
    return {
      north: b.getNorth(),
      south: b.getSouth(),
      east: b.getEast(),
      west: b.getWest(),
    };
  } catch {
    return null;
  }
}

export default function RestaurantMap({
  venues,
  restaurants,
  selectedDateTime,
  userLocation,
  tierBenchmarks = DEFAULT_TIER_BENCHMARKS,
  priceMode = "all_in",
  selectedPlaceKey = null,
  focusTarget = null,
  onSelectPlace,
  onBoundsChange,
  onMarkerClick,
  isVisible = true,
}: RestaurantMapProps) {
  const resolvedVenues: MapVenueItem[] =
    venues ??
    buildVenuesFromLegacyRestaurants(
      restaurants ?? [],
      selectedDateTime,
      tierBenchmarks,
      priceMode,
    );

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const layerGroupRef = useRef<any>(null);
  const userMarkerRef = useRef<any>(null);
  const LRef = useRef<any>(null);

  const venuesRef = useRef(resolvedVenues);
  const selectedKeyRef = useRef(selectedPlaceKey);
  const userLocationRef = useRef(userLocation);
  const onSelectPlaceRef = useRef(onSelectPlace);
  const onMarkerClickRef = useRef(onMarkerClick);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const initialFocusRef = useRef(focusTarget);

  venuesRef.current = resolvedVenues;
  selectedKeyRef.current = selectedPlaceKey;
  userLocationRef.current = userLocation;
  onSelectPlaceRef.current = onSelectPlace;
  onMarkerClickRef.current = onMarkerClick;
  onBoundsChangeRef.current = onBoundsChange;

  const handleSelect = (key: string | null, index?: number) => {
    onSelectPlaceRef.current?.(key);
    if (key !== null && typeof index === "number") {
      onMarkerClickRef.current?.(index);
    }
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!isVisible || !mapContainerRef.current) return;
    if ((mapContainerRef.current as any)._leaflet_id) return;

    let cancelled = false;
    let map: any;
    let rafId: number | null = null;

    const initMap = async () => {
      const container = mapContainerRef.current;
      if (!container || (container as any)._leaflet_id) return;

      const L = await import("leaflet");
      if (cancelled || (container as any)._leaflet_id) return;

      map = L.map(container, {
        preferCanvas: true,
        zoomControl: false,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        wheelPxPerZoomLevel: 90,
        inertia: true,
        inertiaDeceleration: 2400,
        inertiaMaxSpeed: 1800,
        bounceAtZoomLimits: false,
        tapTolerance: 20,
      }).setView([32.732, -117.152], 13);

      // Desktop-only bottom-right zoom controls (never collide with top search or mobile touch)
      if (
        typeof window !== "undefined" &&
        window.innerWidth >= 1024 &&
        typeof L.control?.zoom === "function"
      ) {
        L.control.zoom({ position: "bottomright" }).addTo(map);
      }

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        keepBuffer: 4,
        updateWhenIdle: false,
        updateWhenZooming: false,
        maxZoom: 19,
      }).addTo(map);

      const layerGroup = L.layerGroup().addTo(map);

      mapInstanceRef.current = map;
      layerGroupRef.current = layerGroup;
      LRef.current = L;

      const initFocus = initialFocusRef.current;
      if (initFocus?.type === "bounds" && typeof map.fitBounds === "function") {
        map.fitBounds(initFocus.bounds, { padding: [52, 52], maxZoom: 15 });
      } else if (initFocus?.type === "point" && typeof map.setView === "function") {
        map.setView([initFocus.lat, initFocus.lng], initFocus.zoom ?? 15);
      } else if (venuesRef.current.length > 0 && venuesRef.current.length <= 40) {
        fitToVenues(map, venuesRef.current);
      }

      renderMarkers(L, map, layerGroup, venuesRef.current, selectedKeyRef.current, handleSelect);

      if (userLocationRef.current) {
        const userIcon = L.divIcon({
          className: "user-location-marker",
          html: `<div class="user-location-dot" aria-label="Your location"></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });
        userMarkerRef.current = L.marker(
          [userLocationRef.current.lat, userLocationRef.current.lng],
          { icon: userIcon, zIndexOffset: 900 },
        ).addTo(map);
      }

      const emitBounds = () => {
        const box = readBoundsBox(map);
        if (box) onBoundsChangeRef.current?.(box);
      };
      emitBounds();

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
            venuesRef.current,
            selectedKeyRef.current,
            handleSelect,
          );
          emitBounds();
        };
        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(doRender);
        } else {
          doRender();
        }
      };

      map.on("zoomend", scheduleRender);
      map.on("moveend", scheduleRender);
      map.on("click", () => {
        onSelectPlaceRef.current?.(null);
      });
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

  // Re-render markers whenever venues or selection changes
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    const L = LRef.current;
    if (!map || !layerGroup || !L) return;

    renderMarkers(L, map, layerGroup, resolvedVenues, selectedPlaceKey, handleSelect);
  }, [resolvedVenues, selectedPlaceKey]);

  // Respond to explicit camera focus changes (neighborhood select, Top Deals click, search Enter, GPS)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusTarget) return;

    const applyFocus = () => {
      if (typeof map.stop === "function") {
        map.stop();
      }
      if (focusTarget.type === "bounds" && typeof map.fitBounds === "function") {
        map.fitBounds(focusTarget.bounds, {
          paddingTopLeft: [48, 118],
          paddingBottomRight: [48, 96],
          maxZoom: 16,
        });
      } else if (focusTarget.type === "point" && typeof map.setView === "function") {
        const currentZoom = typeof map.getZoom === "function" ? map.getZoom() : 13;
        map.setView(
          [focusTarget.lat, focusTarget.lng],
          Math.max(currentZoom, focusTarget.zoom ?? 15.5),
          { animate: true },
        );
      } else if (focusTarget.type === "fit_all") {
        if (typeof map.setView === "function") {
          map.setView([32.732, -117.152], 13, { animate: true });
        }
      }
    };

    // Leaflet 1.9 silently drops fitBounds/setView called mid-CSS-zoom animation (_animatingZoom).
    if (map._animatingZoom && typeof map.once === "function") {
      map.once("zoomend", applyFocus);
      return () => {
        if (typeof map.off === "function") map.off("zoomend", applyFocus);
      };
    }
    applyFocus();
  }, [focusTarget]);

  // Update user GPS marker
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
        className: "user-location-marker",
        html: `<div class="user-location-dot" aria-label="Your location"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      userMarkerRef.current = L.marker([userLocation.lat, userLocation.lng], {
        icon,
        zIndexOffset: 900,
      }).addTo(map);
    }
  }, [userLocation]);

  return (
    <div
      ref={mapContainerRef}
      data-testid="restaurant-map"
      className="sdh-muted-map w-full h-full"
    />
  );
}
