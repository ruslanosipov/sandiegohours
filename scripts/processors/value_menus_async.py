"""
Async full-menu value processor: fetches regular dining menus (and happy hour
menus when available), extracts realistic 1-person meal prices and 2-3 standout
high-value dishes, and verifies every extracted dish & price against source text.
"""
import asyncio
import html as html_lib
import re
import statistics
import sys
from datetime import date
from pathlib import Path
from typing import Awaitable, Callable, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

sys.path.insert(0, str(Path(__file__).parent.parent))

from ai import AsyncOpenRouterClient
from ai.prompts import format_value_menu_prompt
from fetchers.website import AsyncWebsiteFetcher, _same_site, _strip_query_fragment
from parsers.content_parsers import parse_value_menu_response
from storage import Restaurant

# Paths most likely to host the regular food/dining menu (unlike HH priority paths)
DINING_MENU_PATHS = [
    "/menu",
    "/menus",
    "/food-menu",
    "/food",
    "/dinner-menu",
    "/dinner",
    "/lunch",
    "/eat",
]

_MENU_LINK_RE = re.compile(
    r'\b(menu|menus|food|dinner|lunch|eat|entrees|mains|kitchen|tacos|burgers|pasta|sushi|ramen)\b',
    re.IGNORECASE,
)
_SKIP_LINK_RE = re.compile(
    r'(catering|private.?event|gift.?card|merch|shop|careers|jobs|press|about|contact|reserv|book|instagram|facebook|yelp|tiktok|twitter|mailto:|tel:|javascript:|#)',
    re.IGNORECASE,
)
_HREF_TAG_RE = re.compile(
    r'<a\b[^>]*href\s*=\s*["\']([^"\']+)["\'][^>]*>(.*?)</a>',
    re.IGNORECASE | re.DOTALL,
)
_PRICE_TOKEN_RE = re.compile(r'\$\s*\d{1,3}(?:\.\d{2})?|\b\d{1,2}\.\d{2}\b')
_PROMPT_ECHO_SIGNATURES = (
    "$6 beers, $8 cocktails, $8 burgers and sliders",
    "$6 beers, $8 cocktails, and $8 burgers",
    "$6 beers, $8 cocktails, sliders, and burgers",
)
_STOP_WORDS = {
    "the", "and", "with", "for", "from", "this", "that", "your", "our",
    "plate", "dish", "meal", "combo", "special", "house", "style", "side",
    "fresh", "served", "choice", "half", "full", "mini", "single", "double",
    "all", "day", "happy", "hour", "lunch", "dinner",
}


def is_prompt_echo_summary(summary: str) -> bool:
    """Detect legacy vision-prompt template leakage in menu_data.csv."""
    if not summary:
        return False
    norm = re.sub(r"\s+", " ", summary.strip().lower())
    return any(sig in norm for sig in _PROMPT_ECHO_SIGNATURES)


def count_price_mentions(text: str) -> int:
    """Count dollar/decimal price patterns in cleaned page text."""
    if not text:
        return 0
    return len(_PRICE_TOKEN_RE.findall(text))


def extract_dining_menu_links(raw_html: str, base_url: str, limit: int = 4) -> List[str]:
    """Find same-site regular dining menu links from homepage HTML."""
    if not raw_html or not base_url:
        return []
    base_parsed = urlparse(base_url)
    scored: List[Tuple[int, str]] = []
    seen = set()

    for href, inner in _HREF_TAG_RE.findall(raw_html):
        href = html_lib.unescape(href).strip()
        if not href or _SKIP_LINK_RE.search(href):
            continue
        if href.lower().endswith((".pdf", ".jpg", ".jpeg", ".png", ".webp")):
            continue
        abs_url = urljoin(base_url, href)
        parsed = urlparse(abs_url)
        if parsed.scheme not in ("http", "https"):
            continue
        if not _same_site(parsed.netloc, base_parsed.netloc):
            continue
        clean_url = parsed._replace(fragment="").geturl().rstrip("/")
        if clean_url in seen or clean_url == base_url.rstrip("/"):
            continue

        label = re.sub(r"<[^>]+>", " ", html_lib.unescape(inner))
        label = re.sub(r"\s+", " ", label).strip()
        path_lower = parsed.path.lower()

        score = 0
        if re.search(r'/(menus?|food|dinner|lunch|eat)(/|$)', path_lower):
            score += 4
        elif _MENU_LINK_RE.search(path_lower):
            score += 2
        if _MENU_LINK_RE.search(label):
            score += 3
        if "happy" in path_lower or "happy" in label.lower():
            score -= 1  # prefer main dining menu first; HH handled separately
        if "drink" in path_lower or "wine" in path_lower or "cocktail" in path_lower:
            score -= 2

        if score > 0:
            seen.add(clean_url)
            scored.append((score, clean_url))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [u for _, u in scored[:limit]]


def price_appears_in_text(price: float, haystack: str) -> bool:
    """Verify the numeric price actually appears in the menu text."""
    if not haystack or price is None:
        return False
    # Match e.g. 14.50, 14.5, 14 (when price is integer)
    candidates = [f"{price:.2f}"]
    if abs(price - round(price)) < 1e-6:
        int_str = str(int(round(price)))
        candidates.append(int_str)
    else:
        candidates.append(f"{price:.1f}")

    for cand in candidates:
        # Word/symbol boundary around price so 14 doesn't match 1450
        pattern = rf'(?:^|[^\d.])\$?\s*{re.escape(cand)}(?:[^\d]|$)'
        if re.search(pattern, haystack):
            return True
    return False


def dish_grounded_in_text(name: str, price: float, haystack: str) -> bool:
    """Verify both the dish name (meaningful token) and price exist in source text."""
    if not name or not haystack:
        return False
    if not price_appears_in_text(price, haystack):
        return False
    cleaned = re.sub(r"\$[\d.]+", "", name).strip().lower()
    hay_lower = haystack.lower()
    if cleaned in hay_lower:
        return True
    tokens = [
        w for w in re.split(r"[^a-z0-9]+", cleaned)
        if len(w) > 3 and w not in _STOP_WORDS
    ]
    if not tokens:
        tokens = [w for w in re.split(r"[^a-z0-9]+", cleaned) if len(w) >= 3]
    if not tokens:
        return False
    return any(tok in hay_lower for tok in tokens)


def infer_fallback_tier(price_level: str, meal_price: Optional[float]) -> str:
    """Deterministic tier fallback combining Google price_level and meal price."""
    pl = (price_level or "").upper()
    if pl in ("PRICE_LEVEL_EXPENSIVE", "PRICE_LEVEL_VERY_EXPENSIVE"):
        return "upscale"
    if pl == "PRICE_LEVEL_INEXPENSIVE":
        return "quick"
    if meal_price is not None:
        if meal_price >= 30:
            return "upscale"
        if meal_price <= 15.5:
            return "quick"
    return "casual"


_NON_FOOD_DISH_RE = re.compile(
    r'\b(tote bag|t-shirt|hoodie|merch|gift card|4-pack|6-pack|collab|ticket|wine club|sauvignon|pinot noir|malbec|sangria)\b',
    re.IGNORECASE,
)
_SINGLE_UNIT_DISH_RE = re.compile(
    r'\b(taco|tacos|quesabirria|quesibirria|skewer|skewers|slider|sliders|oyster|slice|slices)\b',
    re.IGNORECASE,
)


def sanitize_value_record(record: dict) -> Optional[dict]:
    """Post-extraction hygiene: drop merch/alcohol items and scale single-taco/skewer meal prices."""
    dishes = []
    for d in record.get("key_dishes") or []:
        name = html_lib.unescape(str(d.get("name") or "")).strip()
        if not name or _NON_FOOD_DISH_RE.search(name):
            continue
        if name.isupper() and len(name) > 4:
            name = name.title()
        dishes.append({
            **d,
            "name": name,
            "note": html_lib.unescape(str(d.get("note") or "")).strip(),
        })
    if not dishes:
        return None
    record["key_dishes"] = dishes

    mp = record.get("meal_price_usd")
    if isinstance(mp, (int, float)) and mp < 8.0:
        all_names = " ".join(d["name"] for d in dishes)
        if _SINGLE_UNIT_DISH_RE.search(all_names):
            mult = 3 if mp < 6.0 else 2
            record["meal_price_usd"] = round(mp * mult, 2)

    hh_p = record.get("hh_meal_price_usd")
    if isinstance(hh_p, (int, float)) and hh_p < 7.0:
        record["hh_meal_price_usd"] = round(max(9.0, hh_p * 3), 2)

    return record


def compute_benchmarks(venues: Dict[str, dict]) -> Dict[str, Dict[str, float]]:
    """Compute neighborhood-wide and default tier meal-price medians from parsed data."""
    defaults = {"quick": 15.0, "casual": 24.0, "upscale": 40.0}
    by_tier: Dict[str, List[float]] = {"quick": [], "casual": [], "upscale": []}
    for v in venues.values():
        tier = v.get("dining_tier")
        price = v.get("meal_price_usd")
        if tier in by_tier and isinstance(price, (int, float)) and price > 0:
            by_tier[tier].append(float(price))

    computed = {}
    for tier, default_val in defaults.items():
        vals = by_tier[tier]
        computed[tier] = round(statistics.median(vals), 1) if len(vals) >= 8 else default_val

    return {"downtown": computed}


class AsyncValueMenuProcessor:
    """Async processor that parses full dining menus + HH deals into structured value records."""

    def __init__(
        self,
        ai_client: AsyncOpenRouterClient,
        fetcher: Optional[AsyncWebsiteFetcher] = None,
    ):
        self.ai = ai_client
        self.fetcher = fetcher or AsyncWebsiteFetcher()

    async def _discover_menu_text(
        self,
        restaurant: Restaurant,
    ) -> Tuple[Optional[str], Optional[str]]:
        """Find the best food-menu page(s) containing actual dish prices."""
        base_url = (restaurant.website_url or "").strip()
        if not base_url:
            return None, None

        candidates: List[str] = []

        # 1. Fetch homepage raw HTML to discover real menu nav links
        home_html = await self.fetcher.afetch(base_url, use_cache=True)
        if home_html:
            candidates.extend(extract_dining_menu_links(home_html, base_url, limit=3))

        # 2. If restaurant already has a known menu_url, include it too
        if restaurant.menu_url and restaurant.menu_url not in candidates:
            candidates.append(restaurant.menu_url)

        # 3. Probe top standard dining menu paths if homepage links didn't yield enough
        if len(candidates) < 2:
            stripped = _strip_query_fragment(base_url)
            for path in DINING_MENU_PATHS[:4]:
                probe = f"{stripped}{path}"
                if probe not in candidates:
                    candidates.append(probe)

        # Always allow homepage itself as a fallback (many single-page restaurants put menu on /)
        if base_url not in candidates:
            candidates.append(base_url)

        # Fetch up to 4 candidate pages and pick the richest menu text by price count
        best_url: Optional[str] = None
        best_text: str = ""
        best_prices: int = 0
        hh_text: str = ""

        for url in candidates[:4]:
            text = await self.fetcher.afetch_clean(url)
            if not text or len(text) < 120:
                continue
            prices = count_price_mentions(text)
            if prices > best_prices or (prices == best_prices and len(text) > len(best_text)):
                best_prices = prices
                best_text = text
                best_url = url
            # Early exit if we found a clear rich menu (>= 12 prices)
            if best_prices >= 12:
                break

        # If restaurant has happy hour and our best page didn't mention happy hour,
        # also peek at existing HH menu_url to combine both in one prompt.
        if restaurant.happy_hour_times and restaurant.menu_url and restaurant.menu_url != best_url:
            if "happy hour" not in best_text.lower():
                extra = await self.fetcher.afetch_clean(restaurant.menu_url)
                if extra and count_price_mentions(extra) >= 2:
                    hh_text = extra[:2500]

        if not best_text or best_prices < 2:
            if hh_text and count_price_mentions(hh_text) >= 2:
                return restaurant.menu_url or base_url, hh_text
            return None, None

        combined = best_text[:6500]
        if hh_text:
            combined = f"{combined}\n\n--- HAPPY HOUR MENU ---\n{hh_text}"
        return best_url, combined

    async def process(self, restaurant: Restaurant) -> Optional[dict]:
        """Parse and verify meal pricing + key dishes for a single restaurant."""
        if not restaurant.website_url:
            return None

        menu_url, text = await self._discover_menu_text(restaurant)
        if not text:
            return None

        try:
            prompt = format_value_menu_prompt(
                restaurant_name=restaurant.restaurant_name,
                text=text,
                price_level=restaurant.price_level or None,
                happy_hour_times=restaurant.happy_hour_times or None,
                generative_summary=restaurant.generative_summary or None,
            )
            raw = await self.ai.acomplete(
                prompt=prompt,
                system=(
                    "You are a strict restaurant menu analyst. Extract ONLY dishes "
                    "and exact dollar prices explicitly present in the provided menu text. "
                    "Return valid JSON only."
                ),
                temperature=0.05,
            )
            parsed = parse_value_menu_response(raw)
        except Exception as exc:
            try:
                print(f"  [ERR] {restaurant.restaurant_name}: {exc}")
            except UnicodeEncodeError:
                print(f"  [ERR] <Unicode>: {exc}")
            return None

        # Ground-truth verification: keep ONLY dishes whose name & price appear in text
        verified_dishes = [
            d for d in parsed["key_dishes"]
            if dish_grounded_in_text(d["name"], d["price"], text)
        ]

        meal_price = parsed["meal_price_usd"]
        hh_meal_price = parsed["hh_meal_price_usd"]

        # If meal_price wasn't returned directly, derive from verified all_day/lunch dishes
        if meal_price is None:
            reg_prices = [d["price"] for d in verified_dishes if d["window"] != "happy_hour" and d["price"] >= 8.0]
            if reg_prices:
                meal_price = round(statistics.median(reg_prices), 2)

        # Require at least one real meal price AND at least one verified dish
        if (meal_price is None and hh_meal_price is None) or not verified_dishes:
            return None

        tier = parsed["dining_tier"] or infer_fallback_tier(restaurant.price_level, meal_price)

        return sanitize_value_record({
            "place_id": (restaurant.place_id or "").strip(),
            "restaurant_name": restaurant.restaurant_name,
            "dining_tier": tier,
            "meal_price_usd": meal_price,
            "hh_meal_price_usd": hh_meal_price,
            "menu_source_url": menu_url or restaurant.website_url,
            "freshness_date": date.today().isoformat(),
            "key_dishes": verified_dishes,
        })

    async def process_batch(
        self,
        restaurants: List[Restaurant],
        concurrency: int = 20,
        per_task_timeout: float = 40.0,
        checkpoint_every: int = 15,
        checkpoint_callback: Optional[Callable[[Dict[str, dict], int, int], Awaitable[None]]] = None,
    ) -> Dict[str, dict]:
        """Process a list of restaurants concurrently with incremental checkpointing."""
        total = len(restaurants)
        sem = asyncio.Semaphore(concurrency)
        results: Dict[str, dict] = {}
        completed = 0

        async def _run_one(r: Restaurant):
            nonlocal completed
            async with sem:
                record = None
                try:
                    record = await asyncio.wait_for(self.process(r), timeout=per_task_timeout)
                except asyncio.TimeoutError:
                    pass
                except Exception:
                    pass

                if record:
                    key = record["place_id"] or record["restaurant_name"]
                    results[key] = record
                    try:
                        mp = record.get("meal_price_usd")
                        hp = record.get("hh_meal_price_usd")
                        print(
                            f"  [OK] {r.restaurant_name} | tier={record['dining_tier']} "
                            f"| meal=${mp} | hh=${hp} | dishes={len(record['key_dishes'])}"
                        )
                    except UnicodeEncodeError:
                        print("  [OK] <Unicode venue>")

                completed += 1
                if completed % 10 == 0 or completed == total:
                    print(f"Progress: {completed}/{total} checked ({len(results)} parsed with verified dishes)")
                if checkpoint_every > 0 and checkpoint_callback and completed % checkpoint_every == 0:
                    await checkpoint_callback(results, completed, total)

        await asyncio.gather(*[_run_one(r) for r in restaurants])
        return results
