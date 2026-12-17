"use client";

import React from "react";
import { HappyHourPlace } from "@/types/happy-hour";
import { formatDistance } from "@/lib/distance-utils";
import {
  DealVerdict,
  MealValueEvaluation,
  PriceDisplayMode,
  formatVerdictHeadline,
} from "@/lib/value-parity";
import { getNeighborhoodLabel } from "../data/neighborhoods";

export interface RankedSpotItem {
  key: string;
  restaurant: HappyHourPlace;
  evaluation: MealValueEvaluation;
  verdict: DealVerdict;
  isActive: boolean;
}

export type SheetSortOption = "value" | "distance" | "name";

interface TopDealsSheetProps {
  items: RankedSpotItem[];
  totalInView: number;
  priceMode: PriceDisplayMode;
  sortBy: SheetSortOption;
  hasUserLocation: boolean;
  onSortChange: (next: SheetSortOption) => void;
  onSelectSpot: (key: string) => void;
  onClose: () => void;
}

const BADGE_CLASS: Record<DealVerdict, string> = {
  steal: "bg-[#047857] text-white",
  good_deal: "bg-[#FBBF24] text-[#111827]",
  fair: "bg-slate-200 text-slate-700",
  inactive_hh: "bg-slate-100 text-slate-500",
  info_only: "bg-emerald-100 text-emerald-800",
};

export default function TopDealsSheet({
  items,
  totalInView,
  priceMode,
  sortBy,
  hasUserLocation,
  onSortChange,
  onSelectSpot,
  onClose,
}: TopDealsSheetProps) {
  return (
    <section
      data-testid="top-deals-sheet"
      aria-label="Top deals in view"
      className="fixed lg:absolute left-2.5 right-2.5 bottom-[max(10px,env(safe-area-inset-bottom))] lg:left-4 lg:right-auto lg:top-[110px] lg:bottom-auto lg:w-[376px] z-[510] bg-white rounded-2xl border border-slate-200 shadow-[0_14px_38px_rgba(15,23,42,0.22)] overflow-hidden flex flex-col max-h-[56dvh] lg:max-h-[calc(100dvh-130px)]"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200/80 flex items-center justify-between gap-2 bg-slate-50/90">
        <div className="min-w-0">
          <h2 className="text-[14px] font-extrabold text-slate-900">
            Top Deals Here
            <span className="ml-1.5 text-[12px] font-semibold text-slate-500">
              (top {items.length} of {totalInView})
            </span>
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label htmlFor="sheet-sort-select" className="sr-only">
            Sort deals
          </label>
          <select
            id="sheet-sort-select"
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SheetSortOption)}
            className="text-[12px] font-semibold bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700 focus:outline-none focus:border-emerald-600"
          >
            <option value="value">Best Deal</option>
            <option value="distance" disabled={!hasUserLocation}>
              Nearest
            </option>
            <option value="name">A-Z</option>
          </select>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close top deals"
            className="w-9 h-9 rounded-full hover:bg-slate-200/80 text-slate-600 flex items-center justify-center transition-colors"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Capped Top-8 List */}
      <div className="overflow-y-auto divide-y divide-slate-100">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-slate-500">
            No spots match your current filters in this area. Zoom out or clear a filter chip.
          </div>
        ) : (
          items.map(({ key, restaurant, evaluation, verdict, isActive }) => {
            const headline = formatVerdictHeadline(evaluation, priceMode);
            const area = restaurant.neighborhood
              ? getNeighborhoodLabel(restaurant.neighborhood)
              : "";
            const ratingNum = parseFloat(restaurant.rating || "");

            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectSpot(key)}
                className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 active:bg-slate-100 transition-colors flex items-center justify-between gap-2.5 min-h-[56px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[14px] font-bold text-slate-900 truncate">
                      {restaurant.restaurant_name}
                    </span>
                    {isActive && (
                      <span
                        title="Happy Hour live now"
                        className="inline-flex items-center text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded shrink-0"
                      >
                        ⚡ HH
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[12px] text-slate-500 truncate">
                    {!isNaN(ratingNum) && ratingNum > 0 ? `${ratingNum.toFixed(1)}★` : ""}
                    {area ? `${!isNaN(ratingNum) && ratingNum > 0 ? " · " : ""}${area}` : ""}
                    {typeof restaurant.distance === "number"
                      ? ` · ${formatDistance(restaurant.distance)}`
                      : ""}
                    {headline.comparisonText && verdict !== "info_only"
                      ? ` · ${headline.comparisonText}`
                      : ""}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-0.5 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${BADGE_CLASS[verdict]}`}
                  >
                    {verdict === "steal" ? "★ " : ""}
                    {headline.priceText
                      ? headline.priceText
                          .replace("HH from ", "")
                          .replace(" all-in", "")
                          .replace(" menu", "") +
                        (headline.priceText.startsWith("HH from ") ? "+" : "")
                      : isActive
                        ? "HH"
                        : "Spot"}
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    {headline.badgeLabel}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
