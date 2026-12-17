"use client";

import React, { useState } from "react";
import { HappyHourPlace } from "@/types/happy-hour";
import {
  HappyHourStatus,
  formatHappyHours,
  formatPhone,
  formatPriceLevel,
  getHappyHourStatus,
  getTodayHappyHourWindow,
  hasHappyHour,
} from "@/lib/happy-hour-utils";
import { formatDistance } from "@/lib/distance-utils";
import {
  DealVerdict,
  MealValueEvaluation,
  PriceDisplayMode,
  computeAllInPrice,
  formatDishPrice,
  formatVerdictHeadline,
  getTipPercent,
} from "@/lib/value-parity";
import { getNeighborhoodLabel } from "../data/neighborhoods";

export interface SpotDetailCardProps {
  restaurant: HappyHourPlace;
  evaluation: MealValueEvaluation;
  isActive: boolean;
  selectedDateTime: Date;
  priceMode: PriceDisplayMode;
  onClose: () => void;
}

const BANNER_STYLES: Record<
  DealVerdict,
  { wrap: string; badge: string; text: string; icon?: string }
> = {
  steal: {
    wrap: "bg-emerald-50 border-b border-emerald-100",
    badge: "bg-[#047857] text-white",
    text: "text-emerald-900",
    icon: "★ ",
  },
  good_deal: {
    wrap: "bg-amber-50 border-b border-amber-100",
    badge: "bg-[#FBBF24] text-[#111827]",
    text: "text-amber-950",
  },
  fair: {
    wrap: "bg-slate-50 border-b border-slate-200/80",
    badge: "bg-slate-200 text-slate-700",
    text: "text-slate-700",
  },
  inactive_hh: {
    wrap: "bg-slate-50 border-b border-slate-200/80",
    badge: "bg-slate-200 text-slate-600",
    text: "text-slate-600",
  },
  info_only: {
    wrap: "bg-slate-50 border-b border-slate-200/80",
    badge: "bg-slate-200 text-slate-700",
    text: "text-slate-600",
  },
};

export default function SpotDetailCard({
  restaurant,
  evaluation,
  isActive,
  selectedDateTime,
  priceMode,
  onClose,
}: SpotDetailCardProps) {
  const [expanded, setExpanded] = useState(false);

  const rawHeadline = formatVerdictHeadline(evaluation, priceMode);
  const hasHH = hasHappyHour(restaurant);
  const headline =
    rawHeadline.verdict === "info_only" && !hasHH
      ? {
          ...rawHeadline,
          badgeLabel: "PLACE",
          comparisonText: "No happy hour or deal prices listed yet",
        }
      : rawHeadline;
  const banner = BANNER_STYLES[headline.verdict];
  const hhStatus = getHappyHourStatus(restaurant.happy_hour_times, selectedDateTime);
  const todayWindow = hasHH
    ? getTodayHappyHourWindow(restaurant.happy_hour_times, selectedDateTime)
    : "";

  const ratingNum = parseFloat(restaurant.rating || "");
  const reviewCountNum = parseInt(restaurant.review_count || "", 10);
  const priceSymbols = formatPriceLevel(restaurant.price_level);
  const neighborhoodLabel = restaurant.neighborhood
    ? getNeighborhoodLabel(restaurant.neighborhood)
    : "";

  const dishes = restaurant.value_menu?.key_dishes?.slice(0, 3) ?? [];
  const menuUrl =
    restaurant.value_menu?.menu_source_url ||
    restaurant.menu_url ||
    restaurant.website_url ||
    "";
  const directionsUrl =
    restaurant.google_maps_url ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${restaurant.restaurant_name} ${restaurant.address || "San Diego"}`,
    )}`;
  const cleanPhone = formatPhone(restaurant.phone_number);

  const isAllIn = priceMode === "all_in";
  const allInExpected = Math.round(
    isAllIn
      ? computeAllInPrice(evaluation.expectedPrice, evaluation.tier)
      : evaluation.expectedPrice,
  );
  const allInEffective =
    evaluation.effectiveMealPrice !== null
      ? Math.round(
          isAllIn
            ? computeAllInPrice(evaluation.effectiveMealPrice, evaluation.tier)
            : evaluation.effectiveMealPrice,
        )
      : null;

  // Build concise status pill
  let statusPill: { text: string; className: string; isLive?: boolean } | null = null;
  if (isActive) {
    statusPill = {
      text: todayWindow ? `HH Live · ${todayWindow}` : "HH Live Now",
      className: "bg-emerald-100 text-emerald-900",
      isLive: true,
    };
  } else if (hhStatus === HappyHourStatus.LATER_TODAY) {
    statusPill = {
      text: todayWindow ? `HH Later · ${todayWindow}` : "Happy Hour Later",
      className: "bg-slate-100 text-slate-700",
    };
  } else if (evaluation.hasValueData && !evaluation.isUsingHhPrice) {
    statusPill = {
      text: "All-Day Value",
      className: "bg-amber-100/80 text-amber-900",
    };
  } else if (hhStatus === HappyHourStatus.PASSED_TODAY) {
    statusPill = {
      text: "Happy Hour Ended",
      className: "bg-slate-100 text-slate-500",
    };
  } else if (hhStatus === HappyHourStatus.CLOSED_TODAY) {
    statusPill = {
      text: "Closed Today",
      className: "bg-slate-100 text-slate-500",
    };
  } else if (!hasHH) {
    statusPill = {
      text: "No Happy Hour",
      className: "bg-slate-100 text-slate-500",
    };
  }

  return (
    <section
      data-testid="spot-detail-card"
      aria-label={`${restaurant.restaurant_name} details`}
      className="fixed lg:absolute left-2.5 right-2.5 bottom-[max(10px,env(safe-area-inset-bottom))] lg:left-4 lg:right-auto lg:top-[110px] lg:bottom-auto lg:w-[376px] z-[520] bg-white rounded-2xl border border-slate-200/90 shadow-[0_14px_38px_rgba(15,23,42,0.22)] overflow-hidden flex flex-col max-h-[72dvh] lg:max-h-[calc(100dvh-130px)]"
    >
      {/* Layer 1: Deal Verdict Banner */}
      <div className={`px-3.5 py-2.5 flex items-center gap-2 ${banner.wrap}`}>
        <span
          data-testid="deal-verdict-badge"
          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-extrabold tracking-wide shrink-0 ${banner.badge}`}
        >
          {banner.icon || ""}
          {headline.badgeLabel}
        </span>
        <p className={`text-[12.5px] font-bold leading-snug truncate ${banner.text}`}>
          {headline.priceText ? (
            <>
              <span>{headline.priceText}</span>
              <span className="mx-1 opacity-60">·</span>
              <span>{headline.comparisonText}</span>
            </>
          ) : (
            headline.comparisonText
          )}
        </p>
      </div>

      {/* Scrollable Body */}
      <div className="px-3.5 pt-3 pb-3.5 overflow-y-auto space-y-2.5">
        {/* Layer 2: Venue Identity & Timing */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[17px] font-extrabold text-slate-900 leading-tight truncate">
              {restaurant.restaurant_name}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-slate-600">
              {!isNaN(ratingNum) && ratingNum > 0 && (
                <span className="font-bold text-slate-900">
                  {ratingNum.toFixed(1)}★
                  {!isNaN(reviewCountNum) && reviewCountNum > 0 && (
                    <span className="font-normal text-slate-500">
                      {" "}
                      ({reviewCountNum.toLocaleString()})
                    </span>
                  )}
                </span>
              )}
              {priceSymbols && (
                <>
                  <span className="text-slate-300">·</span>
                  <span>{priceSymbols}</span>
                </>
              )}
              {neighborhoodLabel && (
                <>
                  <span className="text-slate-300">·</span>
                  <span>{neighborhoodLabel}</span>
                </>
              )}
              {typeof restaurant.distance === "number" && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-semibold text-emerald-700">
                    {formatDistance(restaurant.distance)}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="w-10 h-10 -mr-1.5 -mt-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Status Pill + Expandable Details Button */}
        <div className="flex items-center justify-between gap-2">
          {statusPill ? (
            <span
              data-testid="spot-status-pill"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-bold ${statusPill.className}`}
            >
              {statusPill.isLive && (
                <svg className="w-3 h-3 text-emerald-700 shrink-0" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                  <path d="M7.2 0L1 7.8h4.2L4.4 14 11 6.2H6.8L7.2 0z" />
                </svg>
              )}
              {statusPill.text}
            </span>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="text-[12px] font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-lg hover:bg-slate-100 transition-colors"
          >
            {expanded ? "Hide hours ▲" : "Hours & info ▾"}
          </button>
        </div>

        {/* Layer 3: Top Best-Value Dishes or HH Menu Items + Summary */}
        {dishes.length > 0 ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 px-3">
            {dishes.map((dish, i) => (
              <div key={`${dish.name}-${i}`} className="py-2 flex items-center justify-between gap-2 text-[13px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-medium text-slate-800 truncate">{dish.name}</span>
                  {dish.window === "happy_hour" && (
                    <span className="px-1.5 py-0.5 rounded bg-[#047857] text-white text-[10px] font-extrabold tracking-wide shrink-0">
                      HH
                    </span>
                  )}
                </div>
                <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                  {formatDishPrice(dish.price)}
                </span>
              </div>
            ))}
          </div>
        ) : restaurant.cheapest_food || restaurant.cheapest_drink || restaurant.menu_summary ? (
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 px-3">
            {restaurant.cheapest_food && (
              <div className="py-2 flex items-center justify-between gap-2 text-[13px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-medium text-slate-800 truncate">{restaurant.cheapest_food}</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#047857] text-white text-[10px] font-extrabold tracking-wide shrink-0">
                    HH
                  </span>
                </div>
                {typeof restaurant.cheapest_food_price === "number" && (
                  <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                    {formatDishPrice(restaurant.cheapest_food_price)}
                  </span>
                )}
              </div>
            )}
            {restaurant.cheapest_drink && (
              <div className="py-2 flex items-center justify-between gap-2 text-[13px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-medium text-slate-800 truncate">{restaurant.cheapest_drink}</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#047857] text-white text-[10px] font-extrabold tracking-wide shrink-0">
                    HH
                  </span>
                </div>
                {typeof restaurant.cheapest_drink_price === "number" && (
                  <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                    {formatDishPrice(restaurant.cheapest_drink_price)}
                  </span>
                )}
              </div>
            )}
            {restaurant.menu_summary && (
              <p className="py-2 text-[12px] text-slate-600 leading-snug line-clamp-2">
                {restaurant.menu_summary}
              </p>
            )}
          </div>
        ) : null}

        {/* Expanded Drawer: Weekly HH Schedule, Address, Transparent Benchmark Math */}
        {expanded && (
          <div
            data-testid="spot-expanded-details"
            className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2 text-[12px] text-slate-700"
          >
            {restaurant.address && (
              <div>
                <span className="font-bold text-slate-900">Address: </span>
                {restaurant.google_maps_url ? (
                  <a
                    href={restaurant.google_maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-700 hover:underline inline-flex items-center gap-1"
                  >
                    <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                      <circle cx="12" cy="10" r="3" />
                    </svg>
                    {restaurant.address}
                  </a>
                ) : (
                  <span>{restaurant.address}</span>
                )}
              </div>
            )}
            {hasHH && (
              <div>
                <div className="font-bold text-slate-900 mb-0.5">Happy Hour Schedule</div>
                <p className="text-slate-600 leading-relaxed">{formatHappyHours(restaurant)}</p>
              </div>
            )}
            {evaluation.hasValueData && allInEffective !== null && (
              <div className="pt-1 border-t border-slate-200/80 text-slate-600">
                <span className="font-bold text-slate-900">Why this verdict: </span>
                Typical {evaluation.tierLabel} meal near this rating runs{" "}
                <strong className="text-slate-900">~${allInExpected}</strong>
                {isAllIn ? ` (incl. 7.75% tax + ${getTipPercent(evaluation.tier)}% tip)` : " menu $"}. Here:{" "}
                <strong className="text-slate-900">~${allInEffective}</strong>.
              </div>
            )}
            {restaurant.source && (
              <div className="text-[11px] text-slate-400">
                Source: {restaurant.source}
                {restaurant.freshness_date ? ` · Updated ${restaurant.freshness_date}` : ""}
              </div>
            )}
          </div>
        )}

        {/* Layer 4: 1-Tap Action Row (>= 44px height) */}
        <div className="flex items-center gap-2 pt-0.5">
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#047857] hover:bg-[#065f46] text-white text-[13.5px] font-bold flex items-center justify-center gap-1.5 transition-colors"
          >
            Directions
            <span aria-hidden="true">↗</span>
          </a>
          {menuUrl && (
            <a
              href={menuUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-[13px] font-bold flex items-center justify-center transition-colors"
            >
              Menu
            </a>
          )}
          {cleanPhone && (
            <a
              href={`tel:${restaurant.phone_number}`}
              className="min-h-[44px] px-3.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-[13px] font-bold flex items-center justify-center transition-colors"
            >
              Call
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
