"""
CLI runner to parse full dining menus into public/value_menus.json and scrub
legacy prompt-echo rows from public/menu_data.csv.

Usage:
    python scripts/parse_value_menus.py --downtown --limit 120
    python scripts/parse_value_menus.py --all --concurrency 25
"""
import argparse
import asyncio
import csv
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from ai import AsyncOpenRouterClient
from ai.openrouter import load_local_dotenv
from fetchers.website import AsyncWebsiteFetcher
from processors.value_menus_async import (
    AsyncValueMenuProcessor,
    compute_benchmarks,
    is_prompt_echo_summary,
)
from storage import Restaurant

HAPPY_HOURS_CSV = ROOT / "public" / "happy_hours.csv"
MENU_DATA_CSV = ROOT / "public" / "menu_data.csv"
VALUE_MENUS_JSON = ROOT / "public" / "value_menus.json"
CACHE_DIR = ROOT / ".cache" / "websites"


def scrub_menu_data_csv(path: Path = MENU_DATA_CSV) -> int:
    """Remove rows in menu_data.csv polluted by the old vision-prompt example echo."""
    if not path.exists():
        return 0
    with path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or []
        rows = list(reader)

    cleaned = []
    removed = 0
    for row in rows:
        if is_prompt_echo_summary(row.get("menu_summary", "")):
            removed += 1
            continue
        cleaned.append(row)

    if removed > 0:
        with path.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(cleaned)
    return removed


def scrub_happy_hours_csv(path: Path = HAPPY_HOURS_CSV) -> int:
    """Clear echoed menu summary/price columns in happy_hours.csv while preserving venues."""
    if not path.exists():
        return 0
    with path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or []
        rows = list(reader)

    cleared = 0
    for row in rows:
        if is_prompt_echo_summary(row.get("menu_summary", "")):
            for col in (
                "cheapest_drink",
                "cheapest_drink_price",
                "cheapest_food",
                "cheapest_food_price",
                "menu_summary",
            ):
                if col in row:
                    row[col] = ""
            cleared += 1

    if cleared > 0:
        with path.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
    return cleared


_NON_MEAL_VENUE_RE = (
    "ice cream", "salt & straw", "juicery", "juice", "wine shop", "wine bank",
    "winehouse", "vino carta", "cigar", "hookah", "tabac", "tobacco", "smoke shop",
    "vape", "boba", "cannabis", "dispensary", "nail", "salon", "spa ", "massage",
    "gaslamp quarter", "comedy", "barber", "pub crawl", "skatepark", "recreation",
    "grocery", "ralphs", "observatory", "starbucks", "dunkin", "7-eleven", "liquor",
)

NEIGHBORHOOD_BOUNDS = {
    "north_park": (32.740, -117.145, 32.756, -117.115),
    "south_park": (32.715, -117.142, 32.740, -117.115),
    "normal_heights": (32.755, -117.135, 32.775, -117.110),
    "university_heights": (32.752, -117.150, 32.768, -117.133),
    "bankers_hill": (32.725, -117.172, 32.743, -117.152),
    "hillcrest": (32.735, -117.170, 32.760, -117.145),
    "little_italy": (32.715, -117.170, 32.730, -117.155),
    "gaslamp": (32.705, -117.165, 32.720, -117.155),
    "downtown": (32.702, -117.175, 32.728, -117.142),
    "kensington_talmadge": (32.755, -117.112, 32.778, -117.075),
    "little_saigon": (32.735, -117.115, 32.756, -117.075),
    "ocean_beach": (32.735, -117.260, 32.755, -117.235),
    "mission_valley": (32.755, -117.200, 32.796, -117.090),
    "clairemont": (32.785, -117.225, 32.835, -117.165),
    "convoy": (32.805, -117.165, 32.845, -117.125),
    "sd_corridor": (32.702, -117.225, 32.845, -117.075),
}


def is_non_meal_venue(name: str) -> bool:
    low = (name or "").lower()
    return any(tok in low for tok in _NON_MEAL_VENUE_RE)


def row_matches_neighborhood(row: dict, neighborhood: str) -> bool:
    """Return True if a CSV row belongs to the requested neighborhood (or 'all')."""
    if not neighborhood or neighborhood == "all":
        return True
    addr = (row.get("address") or "").lower()
    if neighborhood == "downtown" and "92101" in addr:
        return True
    bounds = NEIGHBORHOOD_BOUNDS.get(neighborhood)
    if not bounds:
        return False
    try:
        lat = float(row.get("latitude") or "")
        lng = float(row.get("longitude") or "")
    except ValueError:
        return False
    south, west, north, east = bounds
    return south <= lat <= north and west <= lng <= east


def load_restaurants(
    neighborhood: str = "downtown",
    min_rating: float = 4.0,
) -> List[Restaurant]:
    """Load restaurants from happy_hours.csv scoped by neighborhood."""
    restaurants: List[Restaurant] = []
    with HAPPY_HOURS_CSV.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            if not row_matches_neighborhood(row, neighborhood):
                continue
            if is_non_meal_venue(row.get("restaurant_name", "")):
                continue
            website = (row.get("website_url") or "").strip()
            if not website:
                continue
            # Skip obvious non-meal businesses (coffee shops, bakeries/ice cream only, etc.)
            try:
                rating = float(row.get("rating") or 0)
            except ValueError:
                rating = 0.0
            try:
                reviews = int(float(row.get("review_count") or 0))
            except ValueError:
                reviews = 0
            if rating < min_rating or reviews < 25:
                continue

            restaurants.append(
                Restaurant(
                    restaurant_name=row.get("restaurant_name", ""),
                    address=row.get("address", ""),
                    phone_number=row.get("phone_number", ""),
                    website_url=website,
                    happy_hour_times=row.get("happy_hour_times", ""),
                    regular_hours=row.get("regular_hours", ""),
                    rating=row.get("rating", ""),
                    review_count=row.get("review_count", ""),
                    price_level=row.get("price_level", ""),
                    source=row.get("source", ""),
                    freshness_date=row.get("freshness_date", ""),
                    latitude=row.get("latitude"),
                    longitude=row.get("longitude"),
                    place_id=row.get("place_id", ""),
                    google_maps_url=row.get("google_maps_url", ""),
                    generative_summary=row.get("generative_summary", ""),
                    menu_url=row.get("menu_url") or None,
                )
            )

    # Prioritize highest review count (most reliable local dining spots first)
    restaurants.sort(key=lambda r: int(float(r.review_count or 0)), reverse=True)
    return restaurants


def load_existing_value_menus(path: Path = VALUE_MENUS_JSON) -> Dict[str, dict]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data.get("venues", {}) if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_value_menus(venues: Dict[str, dict], path: Path = VALUE_MENUS_JSON) -> None:
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "neighborhood_benchmarks": compute_benchmarks(venues),
        "venues": venues,
    }
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


async def main_async(args: argparse.Namespace) -> None:
    if args.scrub_echo:
        removed = scrub_menu_data_csv()
        cleared = scrub_happy_hours_csv()
        print(f"Scrubbed {removed} rows from public/menu_data.csv and cleared {cleared} summaries in public/happy_hours.csv")

    load_local_dotenv(ROOT)
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key and not gemini_key:
        print("ERROR: Neither OPENROUTER_API_KEY nor GEMINI_API_KEY is set.")
        sys.exit(1)

    out_path = Path(args.out) if args.out else VALUE_MENUS_JSON
    existing = load_existing_value_menus(out_path) if args.resume else {}
    base_existing = load_existing_value_menus(VALUE_MENUS_JSON) if args.resume and out_path != VALUE_MENUS_JSON else {}
    scope = "all" if args.all else args.neighborhood
    candidates = load_restaurants(neighborhood=scope, min_rating=args.min_rating)

    if args.resume:
        candidates = [
            r for r in candidates
            if (r.place_id or r.restaurant_name) not in existing
            and (r.place_id or r.restaurant_name) not in base_existing
        ]

    if args.limit and args.limit > 0:
        candidates = candidates[: args.limit]

    print(
        f"Parsing value menus for {len(candidates)} venues "
        f"(existing cached: {len(existing)}, scope={scope})"
    )
    if not candidates:
        save_value_menus(existing, out_path)
        return

    merged = dict(existing)

    async def checkpoint(new_results: Dict[str, dict], done: int, total: int) -> None:
        merged.update(new_results)
        save_value_menus(merged, out_path)
        print(f"  [Checkpoint] Saved {len(merged)} total venues ({done}/{total})")

    async with AsyncOpenRouterClient(
        api_key=api_key,
        gemini_api_key=gemini_key,
        max_concurrent=args.concurrency,
    ) as ai_client:
        async with AsyncWebsiteFetcher(
            cache_dir=CACHE_DIR,
            enable_js_render=not args.no_js,
        ) as fetcher:
            processor = AsyncValueMenuProcessor(ai_client=ai_client, fetcher=fetcher)
            new_results = await processor.process_batch(
                candidates,
                concurrency=args.concurrency,
                per_task_timeout=args.timeout,
                checkpoint_every=20,
                checkpoint_callback=checkpoint,
            )

    merged.update(new_results)
    save_value_menus(merged, out_path)
    print(f"Done! Saved {len(merged)} verified value-menu venues to {out_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Parse full restaurant menus for value dining.")
    parser.add_argument("--all", action="store_true", help="Parse all neighborhoods.")
    parser.add_argument(
        "--neighborhood",
        default="downtown",
        help="Neighborhood ID to parse (e.g. downtown, north_park, hillcrest, convoy).",
    )
    parser.add_argument("--limit", type=int, default=160, help="Max venues to parse in this run (0 = unlimited).")
    parser.add_argument("--concurrency", type=int, default=20, help="Concurrent website + AI workers.")
    parser.add_argument("--timeout", type=float, default=35.0, help="Per-venue timeout seconds.")
    parser.add_argument("--min-rating", type=float, default=4.1, help="Minimum Google rating to parse.")
    parser.add_argument("--no-resume", dest="resume", action="store_false", help="Re-parse even if already in value_menus.json.")
    parser.add_argument("--no-js", action="store_true", help="Disable Playwright JS render fallback for faster static pass.")
    parser.add_argument("--scrub-echo", action="store_true", default=True, help="Scrub legacy prompt-echo rows from menu_data.csv.")
    parser.add_argument("--out", default="", help="Optional alternate output JSON path (for parallel sharded runs).")
    args = parser.parse_args()
    asyncio.run(main_async(args))


if __name__ == "__main__":
    main()
