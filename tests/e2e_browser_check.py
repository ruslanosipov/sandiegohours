"""
Real-browser Playwright E2E verification against a live preview URL.
Checks mobile layout (zero horizontal overflow & zero tab clipping/overlap),
real React hydration, interactive filters, dish search, Compare drawer,
and Leaflet map pin -> popup -> View details round-trip.

Usage:
    python tests/e2e_browser_check.py http://192.168.0.207:3000
"""
import json
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://192.168.0.207:3000"
ROOT = Path(__file__).resolve().parent.parent
OUT = Path(r"C:\Users\ruslan\.gemini\antigravity\scratch\sandiegohours_mocks")
OUT.mkdir(parents=True, exist_ok=True)


def main() -> int:
    failures: list[str] = []
    console_errs: list[str] = []
    bad_reqs: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 375, "height": 812}, device_scale_factor=2)
        page.on("pageerror", lambda e: console_errs.append(f"pageerror: {e}"))
        page.on(
            "console",
            lambda m: console_errs.append(f"console.{m.type}: {m.text}")
            if m.type == "error"
            and "Failed to load resource: the server responded with a status of 404" not in m.text
            and "ERR_NAME_NOT_RESOLVED" not in m.text
            else None,
        )
        page.on(
            "requestfailed",
            lambda req: bad_reqs.append(f"FAILED {req.url} ({req.failure})")
            if req.failure != "net::ERR_ABORTED"
            and "tile.openstreetmap" not in req.url
            and "basemaps.cartocdn" not in req.url
            and "googletagmanager" not in req.url
            and "google-analytics" not in req.url
            and "fonts.googleapis" not in req.url
            and "fonts.gstatic" not in req.url
            else None,
        )
        page.on(
            "response",
            lambda r: bad_reqs.append(f"{r.status} {r.url}")
            if r.status >= 400 and "tile.openstreetmap" not in r.url and "_rsc=" not in r.url
            else None,
        )

        np_first_card_y = None
        for route in [
            "/",
            "/happy-hours/downtown",
            "/happy-hours/north-park",
            "/happy-hours/hillcrest",
            "/happy-hours/kensington-talmadge",
            "/happy-hours/little-saigon",
            "/happy-hours/convoy",
        ]:
            page.goto(f"{BASE}{route}", wait_until="networkidle")
            page.wait_for_timeout(600)

            overflow = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            if overflow > 1:
                failures.append(f"{route}: horizontal overflow {overflow}px at 375px")

            tab_boxes = page.evaluate(
                """() => Array.from(document.querySelectorAll("[role=tab]")).map(el => {
                    const r = el.getBoundingClientRect();
                    return {
                        text: el.textContent.trim(),
                        left: r.left,
                        right: r.right,
                        scrollW: el.scrollWidth,
                        clientW: el.clientWidth
                    };
                })"""
            )
            for tb in tab_boxes:
                if tb["scrollW"] > tb["clientW"] + 2:
                    failures.append(f"{route}: tab text clipped: {tb}")
            for i in range(len(tab_boxes) - 1):
                if tab_boxes[i]["right"] > tab_boxes[i + 1]["left"] + 1:
                    failures.append(f"{route}: tabs overlap: {tab_boxes[i]} vs {tab_boxes[i + 1]}")

            tval = page.locator("#time-select").input_value()
            if tval == "12:00":
                failures.append(f"{route}: time-select stuck at SSR 12:00 (hydration failed)")

            if route == "/":
                page.screenshot(
                    path=str(OUT / "e2e_mobile_home_375.png"),
                    full_page=True,
                    clip={"x": 0, "y": 0, "width": 375, "height": 950},
                )
            elif route == "/happy-hours/north-park":
                np_cards = page.locator("[id^='restaurant-card-']").count()
                if np_cards == 0:
                    failures.append("/happy-hours/north-park: 0 cards rendered in Best Value mode")
                else:
                    np_first_card_y = page.evaluate(
                        """() => {
                            const el = document.querySelector("[id^='restaurant-card-']");
                            return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
                        }"""
                    )
                    if np_first_card_y is None or np_first_card_y > 320:
                        failures.append(f"/happy-hours/north-park: first card too low on mobile (y={np_first_card_y}px > 320px)")

                    # Verify All-In $ is active by default and Menu $ toggle updates badges
                    all_in_btn = page.locator("button:has-text('All-In $')")
                    menu_btn = page.locator("button:has-text('Menu $')")
                    if all_in_btn.get_attribute("aria-pressed") != "true":
                        failures.append("/happy-hours/north-park: All-In $ not active by default")
                    first_all_in = page.locator("[data-testid=meal-price-badge]").first.text_content() or ""
                    if "all-in" not in first_all_in.lower():
                        failures.append(f"/happy-hours/north-park: first badge missing all-in label: {first_all_in}")

                    menu_btn.click()
                    page.wait_for_timeout(200)
                    first_menu = page.locator("[data-testid=meal-price-badge]").first.text_content() or ""
                    if "all-in" in first_menu.lower() or "$" not in first_menu:
                        failures.append(f"/happy-hours/north-park: Menu $ toggle did not switch off all-in: {first_menu}")
                    m_all = re.search(r"\$(\d+)", first_all_in)
                    m_menu = re.search(r"\$(\d+)", first_menu)
                    if m_all and m_menu and int(m_menu.group(1)) > int(m_all.group(1)):
                        failures.append(f"/happy-hours/north-park: Menu $ ({first_menu}) > All-In $ ({first_all_in})")
                    all_in_btn.click()
                    page.wait_for_timeout(200)

                    # Open Compare drawer on card 1 to verify tax+tip receipt line and capture mobile screenshot
                    page.locator("button:has-text('Compare')").first.click()
                    page.wait_for_timeout(200)
                    drawer_txt = page.locator("[data-testid=price-compare-drawer]").first.text_content() or ""
                    if "7.75% tax" not in drawer_txt:
                        failures.append(f"/happy-hours/north-park: Compare drawer missing 7.75% tax math: {drawer_txt}")

                    page.screenshot(
                        path=str(OUT / "e2e_north_park_top_375.png"),
                        full_page=True,
                        clip={"x": 0, "y": 0, "width": 375, "height": 1450},
                    )
            elif route in (
                "/happy-hours/hillcrest",
                "/happy-hours/kensington-talmadge",
                "/happy-hours/little-saigon",
                "/happy-hours/convoy",
            ):
                cards = page.locator("[id^='restaurant-card-']").count()
                if cards == 0:
                    failures.append(f"{route}: 0 cards rendered in Best Value mode")
                if route == "/happy-hours/convoy":
                    page.screenshot(
                        path=str(OUT / "e2e_convoy_top_375.png"),
                        full_page=True,
                        clip={"x": 0, "y": 0, "width": 375, "height": 1350},
                    )

        # Re-open /happy-hours/downtown for full filter + map E2E checks
        page.goto(f"{BASE}/happy-hours/downtown", wait_until="networkidle")
        page.wait_for_timeout(500)
        page.screenshot(
            path=str(OUT / "e2e_downtown_top_375.png"),
            full_page=True,
            clip={"x": 0, "y": 0, "width": 375, "height": 1150},
        )

        # Mode switch: Happy Hours hides Meal Cap chips
        page.locator("[role=tab]:has-text('Happy Hours')").click()
        page.wait_for_timeout(200)
        if page.locator("button:has-text('Under $20')").count() > 0:
            failures.append("Happy Hours mode still renders Meal Cap chips")

        # Best Value (All-In $) -> Under $20 enforces <= $20 on every visible meal badge
        page.locator("[role=tab]:has-text('Best Value')").click()
        page.wait_for_timeout(200)
        page.locator("button:has-text('Under $20')").click()
        page.wait_for_timeout(250)
        badges = page.locator("[data-testid=meal-price-badge]").all_text_contents()
        if not badges:
            failures.append("All-In Under $20 returned 0 cards")
        for b in badges:
            m = re.search(r"\$(\d+)", b)
            if m and int(m.group(1)) > 20:
                failures.append(f"All-In Under $20 leaked badge > $20: {b}")

        # Menu $ -> Under $15 enforces <= $15 on every visible menu badge
        page.locator("button:has-text('Menu $')").click()
        page.wait_for_timeout(200)
        page.locator("button:has-text('Under $15')").click()
        page.wait_for_timeout(250)
        menu_badges = page.locator("[data-testid=meal-price-badge]").all_text_contents()
        if not menu_badges:
            failures.append("Menu $ Under $15 returned 0 cards")
        for b in menu_badges:
            m = re.search(r"\$(\d+)", b)
            if m and int(m.group(1)) > 15:
                failures.append(f"Menu $ Under $15 leaked badge > $15: {b}")
        page.locator("button:has-text('All-In $')").click()
        page.wait_for_timeout(200)

        # Clear cap & verify Compare drawer
        page.locator("button:has-text('Any $')").click()
        page.wait_for_timeout(200)
        page.locator("button:has-text('Compare')").first.click()
        page.wait_for_timeout(200)
        if page.locator("[data-testid=price-compare-drawer]").count() != 1:
            failures.append("Compare drawer failed to open")

        # Dish search
        page.fill("#search-input", "Burger")
        page.wait_for_timeout(250)
        burger_cards = page.locator("[id^='restaurant-card-']").count()
        if burger_cards == 0:
            failures.append("Dish search for Burger returned 0 cards")
        page.fill("#search-input", "")
        page.wait_for_timeout(200)

        # Map view -> markers -> click price pin -> popup -> View details -> List
        page.get_by_role("button", name="Map", exact=True).click()
        page.wait_for_timeout(1200)
        price_pins = page.locator(".leaflet-marker-icon.price-marker").count()
        all_markers = page.locator(".leaflet-marker-icon").count()
        if all_markers == 0:
            failures.append("Map rendered 0 markers")
        if price_pins > 0:
            page.locator(".leaflet-marker-icon.price-marker").first.click(force=True)
            page.wait_for_timeout(300)
            if page.locator(".marker-popup").count() == 0:
                failures.append("Clicking price pin did not open popup")
            else:
                page.locator(".marker-popup .popup-link").first.click()
                page.wait_for_timeout(300)
                if page.locator("[data-testid=list-view]").is_hidden():
                    failures.append("Clicking View details in popup did not switch to list view")

        # Desktop 1440x900 split workspace verification (List + sticky Map both visible)
        dpage = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        dpage.on("pageerror", lambda e: console_errs.append(f"desktop pageerror: {e}"))
        dpage.goto(f"{BASE}/", wait_until="networkidle")
        dpage.wait_for_timeout(1200)
        if dpage.locator("[data-testid=list-view]").is_hidden():
            failures.append("Desktop 1440px: list-view hidden in split workspace")
        if dpage.locator("[data-testid=map-view]").is_hidden():
            failures.append("Desktop 1440px: map-view hidden in split workspace")
        desktop_first_y = dpage.evaluate(
            """() => {
                const el = document.querySelector("[id^='restaurant-card-']");
                return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
            }"""
        )
        if desktop_first_y is None or desktop_first_y > 260:
            failures.append(f"Desktop 1440px: first card too low (y={desktop_first_y}px > 260px)")
        dpage.screenshot(path=str(OUT / "e2e_desktop_split_1440.png"))
        dpage.close()

        browser.close()

    # Data sanity audit on public/value_menus.json & public/menu_data.csv
    vm = json.loads((ROOT / "public" / "value_menus.json").read_text(encoding="utf-8"))["venues"]
    weird = []
    for v in vm.values():
        rname = v["restaurant_name"]
        for d in v.get("key_dishes", []):
            dname = d["name"]
            dprice = d["price"]
            dwin = d["window"]
            if dprice < 5 and dwin != "happy_hour" and not any(
                w in f"{rname} {dname}".lower() for w in ["taco", "slice", "slider", "wing", "oyster"]
            ):
                weird.append(f"{rname}: {dname} (${dprice}, {dwin})")

    for csv_name in ("menu_data.csv", "happy_hours.csv"):
        csv_text = (ROOT / "public" / csv_name).read_text(encoding="utf-8")
        echo_hits = re.findall(r"\$6 (?:beers?|drafts?).*\$8 cocktails?", csv_text, flags=re.IGNORECASE)
        if echo_hits:
            failures.append(f"{csv_name} still contains {len(echo_hits)} prompt-echo rows")

    print("E2E FAILURES:", failures)
    print("CONSOLE ERRORS:", console_errs)
    print("BAD REQUESTS:", bad_reqs)
    print(
        f"STATS: np_first_card_y={np_first_card_y}px, burger_cards={burger_cards}, "
        f"all_in_under_20={len(badges)}, menu_under_15={len(menu_badges)}, "
        f"map_markers={all_markers}, price_pins={price_pins}"
    )
    print("DATA AUDIT SUSPICIOUS DISHES (<$5 non-HH):", weird)
    return 1 if (failures or console_errs or bad_reqs) else 0


if __name__ == "__main__":
    raise SystemExit(main())
