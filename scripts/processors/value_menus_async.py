"""
Async full-menu value processor: fetches regular dining menus (and happy hour
menus when available), extracts realistic 1-person meal prices and 2-3 standout
high-value dishes, and verifies every extracted dish & price against source text.
"""
import asyncio
import base64
import html as html_lib
import io
import json
import re
import statistics
import sys
from datetime import date
from pathlib import Path
from typing import Awaitable, Callable, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

try:
    from pypdf import PdfReader as _PdfReader
except ImportError:
    try:
        from PyPDF2 import PdfReader as _PdfReader
    except ImportError:
        _PdfReader = None

try:
    import pymupdf as _pymupdf
except ImportError:
    _pymupdf = None

sys.path.insert(0, str(Path(__file__).parent.parent))

from ai import AsyncOpenRouterClient
from ai.prompts import format_value_menu_image_prompt, format_value_menu_prompt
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
_BARE_PRICE_RE = re.compile(
    r'(?:(?<=[\s|•·—–-])|(?<=\bfor\s))([1-6]\d(?:\.\d{1,2})?|[7-9](?:\.\d{2}))(?=\s*(?:[|•·\n,.]|$))'
)
_ORDERING_HOST_RE = re.compile(
    r'(takein\.com/producer|tmt\.spotapps\.co/ordering-menu|clover\.com/online-ordering|'
    r'direct\.chownow\.com|order\.toasttab\.com|toasttab\.com/local/order|'
    r'popmenu\.com|order\.online/business|square\.site|bento\.me)',
    re.IGNORECASE,
)
_SPOT_ID_RE = re.compile(r'spot_id=(\d{3,8})')
_PDF_URL_RE = re.compile(r'href\s*=\s*["\']([^"\'#]+\.pdf(?:\?[^"\'#]*)?)["\']', re.IGNORECASE)
_SCRIPT_TAG_RE = re.compile(r'<script[^>]*>(.*?)</script>', re.IGNORECASE | re.DOTALL)
_FOOD_HINT_RE = re.compile(
    r'\b(burger|taco|salad|pasta|sandwich|pizza|chicken|steak|brunch|breakfast|noodle|pho|ramen|burrito|entree|bowl|wings|fries)\b',
    re.IGNORECASE,
)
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


_PROMPT_ECHO_RE = re.compile(
    r'\$6\s+(?:beers?|drafts?)\b.*\$8\s+cocktails?\b',
    re.IGNORECASE,
)


def is_prompt_echo_summary(summary: str) -> bool:
    """Detect legacy vision-prompt template leakage in menu_data.csv."""
    if not summary:
        return False
    norm = re.sub(r"\s+", " ", summary.strip().lower())
    return any(sig in norm for sig in _PROMPT_ECHO_SIGNATURES) or bool(_PROMPT_ECHO_RE.search(norm))


def count_price_mentions(text: str) -> int:
    """Count dollar/decimal prices plus bare menu integers (ignoring years/zips)."""
    if not text:
        return 0
    explicit = len(_PRICE_TOKEN_RE.findall(text))
    if explicit >= 5:
        return explicit
    # Also count bare 2-digit menu prices (e.g. "3 for 21 | 4 for 25" or "Margherita 22.")
    cleaned = re.sub(r'\b(?:19|20)\d{2}\b|\b9\d{4}\b|\b\d{1,2}:\d{2}\b', ' ', text)
    bare = len(_BARE_PRICE_RE.findall(cleaned))
    return explicit + bare


def extract_pdf_menu_links(raw_html: str, base_url: str, limit: int = 3) -> List[str]:
    """Find menu PDF links in HTML, prioritizing dinner/food/main menus over drinks/desserts."""
    if not raw_html or not base_url:
        return []
    scored: List[Tuple[int, str]] = []
    seen = set()
    for href in _PDF_URL_RE.findall(raw_html):
        href = html_lib.unescape(href).strip()
        if not href:
            continue
        abs_url = urljoin(base_url, href)
        if abs_url in seen:
            continue
        seen.add(abs_url)
        low = abs_url.lower()
        score = 2
        if any(k in low for k in ("dinner", "food", "main", "lunch", "brunch", "menu")):
            score += 4
        if any(k in low for k in ("drink", "cocktail", "wine", "beer", "spirit", "dessert", "cater", "kids", "gluten", "allergen", "plant")):
            score -= 3
        scored.append((score, abs_url))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [u for _, u in scored[:limit]]


def extract_ordering_menu_links(raw_html: str, base_url: str, limit: int = 3) -> List[str]:
    """Find first-party online ordering menu URLs (SpotHopper, Clover, ToastTab, Square, etc.)."""
    if not raw_html or not base_url:
        return []
    spot_match = _SPOT_ID_RE.search(raw_html)
    discovered_spot_id = spot_match.group(1) if spot_match else None

    found: List[str] = []
    seen = set()

    def _add(u: str) -> None:
        if u and u not in seen:
            seen.add(u)
            found.append(u)

    # Check raw hrefs (including external ordering portals)
    for href, _ in _HREF_TAG_RE.findall(raw_html):
        href = html_lib.unescape(href).strip()
        if not href or "giftcard" in href.lower() or "gift-card" in href.lower() or "catering" in href.lower():
            continue
        abs_url = urljoin(base_url, href)
        if "tmt.spotapps.co/ordering-menu" in abs_url.lower():
            if abs_url.endswith("spot_id=") and discovered_spot_id:
                abs_url = f"{abs_url}{discovered_spot_id}"
            if "spot_id=" in abs_url and not abs_url.endswith("spot_id="):
                _add(abs_url)
            continue
        if _ORDERING_HOST_RE.search(abs_url):
            _add(abs_url)

    # Fallback: if page mentions a SpotHopper spot_id anywhere, synthesize its live ordering menu URL
    if discovered_spot_id and not any("tmt.spotapps.co" in u for u in found):
        _add(f"https://tmt.spotapps.co/ordering-menu/?spot_id={discovered_spot_id}")

    return found[:limit]


def _decode_devalue_menu_items(script_text: str) -> List[str]:
    """Decode Nuxt/Pinia devalue indexed JSON arrays (used by SpotHopper ordering menus)."""
    s = script_text.strip()
    if not (s.startswith("[") and '"cents"' in s):
        return []
    try:
        arr = json.loads(s)
    except Exception:
        return []
    if not isinstance(arr, list):
        return []

    lines: List[str] = []
    seen = set()
    n = len(arr)
    for item in arr:
        if not isinstance(item, dict):
            continue
        name_idx = item.get("name")
        cents_idx = item.get("cents")
        if not (isinstance(name_idx, int) and isinstance(cents_idx, int)):
            continue
        if not (0 <= name_idx < n and 0 <= cents_idx < n):
            continue
        name = arr[name_idx]
        cents = arr[cents_idx]
        if not isinstance(name, str) or not isinstance(cents, (int, float)):
            continue
        if cents < 100 or cents > 15000:
            continue
        clean_name = re.sub(r"\s+", " ", name).strip()
        if not clean_name or clean_name.lower() in seen:
            continue
        seen.add(clean_name.lower())
        price_str = f"${cents / 100.0:.2f}"
        desc_str = ""
        desc_idx = item.get("description")
        if isinstance(desc_idx, int) and 0 <= desc_idx < n and isinstance(arr[desc_idx], str):
            desc_str = re.sub(r"\s+", " ", arr[desc_idx]).strip()[:120]
        lines.append(f"{clean_name} - {price_str}" + (f" ({desc_str})" if desc_str else ""))
    return lines


def extract_embedded_menu_text(raw_html: str) -> str:
    """Extract readable dish/price text from embedded SPA/Pinia JSON scripts (e.g. SpotHopper)."""
    if not raw_html:
        return ""
    chunks: List[str] = []
    for script in _SCRIPT_TAG_RE.findall(raw_html):
        # 1. Exact SpotHopper / Nuxt devalue structured menu items
        devalue_lines = _decode_devalue_menu_items(script)
        if devalue_lines:
            chunks.append("\n".join(devalue_lines))
            continue

        if len(script) < 2000 or not _FOOD_HINT_RE.search(script):
            continue
        # 2. Generic JSON string + price extraction fallback
        tokens = re.findall(r'"([^"\\]{2,120})"|\b(\d{1,2}\.\d{2})\b', script)
        parts: List[str] = []
        for s_val, n_val in tokens:
            if n_val:
                parts.append(f"${n_val}")
            elif s_val:
                if s_val.startswith(("http", "/", "data:", "$s", "__")) or len(s_val.split()) > 22:
                    continue
                if re.fullmatch(r'[a-f0-9-]{16,}|[A-Za-z0-9_]+_[A-Za-z0-9_]+', s_val):
                    continue
                parts.append(s_val)
        candidate = " ".join(parts)
        if count_price_mentions(candidate) >= 5:
            chunks.append(candidate[:6500])
    return "\n".join(chunks)[:6500]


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
    r'\b(tote bag|t-shirt|hoodie|merch|gift card|4-pack|6-pack|collab|ticket|wine club|'
    r'sauvignon|pinot noir|malbec|sangria|old fashioned|irish coffee|lemonade|margarita|'
    r'negroni|martini|mojito|spritz|paloma|manhattan|cocktail|vodka|bourbon|mezcal|tequila|'
    r'sake|soju|chokara|milk tea|boba|matcha latte|iced coffee|cold brew|thai tea|'
    r'manicure|pedicure|pedi|massage|facial|indica|sativa|cannabis|3\.5g|'
    r'pb\s*&\s*j|kids menu|segway|tour|half tray|baked alaska|lava cake|chocolate bomb)\b',
    re.IGNORECASE,
)
_SINGLE_UNIT_DISH_RE = re.compile(
    r'\b(taco|tacos|quesabirria|quesibirria|skewer|skewers|slider|sliders|oyster|slice|slices|'
    r'bao|nigiri|hand roll|musubi|empanada)\b',
    re.IGNORECASE,
)


def sanitize_value_record(record: dict) -> Optional[dict]:
    """Post-extraction hygiene: drop merch/alcohol items and scale single-taco/skewer meal prices."""
    dishes = []
    for d in record.get("key_dishes") or []:
        name = html_lib.unescape(str(d.get("name") or "")).strip()
        note = html_lib.unescape(str(d.get("note") or "")).strip()
        if not name or _NON_FOOD_DISH_RE.search(name) or _NON_FOOD_DISH_RE.search(note):
            continue
        if name.isupper() and len(name) > 4:
            name = name.title()
        dishes.append({
            **d,
            "name": name,
            "note": note,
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


def render_pdf_pages_to_data_uris(
    pdf_bytes: bytes,
    max_pages: int = 2,
    dpi: int = 130,
) -> List[str]:
    """Render scanned/vectorized menu PDF pages to base64 JPEG data URIs for vision AI."""
    if _pymupdf is None or not pdf_bytes:
        return []
    uris: List[str] = []
    doc = None
    try:
        doc = _pymupdf.open(stream=pdf_bytes, filetype="pdf")
        page_count = min(len(doc), max_pages)
        zoom = dpi / 72.0
        mat = _pymupdf.Matrix(zoom, zoom)
        for idx in range(page_count):
            pix = doc[idx].get_pixmap(matrix=mat, alpha=False)
            jpeg_bytes = pix.tobytes("jpeg", jpg_quality=82)
            b64 = base64.b64encode(jpeg_bytes).decode("ascii")
            uris.append(f"data:image/jpeg;base64,{b64}")
    except Exception:
        return []
    finally:
        if doc is not None:
            try:
                doc.close()
            except Exception:
                pass
    return uris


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

    async def _fetch_pdf_bytes(self, url: str) -> Optional[bytes]:
        """Download raw PDF bytes safely with size cap."""
        try:
            resp = await self.fetcher.client.get(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"},
                follow_redirects=True,
                timeout=15.0,
            )
            if resp.status_code != 200 or len(resp.content) < 500 or len(resp.content) > 12_000_000:
                return None
            return resp.content
        except Exception:
            return None

    async def _fetch_pdf_text(self, url: str) -> Tuple[Optional[str], Optional[bytes]]:
        """Download a PDF menu and extract readable text via pypdf, returning (text, raw_bytes)."""
        pdf_bytes = await self._fetch_pdf_bytes(url)
        if not pdf_bytes:
            return None, None
        if _PdfReader is None:
            return None, pdf_bytes
        try:
            reader = _PdfReader(io.BytesIO(pdf_bytes))
            pages_text = [p.extract_text() or "" for p in reader.pages[:4]]
            text = re.sub(r"\s+", " ", "\n".join(pages_text)).strip()
            return (text[:7000] if len(text) >= 120 else None), pdf_bytes
        except Exception:
            return None, pdf_bytes

    async def _discover_menu_text(
        self,
        restaurant: Restaurant,
    ) -> Tuple[Optional[str], Optional[str], List[Tuple[str, bytes]], List[str]]:
        """Find menu text plus scanned PDF bytes and menu page URLs for vision fallback."""
        base_url = (restaurant.website_url or "").strip()
        if not base_url:
            return None, None, [], []

        candidates: List[str] = []
        pdf_candidates: List[str] = []
        ordering_candidates: List[str] = []
        scanned_pdfs: List[Tuple[str, bytes]] = []

        # 1. Fetch homepage raw HTML to discover HTML menu links, PDFs, and ordering portals
        home_html = await self.fetcher.afetch(base_url, use_cache=True)
        if home_html:
            candidates.extend(extract_dining_menu_links(home_html, base_url, limit=3))
            pdf_candidates.extend(extract_pdf_menu_links(home_html, base_url, limit=2))
            ordering_candidates.extend(extract_ordering_menu_links(home_html, base_url, limit=2))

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

        if base_url not in candidates:
            candidates.append(base_url)

        best_url: Optional[str] = None
        best_text: str = ""
        best_prices: int = 0
        hh_text: str = ""
        image_probe_urls: List[str] = []

        # Check HTML menu candidates (and also collect any PDF/ordering links inside /menu pages)
        for url in candidates[:4]:
            raw_html = await self.fetcher.afetch(url, use_cache=True)
            if raw_html:
                image_probe_urls.append(url)
                for pu in extract_pdf_menu_links(raw_html, url, limit=2):
                    if pu not in pdf_candidates:
                        pdf_candidates.append(pu)
                for ou in extract_ordering_menu_links(raw_html, url, limit=2):
                    if ou not in ordering_candidates:
                        ordering_candidates.append(ou)

            text = await self.fetcher.afetch_clean(url)
            if (not text or count_price_mentions(text) < 4) and raw_html:
                embedded = extract_embedded_menu_text(raw_html)
                if count_price_mentions(embedded) > count_price_mentions(text or ""):
                    text = embedded
            if not text or len(text) < 120:
                continue
            prices = count_price_mentions(text)
            if prices > best_prices or (prices == best_prices and len(text) > len(best_text)):
                best_prices = prices
                best_text = text
                best_url = url
            if best_prices >= 12:
                break

        # 4. If HTML menu omitted prices (< 5 price mentions), follow discovered ordering portals & PDFs!
        if best_prices < 5:
            for ourl in ordering_candidates[:2]:
                raw_o = await self.fetcher.afetch(ourl, use_cache=True)
                if not raw_o:
                    continue
                otext = self.fetcher.clean_html(raw_o)
                embedded = extract_embedded_menu_text(raw_o)
                if count_price_mentions(embedded) > count_price_mentions(otext):
                    otext = embedded
                oprices = count_price_mentions(otext)
                if oprices > best_prices:
                    best_prices = oprices
                    best_text = otext
                    best_url = ourl
                if best_prices >= 10:
                    break

        if best_prices < 5:
            for purl in pdf_candidates[:2]:
                ptext, pbytes = await self._fetch_pdf_text(purl)
                pprices = count_price_mentions(ptext or "")
                if ptext and pprices > best_prices:
                    best_prices = pprices
                    best_text = ptext
                    best_url = purl
                elif pbytes and pprices < 3:
                    # Scanned or vectorized image PDF — keep bytes for vision OCR fallback
                    scanned_pdfs.append((purl, pbytes))
                if best_prices >= 10:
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
                return restaurant.menu_url or base_url, hh_text, scanned_pdfs, image_probe_urls
            return None, None, scanned_pdfs, image_probe_urls

        combined = best_text[:6500]
        if hh_text:
            combined = f"{combined}\n\n--- HAPPY HOUR MENU ---\n{hh_text}"
        return best_url, combined, scanned_pdfs, image_probe_urls

    async def _extract_via_vision(
        self,
        restaurant: Restaurant,
        image_uris: List[str],
        source_url: str,
    ) -> Optional[dict]:
        """Run vision AI extraction on menu images or rendered scanned PDF pages."""
        if not image_uris or not hasattr(self.ai, "acomplete_with_images"):
            return None
        try:
            vision_prompt = format_value_menu_image_prompt(
                restaurant_name=restaurant.restaurant_name,
                price_level=restaurant.price_level or None,
                happy_hour_times=restaurant.happy_hour_times or None,
                generative_summary=restaurant.generative_summary or None,
            )
            raw = await self.ai.acomplete_with_images(
                prompt=vision_prompt,
                image_urls=image_uris[:3],
                system=(
                    "You are a strict restaurant menu vision analyst. Extract ONLY dishes "
                    "and exact dollar prices clearly readable in the image(s). Return JSON only."
                ),
                temperature=0.05,
            )
            parsed = parse_value_menu_response(raw)
        except Exception:
            return None

        dishes = parsed["key_dishes"]
        meal_price = parsed["meal_price_usd"]
        hh_meal_price = parsed["hh_meal_price_usd"]
        if meal_price is None:
            reg_prices = [d["price"] for d in dishes if d["window"] != "happy_hour" and d["price"] >= 8.0]
            if reg_prices:
                meal_price = round(statistics.median(reg_prices), 2)
        if (meal_price is None and hh_meal_price is None) or not dishes:
            return None

        tier = parsed["dining_tier"] or infer_fallback_tier(restaurant.price_level, meal_price)
        return sanitize_value_record({
            "place_id": (restaurant.place_id or "").strip(),
            "restaurant_name": restaurant.restaurant_name,
            "dining_tier": tier,
            "meal_price_usd": meal_price,
            "hh_meal_price_usd": hh_meal_price,
            "menu_source_url": source_url or restaurant.website_url,
            "freshness_date": date.today().isoformat(),
            "key_dishes": dishes,
        })

    async def process(self, restaurant: Restaurant) -> Optional[dict]:
        """Parse and verify meal pricing + key dishes (text first, then PDF/image vision fallback)."""
        if not restaurant.website_url:
            return None

        menu_url, text, scanned_pdfs, image_probe_urls = await self._discover_menu_text(restaurant)

        if text:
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
                parsed = None

            if parsed:
                verified_dishes = [
                    d for d in parsed["key_dishes"]
                    if dish_grounded_in_text(d["name"], d["price"], text)
                ]
                meal_price = parsed["meal_price_usd"]
                hh_meal_price = parsed["hh_meal_price_usd"]
                if meal_price is None:
                    reg_prices = [
                        d["price"] for d in verified_dishes
                        if d["window"] != "happy_hour" and d["price"] >= 8.0
                    ]
                    if reg_prices:
                        meal_price = round(statistics.median(reg_prices), 2)
                if (meal_price is not None or hh_meal_price is not None) and verified_dishes:
                    tier = parsed["dining_tier"] or infer_fallback_tier(restaurant.price_level, meal_price)
                    record = sanitize_value_record({
                        "place_id": (restaurant.place_id or "").strip(),
                        "restaurant_name": restaurant.restaurant_name,
                        "dining_tier": tier,
                        "meal_price_usd": meal_price,
                        "hh_meal_price_usd": hh_meal_price,
                        "menu_source_url": menu_url or restaurant.website_url,
                        "freshness_date": date.today().isoformat(),
                        "key_dishes": verified_dishes,
                    })
                    if record:
                        return record

        # Vision fallback 1: scanned/vectorized menu PDFs (rendered via pymupdf)
        for purl, pbytes in scanned_pdfs[:1]:
            pdf_uris = render_pdf_pages_to_data_uris(pbytes, max_pages=2)
            if pdf_uris:
                record = await self._extract_via_vision(restaurant, pdf_uris, purl)
                if record:
                    return record

        # Vision fallback 2: image-only menu pages (consistent with AsyncMenuProcessor)
        if hasattr(self.fetcher, "afetch_menu_images"):
            for iurl in image_probe_urls[:2]:
                img_urls = await self.fetcher.afetch_menu_images(iurl)
                if img_urls:
                    record = await self._extract_via_vision(restaurant, img_urls, iurl)
                    if record:
                        return record

        return None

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
