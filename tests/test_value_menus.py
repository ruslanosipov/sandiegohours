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


def test_neighborhood_matching_for_north_park():
    from parse_value_menus import row_matches_neighborhood

    np_row = {"latitude": "32.7485", "longitude": "-117.1295", "address": "3000 University Ave, San Diego, CA 92104"}
    dt_row = {"latitude": "32.7120", "longitude": "-117.1600", "address": "560 Fourth Ave, San Diego, CA 92101"}

    assert row_matches_neighborhood(np_row, "north_park") is True
    assert row_matches_neighborhood(dt_row, "north_park") is False
    assert row_matches_neighborhood(dt_row, "downtown") is True
    assert row_matches_neighborhood(np_row, "all") is True


def test_sanitize_value_record_drops_merch_and_scales_single_tacos():
    from processors.value_menus_async import sanitize_value_record

    merch = {
        "restaurant_name": "Brewery",
        "meal_price_usd": 17.0,
        "key_dishes": [{"name": "Flagship Tote Bag", "price": 15.0, "window": "all_day"}],
    }
    assert sanitize_value_record(merch) is None

    taco_spot = {
        "restaurant_name": "City Tacos",
        "meal_price_usd": 4.95,
        "hh_meal_price_usd": 3.0,
        "key_dishes": [{"name": "Quesibirria", "price": 4.95, "window": "all_day"}],
    }
    cleaned = sanitize_value_record(taco_spot)
    assert cleaned is not None
    assert cleaned["meal_price_usd"] == 14.85
    assert cleaned["hh_meal_price_usd"] == 9.0


def test_extract_pdf_and_ordering_links_and_bare_prices():
    from processors.value_menus_async import (
        extract_ordering_menu_links,
        extract_pdf_menu_links,
    )

    tribute_html = """
    <a href="/s/Drinks-Menu.pdf">Drinks</a>
    <a href="/s/Tribute-Pizza-Dinner-Menu-Dec-2026.pdf">Dinner Menu</a>
    <a href="/s/Dessert.pdf">Dessert</a>
    """
    pdfs = extract_pdf_menu_links(tribute_html, "https://www.tributepizza.com/menu-content")
    assert pdfs[0].endswith("Tribute-Pizza-Dinner-Menu-Dec-2026.pdf")

    encontro_html = """
    <a href="https://takein.com/producer/encontronorthpark?spot_id=31202">Order</a>
    <a href="https://tmt.spotapps.co/ordering-menu/?spot_id=">Order Now</a>
    <a href="https://www.clover.com/online-ordering/ranchos-cocina">Clover</a>
    """
    ordering = extract_ordering_menu_links(encontro_html, "https://www.encontronorthpark.com/")
    assert "https://takein.com/producer/encontronorthpark?spot_id=31202" in ordering
    assert "https://tmt.spotapps.co/ordering-menu/?spot_id=31202" in ordering
    assert "https://www.clover.com/online-ordering/ranchos-cocina" in ordering

    # Bare menu prices without $ sign (e.g. Tribute PDF), ignoring years/zips
    bare_menu = "Meatballs 3 for 21 | 4 for 25. Margherita 22. Updated Dec 2026 San Diego 92104."
    assert count_price_mentions(bare_menu) >= 3


def test_extract_embedded_spothopper_devalue_menu():
    from processors.value_menus_async import extract_embedded_menu_text

    # Minimal Nuxt devalue indexed array matching SpotHopper ordering pages
    devalue_payload = (
        '[{"name":1,"description":2,"cents":3},'
        '"Lamb Burger","House ground lamb, tzatziki, brioche bun",1950,'
        '{"name":5,"description":6,"cents":7},'
        '"Crispy Brussels Sprouts","Bacon, maple balsamic",1400]'
    )
    html = f"<html><body>Order</body><script>{devalue_payload}</script></html>"
    extracted = extract_embedded_menu_text(html)
    assert "Lamb Burger" in extracted
    assert "$19.50" in extracted
    assert "Crispy Brussels Sprouts" in extracted
    assert "$14.00" in extracted
