"use client";

import React from "react";
import Link from "next/link";
import { DiningTier } from "@/types/happy-hour";
import { PriceDisplayMode } from "@/lib/value-parity";
import { NEIGHBORHOODS, getNeighborhoodPath } from "../data/neighborhoods";

export type TierFilterOption = "all" | DiningTier;

interface FiltersPopoverProps {
  selectedDay: string;
  selectedTime: string;
  isCustomTime: boolean;
  priceMode: PriceDisplayMode;
  tierFilter: TierFilterOption;
  dealsOnly: boolean;
  loadingExtraPlaces: boolean;
  selectedNeighborhood?: string;
  coveredNeighborhoodIds: Set<string>;
  neighborhoodLinkMode: boolean;
  onDayChange: (day: string) => void;
  onTimeChange: (time: string) => void;
  onResetToNow: () => void;
  onPriceModeChange: (mode: PriceDisplayMode) => void;
  onTierFilterChange: (tier: TierFilterOption) => void;
  onToggleDealsOnly: (checked: boolean) => void;
  onSelectNeighborhood: (id?: string) => void;
  onClose: () => void;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TIME_OPTIONS = Array.from({ length: 24 }, (_, h) => {
  const value = `${h.toString().padStart(2, "0")}:00`;
  const suffix = h >= 12 ? "PM" : "AM";
  const displayHour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return { value, label: `${displayHour}:00 ${suffix}` };
});

export default function FiltersPopover({
  selectedDay,
  selectedTime,
  isCustomTime,
  priceMode,
  tierFilter,
  dealsOnly,
  loadingExtraPlaces,
  selectedNeighborhood,
  coveredNeighborhoodIds,
  neighborhoodLinkMode,
  onDayChange,
  onTimeChange,
  onResetToNow,
  onPriceModeChange,
  onTierFilterChange,
  onToggleDealsOnly,
  onSelectNeighborhood,
  onClose,
}: FiltersPopoverProps) {
  const visibleNeighborhoods = NEIGHBORHOODS.filter(
    (n) => coveredNeighborhoodIds.size === 0 || coveredNeighborhoodIds.has(n.id),
  );

  return (
    <div
      data-testid="filters-popover"
      role="dialog"
      aria-label="Map filters and time"
      className="fixed lg:absolute left-2.5 right-2.5 top-[68px] lg:left-4 lg:right-auto lg:w-[392px] z-[530] bg-white rounded-2xl border border-slate-200 shadow-[0_16px_42px_rgba(15,23,42,0.24)] overflow-hidden flex flex-col max-h-[calc(100dvh-88px)]"
    >
      <div className="px-4 py-3 border-b border-slate-200/80 flex items-center justify-between bg-slate-50/90">
        <h2 className="text-[14px] font-extrabold text-slate-900">Time, Filters &amp; Areas</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close filters"
          className="w-9 h-9 -mr-1.5 rounded-full hover:bg-slate-200 text-slate-600 flex items-center justify-center"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="p-4 overflow-y-auto space-y-4 text-[13px]">
        {/* Day & Time */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Happy Hour Time
            </span>
            {isCustomTime && (
              <button
                type="button"
                onClick={onResetToNow}
                className="text-[12px] font-bold text-emerald-700 hover:underline"
              >
                Reset to Now
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="sr-only">Day</span>
              <select
                aria-label="Day"
                value={selectedDay}
                onChange={(e) => onDayChange(e.target.value)}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 font-semibold text-[13px]"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="sr-only">Time</span>
              <select
                aria-label="Time"
                value={selectedTime}
                onChange={(e) => onTimeChange(e.target.value)}
                className="w-full min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-900 font-semibold text-[13px]"
              >
                {TIME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Price Mode */}
        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
            Pin Price Display
          </span>
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => onPriceModeChange("all_in")}
              className={`min-h-[38px] rounded-lg text-[12.5px] font-bold transition-colors ${
                priceMode === "all_in"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All-In $ (tax+tip)
            </button>
            <button
              type="button"
              onClick={() => onPriceModeChange("menu")}
              className={`min-h-[38px] rounded-lg text-[12.5px] font-bold transition-colors ${
                priceMode === "menu"
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Menu $ (pre-tax)
            </button>
          </div>
        </div>

        {/* Dining Tier */}
        <div>
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
            Dining Style
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: "All Styles" },
                { id: "quick", label: "Quick / Counter" },
                { id: "casual", label: "Sit-Down" },
                { id: "upscale", label: "Upscale $$$" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onTierFilterChange(opt.id)}
                className={`px-3 py-1.5 rounded-full text-[12px] font-bold border transition-colors ${
                  tierFilter === opt.id
                    ? "bg-[#047857] text-white border-[#047857]"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Map Scope */}
        <div className="space-y-2 pt-1 border-t border-slate-100">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Map Scope
          </span>
          <label className="flex items-center gap-2.5 cursor-pointer py-0.5">
            <input
              type="checkbox"
              checked={dealsOnly}
              onChange={(e) => onToggleDealsOnly(e.target.checked)}
              className="w-4 h-4 rounded accent-[#047857]"
            />
            <span className="text-slate-700 font-medium">
              Deals &amp; happy hours only
              {loadingExtraPlaces ? " (loading map…)" : ""}
            </span>
          </label>
        </div>

        {/* Neighborhoods */}
        <div className="pt-1 border-t border-slate-100">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
            Jump to Neighborhood
          </span>
          <div className="flex flex-wrap gap-1.5">
            {neighborhoodLinkMode ? (
              <Link
                href="/"
                prefetch={false}
                onClick={onClose}
                className={`px-2.5 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                  !selectedNeighborhood
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                All San Diego
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onSelectNeighborhood(undefined);
                  onClose();
                }}
                className={`px-2.5 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                  !selectedNeighborhood
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                All San Diego
              </button>
            )}

            {visibleNeighborhoods.map((n) => {
              const isSelected = selectedNeighborhood === n.id;
              const cls = `px-2.5 py-1.5 rounded-full text-[12px] font-semibold border transition-colors ${
                isSelected
                  ? "bg-[#047857] text-white border-[#047857]"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`;
              return neighborhoodLinkMode ? (
                <Link key={n.id} href={getNeighborhoodPath(n.id)} prefetch={false} onClick={onClose} className={cls}>
                  {n.label}
                </Link>
              ) : (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    onSelectNeighborhood(n.id);
                    onClose();
                  }}
                  className={cls}
                >
                  {n.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
