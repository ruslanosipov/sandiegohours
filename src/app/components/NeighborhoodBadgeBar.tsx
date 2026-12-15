'use client';

import React from 'react';
import Link from 'next/link';
import {
  NEIGHBORHOODS,
  getNeighborhoodLabel,
  getNeighborhoodPath,
} from '../data/neighborhoods';

interface NeighborhoodBadgeBarProps {
  /** Set of neighborhood IDs that have at least one restaurant in the current dataset */
  coveredIds: Set<string>;
  /** Currently selected neighborhood filter (undefined = all) */
  selectedId?: string;
  /** Called when a badge is clicked (used when linkMode is false) */
  onSelect: (id: string | undefined) => void;
  /** When true, covered badges navigate directly to dedicated neighborhood pages */
  linkMode?: boolean;
}

export default function NeighborhoodBadgeBar({
  coveredIds,
  selectedId,
  onSelect,
  linkMode = false,
}: NeighborhoodBadgeBarProps) {
  const covered = NEIGHBORHOODS.filter((n) => coveredIds.has(n.id));
  const uncovered = NEIGHBORHOODS.filter((n) => !coveredIds.has(n.id));

  const badgeClass = (active: boolean, disabled: boolean) =>
    `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
      disabled
        ? 'bg-gray-100 text-gray-400 cursor-not-allowed hidden sm:inline-flex'
        : active
          ? 'bg-emerald-600 text-white'
          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
    }`;

  const Badge = ({
    id,
    label,
    active,
    disabled,
  }: {
    id: string;
    label: string;
    active: boolean;
    disabled: boolean;
  }) => {
    if (linkMode && !disabled) {
      return (
        <Link
          href={active ? '/' : getNeighborhoodPath(id)}
          className={badgeClass(active, false)}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80" />
          {label}
        </Link>
      );
    }

    return (
      <button
        type="button"
        onClick={() => !disabled && onSelect(active ? undefined : id)}
        disabled={disabled}
        className={badgeClass(active, disabled)}
      >
        {!disabled && (
          <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80" />
        )}
        {label}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto sm:overflow-visible flex-nowrap sm:flex-wrap pb-1 sm:pb-0">
        <span className="text-xs font-medium text-gray-500 uppercase tracking-wide mr-1 shrink-0">
          Coverage
        </span>
        {covered.map((n) => (
          <Badge
            key={n.id}
            id={n.id}
            label={getNeighborhoodLabel(n.id)}
            active={selectedId === n.id}
            disabled={false}
          />
        ))}
        {uncovered.map((n) => (
          <Badge
            key={n.id}
            id={n.id}
            label={getNeighborhoodLabel(n.id)}
            active={false}
            disabled={true}
          />
        ))}
        <span className="hidden sm:inline text-xs text-gray-400 ml-1">
          (these are neighborhoods I find myself in —{' '}
          <a
            href="mailto:ruslan+happyhours@rosipov.com"
            className="underline hover:text-gray-600"
          >
            email me
          </a>{' '}
          if you want your neighborhood included)
        </span>
      </div>
      {selectedId && (
        linkMode ? (
          <Link
            href="/"
            className="text-xs text-gray-400 hover:text-gray-600 underline self-start"
          >
            View all San Diego neighborhoods
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onSelect(undefined)}
            className="text-xs text-gray-400 hover:text-gray-600 underline self-start"
          >
            Clear neighborhood filter
          </button>
        )
      )}
    </div>
  );
}
