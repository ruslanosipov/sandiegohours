"use client";

import React, { useState } from "react";
import { HappyHourPlace, TierBenchmarks } from "@/types/happy-hour";
import {
  hasHappyHour,
  getHappyHourStatus,
  getHappyHourStatusLabel,
  HappyHourStatus,
  normalizeHappyHourTimes,
  formatPriceLevel,
} from "@/lib/happy-hour-utils";
import { formatDistance } from "@/lib/distance-utils";
import {
  DEFAULT_TIER_BENCHMARKS,
  PriceDisplayMode,
  computeAllInPrice,
  evaluateMealValue,
  formatDishPrice,
  formatMealBadgePrice,
  getTipPercent,
} from "@/lib/value-parity";

interface RestaurantListProps {
  restaurants: HappyHourPlace[];
  selectedDateTime: Date;
  selectedDay: string;
  tierBenchmarks?: TierBenchmarks;
  priceMode?: PriceDisplayMode;
  onPlaceClick?: (index: number) => void;
}

function formatSource(source: string): string {
  if (!source) return "Unknown";
  if (source.includes("google") || source.includes("Google")) return "Google Maps";
  if (source.includes("website") || source.includes("Website") || source.includes("AI")) return "Website";
  if (source === "Manual") return "Manual";
  return source;
}

function simplifyAddress(address: string): string {
  if (!address) return "";
  return address
    .replace(/,\s*San Diego,?\s*(CA)?\s*\d{5}(-\d{4})?(,\s*USA)?/i, "")
    .replace(/,\s*CA\s*$/i, "")
    .replace(/,\s*USA\s*$/i, "")
    .trim();
}

function formatDate(dateStr: string): string {
  if (!dateStr) return "";
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return dateStr;
  }
}

function formatWindowTag(window: string): { label: string; className: string } {
  if (window === "happy_hour") {
    return { label: "HH", className: "bg-emerald-600 text-white" };
  }
  if (window === "lunch") {
    return { label: "Lunch", className: "bg-white border border-amber-200 text-amber-800" };
  }
  return { label: "All-Day", className: "bg-white border border-amber-200 text-amber-800" };
}

export default function RestaurantList({
  restaurants,
  selectedDateTime,
  selectedDay,
  tierBenchmarks = DEFAULT_TIER_BENCHMARKS,
  priceMode = "all_in",
  onPlaceClick,
}: RestaurantListProps) {
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (restaurants.length === 0) {
    return (
      <div className="text-center py-16 text-gray-500">
        <p className="text-lg text-gray-900">No places found.</p>
        <p className="mt-2 text-gray-500">Try changing your search or filters</p>
      </div>
    );
  }

  return (
    <div data-testid="restaurant-list" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {restaurants.map((restaurant, index) => {
        const hasHH = hasHappyHour(restaurant);
        const status = getHappyHourStatus(restaurant.happy_hour_times, selectedDateTime);
        const statusLabel = getHappyHourStatusLabel(status);
        const isActive = status === HappyHourStatus.ACTIVE;
        const source = formatSource(restaurant.source);
        const updatedDate = formatDate(restaurant.freshness_date);
        const valueEval = evaluateMealValue(restaurant, isActive, tierBenchmarks);
        const vm = restaurant.value_menu;
        const compareKey = `${restaurant.restaurant_name}__compare`;
        const isCompareOpen = expandedSections.has(compareKey);
        const isAllIn = priceMode === "all_in";
        const tipPct = getTipPercent(valueEval.tier);

        const toDisplayPrice = (menuPrice: number | null) =>
          menuPrice === null ? null : isAllIn ? computeAllInPrice(menuPrice, valueEval.tier) : menuPrice;

        const displayEffective = toDisplayPrice(valueEval.effectiveMealPrice);
        const displayAllDay = toDisplayPrice(valueEval.allDayMealPrice);
        const displayHh = toDisplayPrice(valueEval.hhMealPrice);
        const displayExpected = isAllIn
          ? Math.round(computeAllInPrice(valueEval.expectedPrice, valueEval.tier))
          : valueEval.expectedPrice;
        const displaySavings =
          displayEffective !== null ? Math.round(displayExpected - displayEffective) : null;
        const taxTipExtra =
          valueEval.effectiveMealPrice !== null && displayEffective !== null
            ? Math.max(0, displayEffective - valueEval.effectiveMealPrice)
            : 0;

        const maxBarPrice = Math.max(
          displayExpected,
          displayAllDay ?? 0,
          displayHh ?? 0,
          1,
        );

        return (
          <div
            key={index}
            id={`restaurant-card-${index}`}
            className={`bg-white border border-gray-200 rounded-xl overflow-hidden flex flex-col ${
              isActive ? "ring-1 ring-emerald-600" : ""
            }`}
          >
            <div className="p-5 flex flex-col flex-1">
              {/* Header: Name + Dollar Meal Badge / HH Status */}
              <div className="flex items-start justify-between gap-3 mb-2">
                {restaurant.place_id ? (
                  <button
                    type="button"
                    onClick={() => onPlaceClick?.(index)}
                    className="group text-left"
                  >
                    <h3 className="font-montserrat text-lg font-bold text-gray-900 leading-tight group-hover:text-emerald-700 transition-colors cursor-pointer">
                      {restaurant.restaurant_name}
                    </h3>
                  </button>
                ) : (
                  <h3 className="font-montserrat text-lg font-bold text-gray-900 leading-tight">
                    {restaurant.restaurant_name}
                  </h3>
                )}

                <div className="flex flex-col items-end shrink-0 gap-1">
                  {valueEval.hasValueData && displayEffective !== null && valueEval.effectiveMealPrice !== null && (
                    <div className="flex flex-col items-end">
                      <span
                        data-testid="meal-price-badge"
                        className={`inline-flex items-baseline gap-0.5 px-2.5 py-0.5 rounded-md font-bold text-xs whitespace-nowrap ${
                          valueEval.isHhPriceInactive
                            ? "bg-gray-100 text-gray-700 border border-gray-300"
                            : valueEval.isUsingHhPrice
                              ? "bg-emerald-600 text-white"
                              : "bg-gray-900 text-white"
                        }`}
                      >
                        {formatMealBadgePrice(displayEffective)}{" "}
                        <span
                          className={`font-medium text-[10px] ${
                            valueEval.isHhPriceInactive
                              ? "text-gray-500"
                              : valueEval.isUsingHhPrice
                                ? "text-emerald-100"
                                : "text-gray-300"
                          }`}
                        >
                          {isAllIn
                            ? valueEval.isUsingHhPrice
                              ? "HH all-in"
                              : "all-in"
                            : valueEval.isUsingHhPrice
                              ? "HH"
                              : "meal"}
                        </span>
                      </span>
                      {isAllIn && (
                        <span className="text-[10px] text-gray-500 mt-0.5 whitespace-nowrap">
                          {valueEval.isHhPriceInactive
                            ? `HH ended · $${Math.round(valueEval.effectiveMealPrice)} menu`
                            : `$${Math.round(valueEval.effectiveMealPrice)} menu price`}
                        </span>
                      )}
                    </div>
                  )}

                  {hasHH && statusLabel.text && (
                    statusLabel.boxClass ? (
                      <span
                        className={`text-xs whitespace-nowrap px-2 py-0.5 rounded-md border ${statusLabel.boxClass} ${statusLabel.colorClass}`}
                      >
                        {statusLabel.text}
                      </span>
                    ) : (
                      <span className={`text-xs whitespace-nowrap ${statusLabel.colorClass}`}>
                        {statusLabel.text}
                      </span>
                    )
                  )}

                  {!hasHH && !valueEval.hasValueData && (
                    <span className="text-xs text-gray-400 mt-0.5 whitespace-nowrap">
                      No Happy Hour
                    </span>
                  )}
                </div>
              </div>

              {/* Meta line */}
              <div className="flex items-center flex-wrap gap-x-1 gap-y-0.5 text-sm text-gray-500 mb-3">
                {restaurant.rating && (
                  <span className="font-medium text-gray-700">{restaurant.rating}</span>
                )}
                {restaurant.review_count && (
                  <>
                    <span className="text-gray-400">·</span>
                    <span>{restaurant.review_count} reviews</span>
                  </>
                )}
                {restaurant.price_level && (
                  <>
                    <span className="text-gray-400">·</span>
                    <span>{formatPriceLevel(restaurant.price_level)}</span>
                  </>
                )}
                {valueEval.hasValueData && (
                  <>
                    <span className="text-gray-400">·</span>
                    <span>{valueEval.tierLabel}</span>
                  </>
                )}
                {restaurant.distance !== undefined && restaurant.distance !== Infinity && (
                  <>
                    <span className="text-gray-400">·</span>
                    <span className="text-emerald-600 font-medium">
                      {formatDistance(restaurant.distance)}
                    </span>
                  </>
                )}
              </div>

              {/* Generative Summary */}
              {restaurant.generative_summary && (
                <p className="text-xs text-gray-500 italic mb-3">{restaurant.generative_summary}</p>
              )}

              {/* Concrete Dollar Comparison Strip */}
              {valueEval.hasValueData && displayEffective !== null && valueEval.effectiveMealPrice !== null && (
                <div className="mb-3">
                  <div
                    className={`flex items-center justify-between gap-2 text-xs rounded-md px-2.5 py-1.5 border ${
                      valueEval.isUpscaleSteal && valueEval.isUsingHhPrice && !valueEval.isHhPriceInactive
                        ? "bg-emerald-50/80 border-emerald-100 text-emerald-800"
                        : "bg-gray-50 border-gray-100 text-gray-700"
                    }`}
                  >
                    {displaySavings !== null && displaySavings >= 2 ? (
                      <span
                        className={`font-semibold ${
                          valueEval.isHhPriceInactive ? "text-gray-600" : "text-emerald-700"
                        }`}
                      >
                        {valueEval.isUpscaleSteal && valueEval.isUsingHhPrice
                          ? `$$$ room · $${displaySavings} off dinner ($${displayExpected}${isAllIn ? " all-in" : ""})`
                          : `$${displaySavings} below ${
                              valueEval.rawRating ? `${valueEval.rawRating.toFixed(1)}★ ` : ""
                            }area avg ($${displayExpected}${isAllIn ? " all-in" : ""})`}
                      </span>
                    ) : (
                      <span className="font-medium text-gray-700">
                        Est. meal {formatMealBadgePrice(displayEffective)} · Area avg $
                        {displayExpected}
                        {isAllIn ? " all-in" : ""}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleSection(compareKey)}
                      className="text-emerald-700 font-semibold whitespace-nowrap hover:underline"
                    >
                      {isCompareOpen ? "Hide ▴" : "Compare ▾"}
                    </button>
                  </div>

                  {/* Collapsible Real-Dollar Benchmark Bars */}
                  {isCompareOpen && (
                    <div
                      data-testid="price-compare-drawer"
                      className="mt-2 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                          Meal Cost vs. Area {valueEval.tierLabel}
                        </span>
                        {displaySavings !== null && displaySavings > 0 && (
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                            Save ~${displaySavings}
                          </span>
                        )}
                      </div>

                      {isAllIn && (
                        <p className="text-[11px] text-gray-600">
                          Menu (~${Math.round(valueEval.effectiveMealPrice)}) + 7.75% tax &amp; {tipPct}% tip (~${taxTipExtra.toFixed(2)}) ={" "}
                          <strong className="text-gray-900">~${Math.round(displayEffective)}</strong>
                        </p>
                      )}

                      {displayHh !== null && (
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className="font-semibold text-emerald-800">
                              Happy Hour Meal{isAllIn ? " (all-in)" : ""}
                            </span>
                            <span className="font-bold text-emerald-700">
                              ~${Math.round(displayHh)}
                            </span>
                          </div>
                          <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 rounded-full"
                              style={{
                                width: `${Math.min(100, Math.round((displayHh / maxBarPrice) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {displayAllDay !== null && (
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className="font-semibold text-gray-800">
                              Regular Entrée Median{isAllIn ? " (all-in)" : ""}
                            </span>
                            <span className="font-bold text-gray-900">
                              ~${Math.round(displayAllDay)}
                            </span>
                          </div>
                          <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-500 rounded-full"
                              style={{
                                width: `${Math.min(100, Math.round((displayAllDay / maxBarPrice) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="flex justify-between text-[11px] mb-1">
                          <span className="font-medium text-gray-500">
                            Typical {valueEval.rawRating ? `${valueEval.rawRating.toFixed(1)}★ ` : ""}
                            {valueEval.tierLabel}
                            {isAllIn ? " (all-in)" : ""}
                          </span>
                          <span className="font-semibold text-gray-500">
                            ${displayExpected}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-slate-400 rounded-full"
                            style={{
                              width: `${Math.min(100, Math.round((displayExpected / maxBarPrice) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Best-Value Dishes (Parsed Full Menu & HH Highlights) */}
              {vm && vm.key_dishes.length > 0 && (
                <div
                  data-testid="best-value-dishes"
                  className={`rounded-lg p-3 mb-3 border ${
                    valueEval.isUsingHhPrice && valueEval.allDayMealPrice === null
                      ? "bg-emerald-50/80 border-emerald-200"
                      : "bg-amber-50/70 border-amber-200/80"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <h4
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        valueEval.isUsingHhPrice && valueEval.allDayMealPrice === null
                          ? "text-emerald-900"
                          : "text-amber-900"
                      }`}
                    >
                      Best-Value Dishes{" "}
                      <span className="font-normal normal-case opacity-75">(menu $)</span>
                    </h4>
                    {(vm.menu_source_url || restaurant.website_url) && (
                      <a
                        href={vm.menu_source_url || restaurant.website_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-amber-800 hover:underline font-medium"
                      >
                        Full menu
                      </a>
                    )}
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {vm.key_dishes.map((dish, dIdx) => {
                      const tag = formatWindowTag(dish.window);
                      return (
                        <div
                          key={dIdx}
                          className={`flex items-start justify-between gap-2 ${
                            dIdx > 0 ? "pt-1.5 border-t border-amber-200/50" : ""
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-gray-900 font-medium leading-snug">
                              {dish.name}{" "}
                              <span
                                className={`inline-block text-[10px] px-1.5 py-0 rounded font-semibold align-middle ml-0.5 ${tag.className}`}
                              >
                                {tag.label}
                              </span>
                            </div>
                            {dish.note && (
                              <div className="text-[11px] text-gray-500 leading-tight mt-0.5">
                                {dish.note}
                              </div>
                            )}
                          </div>
                          <span className="font-bold text-gray-900 shrink-0">
                            {formatDishPrice(dish.price)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Happy Hour Accordion */}
              {hasHH && (
                <div className="mb-3">
                  <button
                    type="button"
                    onClick={() => toggleSection(restaurant.restaurant_name)}
                    className="w-full text-left py-2 border-b border-gray-100 flex items-start justify-between text-sm font-medium text-gray-700 hover:text-gray-900 transition-colors"
                  >
                    <span className="flex flex-col">
                      <span>Happy Hour</span>
                      {!expandedSections.has(restaurant.restaurant_name) && (
                        <span className="text-gray-400 font-normal text-xs mt-0.5">
                          {(() => {
                            const todayLine = normalizeHappyHourTimes(restaurant.happy_hour_times)
                              .split(" | ")
                              .find((line) =>
                                line.toLowerCase().startsWith(selectedDay.toLowerCase()),
                              );
                            return todayLine ? todayLine : "";
                          })()}
                        </span>
                      )}
                    </span>
                    <span className="text-gray-400 text-lg leading-none mt-0.5">
                      {expandedSections.has(restaurant.restaurant_name) ? "−" : "+"}
                    </span>
                  </button>
                  {expandedSections.has(restaurant.restaurant_name) && (
                    <div className="py-3 space-y-1 text-sm text-gray-600">
                      {normalizeHappyHourTimes(restaurant.happy_hour_times)
                        .split(" | ")
                        .map((line, i) => {
                          const dayName = line.split(":")[0].trim();
                          const isToday = dayName.toLowerCase() === selectedDay.toLowerCase();
                          return (
                            <span
                              key={i}
                              className={`block leading-snug ${
                                isToday ? "font-medium text-gray-900" : ""
                              }`}
                            >
                              {line}
                            </span>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}

              {/* Happy Hour Deals Box */}
              {restaurant.menu_summary && (
                <div className="bg-emerald-50 border border-emerald-100 rounded-md p-3 mb-3">
                  <h4 className="text-xs font-semibold text-emerald-800 uppercase tracking-wide mb-1">
                    Happy Hour Deals
                  </h4>
                  {restaurant.menu_url ? (
                    <a
                      href={restaurant.menu_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-emerald-900 font-medium hover:text-emerald-700 hover:underline decoration-emerald-600 underline-offset-2 transition-colors"
                    >
                      {restaurant.menu_summary}
                    </a>
                  ) : (
                    <p className="text-sm text-emerald-900 font-medium">{restaurant.menu_summary}</p>
                  )}
                </div>
              )}

              {/* Footer: Address, Phone, Website, Source, Regular Hours */}
              <div className="mt-auto pt-3 border-t border-gray-100">
                {restaurant.google_maps_url ? (
                  <a
                    href={restaurant.google_maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-gray-500 hover:text-emerald-600 hover:underline mb-2 flex items-start gap-1.5 group"
                  >
                    <svg
                      className="w-4 h-4 mt-0.5 text-gray-400 group-hover:text-emerald-500 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                      />
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
                      />
                    </svg>
                    <span>{simplifyAddress(restaurant.address)}</span>
                  </a>
                ) : (
                  <p className="text-sm text-gray-500 mb-2">{simplifyAddress(restaurant.address)}</p>
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm mb-2">
                  {restaurant.phone_number && (
                    <a
                      href={`tel:${restaurant.phone_number}`}
                      className="text-gray-500 hover:text-emerald-600 underline decoration-gray-300 hover:decoration-emerald-600 transition-colors"
                    >
                      {restaurant.phone_number}
                    </a>
                  )}
                  {restaurant.website_url && (
                    <a
                      href={restaurant.website_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gray-500 hover:text-emerald-600 underline decoration-gray-300 hover:decoration-emerald-600 transition-colors"
                    >
                      Website
                    </a>
                  )}
                </div>

                <div className="text-xs text-gray-400 mb-2">
                  Source: {source}
                  {updatedDate && ` · Updated ${updatedDate}`}
                </div>

                {restaurant.regular_hours && (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleSection(`${restaurant.restaurant_name}__regular`)}
                      className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1 transition-colors"
                    >
                      <span>Regular Hours</span>
                      <span>
                        {expandedSections.has(`${restaurant.restaurant_name}__regular`) ? "−" : "+"}
                      </span>
                    </button>
                    {expandedSections.has(`${restaurant.restaurant_name}__regular`) && (
                      <div className="mt-2 text-xs text-gray-500 space-y-0.5">
                        {restaurant.regular_hours.split(" | ").map((line, i) => (
                          <span key={i} className="block">
                            {line}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
