"""Unit tests for the full-menu value parser and anti-hallucination verification."""
from parsers.content_parsers import parse_value_menu_response
from processors.value_menus_async import (
    compute_benchmarks,
    count_price_mentions,
    dish_grounded_in_text,
    extract_dining_menu_links,
    is_prompt_echo_summary,
    price_appears_in_text,
)


def test_parse_value_menu_response_sanitizes_and_limits():
    raw = """```json
    {
      "dining_tier": "CASUAL",
      "meal_price_usd": 15.5,
      "hh_meal_price_usd": 13,
      "key_dishes": [
        {"name": "Single Bacon Cheeseburger", "price": 13.5, "window": "all_day", "note": "Hearty burger"},
        {"name": "Single Bacon Cheeseburger", "price": 13.5, "window": "all_day", "note": "Duplicate"},
        {"name": "Mini Burger + Frings", "price": "$15.25", "window": "all_day", "note": "Combo"},
        {"name": "Street Tacos", "price": 3.0, "window": "happy_hour", "note": "HH 3-5 PM"},
        {"name": "Fourth Dish Ignored", "price": 18.0, "window": "all_day", "note": "Overflow"}
      ]
    }
    ```"""
    parsed = parse_value_menu_response(raw)
    assert parsed["dining_tier"] == "casual"
    assert parsed["meal_price_usd"] == 15.5
    assert parsed["hh_meal_price_usd"] == 13.0
    assert len(parsed["key_dishes"]) == 3
    assert parsed["key_dishes"][0]["name"] == "Single Bacon Cheeseburger"
    assert parsed["key_dishes"][1]["price"] == 15.25
    assert parsed["key_dishes"][2]["window"] == "happy_hour"


def test_dish_grounding_rejects_hallucinated_prices_and_names():
    menu_text = "BURGERS: Single Bacon Cheeseburger $13.50, Mini Burger Basket $15.25. DRINKS: Draft Beer $6."
    assert price_appears_in_text(13.5, menu_text) is True
    assert price_appears_in_text(6.0, menu_text) is True
    assert price_appears_in_text(14.0, menu_text) is False

    assert dish_grounded_in_text("Single Bacon Cheeseburger", 13.5, menu_text) is True
    assert dish_grounded_in_text("Single Bacon Cheeseburger", 9.5, menu_text) is False
    assert dish_grounded_in_text("Lobster Roll", 13.5, menu_text) is False


def test_prompt_echo_detection():
    assert is_prompt_echo_summary("$6 beers, $8 cocktails, $8 burgers and sliders") is True
    assert is_prompt_echo_summary("$6 beers, $8 cocktails, and $8 burgers") is True
    assert is_prompt_echo_summary("$3 street tacos, $5 sangria, $7 margaritas") is False


def test_extract_dining_menu_links_prioritizes_food_menus():
    html = """
    <nav>
      <a href="/about">About</a>
      <a href="/catering">Catering</a>
      <a href="/dinner-menu">Dinner Menu</a>
      <a href="/happy-hour">Happy Hour</a>
      <a href="/menu">Food Menu</a>
    </nav>
    """
    links = extract_dining_menu_links(html, "https://example.com")
    assert "https://example.com/menu" in links
    assert "https://example.com/dinner-menu" in links
    assert all("catering" not in u and "about" not in u for u in links)


def test_count_price_mentions_and_benchmarks():
    assert count_price_mentions("Tacos $3.50, Burrito $14, Enchiladas $16.95") == 3
    venues = {
        f"p{i}": {"dining_tier": "casual", "meal_price_usd": 20.0 + i}
        for i in range(9)
    }
    bm = compute_benchmarks(venues)
    assert bm["downtown"]["casual"] == 24.0
    assert bm["downtown"]["upscale"] == 40.0  # falls back when < 8 samples
