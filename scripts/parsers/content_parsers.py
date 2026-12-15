"""
Content parsing utilities for AI responses.
"""
import json
import re
from typing import Optional, Dict, Any


def extract_json(text: str) -> Optional[Dict[str, Any]]:
    """Extract JSON from markdown or raw text."""
    # Try markdown code blocks first
    patterns = [
        r'```json\n?(.*?)\n?```',
        r'```\n?(.*?)\n?```',
        r'\{[\s\S]*\}'  # Raw JSON object
    ]
    
    for pattern in patterns:
        match = re.search(pattern, text, re.DOTALL)
        if match:
            try:
                json_str = match.group(1) if match.groups() else match.group(0)
                return json.loads(json_str.strip())
            except json.JSONDecodeError:
                continue
    
    # Try parsing entire text as JSON
    try:
        return json.loads(text.strip())
    except json.JSONDecodeError:
        return None


def parse_happy_hour_response(content: str) -> Dict[str, Any]:
    """Parse AI response for happy hour data."""
    data = extract_json(content)
    if not data:
        return {'happy_hours': [], 'confidence': 'low'}
    
    return {
        'happy_hours': data.get('happy_hours', []),
        'confidence': data.get('confidence', 'low')
    }


def parse_menu_response(content: str) -> Dict[str, Any]:
    """Parse AI response for menu data."""
    data = extract_json(content)
    if not data:
        return {
            'drink': None,
            'food': None,
            'short_summary': ''
        }
    
    return {
        'drink': data.get('drink'),
        'food': data.get('food'),
        'short_summary': data.get('short_summary', '')
    }


def format_happy_hour_times(schedule: list) -> str:
    """Convert schedule list to pipe-separated string."""
    parts = []
    for item in schedule:
        day = item.get('day', '')
        times = item.get('times', '')
        if day and times:
            parts.append(f"{day}: {times}")
    return ' | '.join(parts)


_VALID_TIERS = {'quick', 'casual', 'upscale'}
_VALID_WINDOWS = {'all_day', 'lunch', 'happy_hour'}


def _parse_positive_price(val: Any, min_val: float = 1.0, max_val: float = 150.0) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, str):
        cleaned = re.sub(r'[^0-9.]', '', val)
        if not cleaned:
            return None
        try:
            num = float(cleaned)
        except ValueError:
            return None
    elif isinstance(val, (int, float)):
        num = float(val)
    else:
        return None
    if num < min_val or num > max_val:
        return None
    return round(num, 2)


def parse_value_menu_response(content: str) -> Dict[str, Any]:
    """Parse and sanitize AI response for full-menu value dining data."""
    empty = {
        'dining_tier': None,
        'meal_price_usd': None,
        'hh_meal_price_usd': None,
        'key_dishes': [],
    }
    data = extract_json(content or '')
    if not isinstance(data, dict):
        return empty

    tier = str(data.get('dining_tier') or '').strip().lower()
    dining_tier = tier if tier in _VALID_TIERS else None

    meal_price = _parse_positive_price(data.get('meal_price_usd'), min_val=4.0, max_val=140.0)
    hh_meal_price = _parse_positive_price(data.get('hh_meal_price_usd'), min_val=3.0, max_val=90.0)

    raw_dishes = data.get('key_dishes') or []
    dishes = []
    seen_names = set()
    if isinstance(raw_dishes, list):
        for item in raw_dishes:
            if not isinstance(item, dict):
                continue
            name = str(item.get('name') or '').strip()
            price = _parse_positive_price(item.get('price'), min_val=1.0, max_val=120.0)
            if not name or price is None:
                continue
            key = name.lower()
            if key in seen_names:
                continue
            seen_names.add(key)
            window = str(item.get('window') or 'all_day').strip().lower()
            if window not in _VALID_WINDOWS:
                window = 'all_day'
            note = str(item.get('note') or '').strip()[:80]
            dishes.append({
                'name': name[:60],
                'price': price,
                'window': window,
                'note': note,
            })
            if len(dishes) >= 3:
                break

    return {
        'dining_tier': dining_tier,
        'meal_price_usd': meal_price,
        'hh_meal_price_usd': hh_meal_price,
        'key_dishes': dishes,
    }
