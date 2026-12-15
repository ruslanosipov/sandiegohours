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
    assert is_prompt_echo_summary("$6 beers, $6 fries, $8 cocktails, and $8 burgers") is True
    assert is_prompt_echo_summary("$6 drafts, $8 cocktails, burgers, and sliders") is True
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

    cocktails = {
        "restaurant_name": "Bar",
        "meal_price_usd": 16.0,
        "key_dishes": [
            {"name": "Dublin Old Fashioned", "price": 10.0, "window": "all_day", "note": "Whiskey cocktail"},
            {"name": "Aurora Boreale", "price": 16.0, "window": "all_day", "note": "Craft cocktail"},
        ],
    }
    assert sanitize_value_record(cocktails) is None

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


def test_render_pdf_pages_to_data_uris_and_vision_fallback():
    import asyncio
    import pymupdf
    from ai.prompts import format_value_menu_image_prompt
    from processors.value_menus_async import (
        AsyncValueMenuProcessor,
        render_pdf_pages_to_data_uris,
    )
    from storage import Restaurant

    # 1. Prompt helper exists and enforces anti-hallucination
    vp = format_value_menu_image_prompt("Ranchos Cocina", price_level="PRICE_LEVEL_INEXPENSIVE")
    assert "Ranchos Cocina" in vp
    assert "NEVER invent" in vp

    # 2. Render a 2-page in-memory PDF into base64 JPEG data URIs
    doc = pymupdf.open()
    for i in range(2):
        page = doc.new_page(width=400, height=600)
        page.insert_text((40, 80), f"Menu Page {i + 1}: Burrito $12.50")
    pdf_bytes = doc.tobytes()
    doc.close()

    uris = render_pdf_pages_to_data_uris(pdf_bytes, max_pages=2)
    assert len(uris) == 2
    assert all(u.startswith("data:image/jpeg;base64,") for u in uris)

    # 3. Vision fallback runs on image-only menu pages when text has no prices
    class FakeAI:
        def __init__(self):
            self.vision_calls = 0

        async def acomplete(self, *args, **kwargs):
            return '{"dining_tier": null, "meal_price_usd": null, "key_dishes": []}'

        async def acomplete_with_images(self, prompt, image_urls, **kwargs):
            self.vision_calls += 1
            return (
                '{"dining_tier": "casual", "meal_price_usd": 15.0, "hh_meal_price_usd": null,'
                '"key_dishes": [{"name": "Carne Asada Burrito", "price": 13.5, "window": "all_day", "note": "Full burrito"}]}'
            )

    class FakeFetcher:
        async def afetch(self, url, use_cache=True):
            return "<html><body><img src='https://example.com/menu.jpg' alt='food menu'></body></html>"

        async def afetch_clean(self, url):
            return "Welcome to our restaurant"

        async def afetch_menu_images(self, url):
            return ["https://example.com/menu.jpg"]

    fake_ai = FakeAI()
    proc = AsyncValueMenuProcessor(ai_client=fake_ai, fetcher=FakeFetcher())
    r = Restaurant(
        restaurant_name="Image Menu Spot",
        address="3000 University Ave, San Diego, CA 92104",
        website_url="https://example.com",
        place_id="test_img_1",
    )
    res = asyncio.run(proc.process(r))
    assert fake_ai.vision_calls == 1
    assert res is not None
    assert res["meal_price_usd"] == 15.0
    assert res["key_dishes"][0]["name"] == "Carne Asada Burrito"


def test_prompt_echo_catches_cuisine_swapped_variants_and_scrubs_happy_hours_csv(tmp_path):
    import csv
    from processors.value_menus_async import is_prompt_echo_summary
    from parse_value_menus import scrub_happy_hours_csv

    assert is_prompt_echo_summary("$6 beers, $7 samosas, $8 cocktails, and $9 appetizers")
    assert is_prompt_echo_summary("$6 beers, $8 cocktails, $8 sushi rolls, and $8 appetizers")
    assert not is_prompt_echo_summary("$5 draft beers and $11 carne asada nachos")

    csv_file = tmp_path / "happy_hours.csv"
    with csv_file.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(
            f,
            fieldnames=[
                "restaurant_name", "cheapest_drink", "cheapest_drink_price",
                "cheapest_food", "cheapest_food_price", "menu_summary",
            ],
        )
        w.writeheader()
        w.writerow({
            "restaurant_name": "Lazy eye coffee",
            "cheapest_drink": "Beer",
            "cheapest_drink_price": "6.0",
            "cheapest_food": "Burger",
            "cheapest_food_price": "8.0",
            "menu_summary": "$6 beers, $6 fries, $8 cocktails, and $8 burgers",
        })
        w.writerow({
            "restaurant_name": "Real Pub",
            "cheapest_drink": "IPA",
            "cheapest_drink_price": "5.0",
            "cheapest_food": "Wings",
            "cheapest_food_price": "10.0",
            "menu_summary": "$5 IPAs and $10 wings",
        })

    cleared = scrub_happy_hours_csv(csv_file)
    assert cleared == 1
    with csv_file.open("r", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 2
    assert rows[0]["restaurant_name"] == "Lazy eye coffee"
    assert rows[0]["menu_summary"] == ""
    assert rows[0]["cheapest_drink"] == ""
    assert rows[1]["menu_summary"] == "$5 IPAs and $10 wings"


def test_sanitize_drops_boba_drinks_and_scales_single_unit_bao_nigiri():
    from processors.value_menus_async import sanitize_value_record

    rec = {
        "restaurant_name": "Convoy Noodle & Tea",
        "meal_price_usd": 4.5,
        "hh_meal_price_usd": None,
        "key_dishes": [
            {"name": "Brown Sugar Milk Tea Boba", "price": 6.5, "window": "all_day", "note": "Drink"},
            {"name": "Pork Belly Bao", "price": 4.5, "window": "all_day", "note": "Single steamed bun"},
        ],
    }
    cleaned = sanitize_value_record(rec)
    assert cleaned is not None
    assert [d["name"] for d in cleaned["key_dishes"]] == ["Pork Belly Bao"]
    assert cleaned["meal_price_usd"] == 13.5  # 3x single bao for a full meal


def test_orchestrator_forwards_max_new_places_budget_cap(monkeypatch, tmp_path):
    import asyncio
    import orchestrator
    from storage import CSVManager

    captured = {}

    class FakeFetcher:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def fetch_restaurants(self, grid_cells=None, max_results=200, skip_place_ids=None):
            captured["max_results"] = max_results
            return []

    monkeypatch.setattr(orchestrator, "AsyncGooglePlacesFetcher", FakeFetcher)
    monkeypatch.setattr(orchestrator, "DATA_DIR", tmp_path)
    monkeypatch.setattr(orchestrator, "CACHE_DIR", tmp_path / "cache")

    storage = CSVManager(tmp_path)
    asyncio.run(
        orchestrator.async_step_fetch_restaurants(
            storage,
            grid_cells=["cell1"],
            stale_days=120,
            max_new_places=150,
        )
    )
    assert captured["max_results"] == 150
