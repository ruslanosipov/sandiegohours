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
            lambda m: console_errs.append(f"console.{m.type}: {m.text}") if m.type == "error" else None,
        )
        page.on(
            "response",
            lambda r: bad_reqs.append(f"{r.status} {r.url}")
            if r.status >= 400 and "tile.openstreetmap" not in r.url
            else None,
        )

        for route in ["/", "/happy-hours/downtown", "/happy-hours/north-park"]:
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

            if route == "/happy-hours/north-park":
                np_cards = page.locator("[id^='restaurant-card-']").count()
                if np_cards == 0:
                    failures.append("/happy-hours/north-park: 0 cards rendered in Best Value mode")
                page.screenshot(
                    path=str(OUT / "e2e_north_park_top_375.png"),
                    clip={"x": 0, "y": 0, "width": 375, "height": 1400},
                )

        # Re-open /happy-hours/downtown for full filter + map E2E checks
        page.goto(f"{BASE}/happy-hours/downtown", wait_until="networkidle")
        page.wait_for_timeout(500)
        page.screenshot(
            path=str(OUT / "e2e_downtown_top_375.png"),
            clip={"x": 0, "y": 0, "width": 375, "height": 1150},
        )

        # Mode switch: Happy Hours hides Meal Cap chips
        page.locator("[role=tab]:has-text('Happy Hours')").click()
        page.wait_for_timeout(200)
        if page.locator("button:has-text('Under $15')").count() > 0:
            failures.append("Happy Hours mode still renders Meal Cap chips")

        # Best Value -> Under $15 enforces <= $15 on every visible meal badge
        page.locator("[role=tab]:has-text('Best Value')").click()
        page.wait_for_timeout(200)
        page.locator("button:has-text('Under $15')").click()
        page.wait_for_timeout(250)
        badges = page.locator("[data-testid=meal-price-badge]").all_text_contents()
        if not badges:
            failures.append("Under $15 returned 0 cards")
        for b in badges:
            m = re.search(r"\$(\d+)", b)
            if m and int(m.group(1)) > 15:
                failures.append(f"Under $15 leaked badge > $15: {b}")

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
        page.locator("button:has-text('Map')").click()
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

        browser.close()

    # Data sanity audit on public/value_menus.json
    vm = json.loads((ROOT / "public" / "value_menus.json").read_text(encoding="utf-8"))["venues"]
    weird = []
    for v in vm.values():
        rname = v["restaurant_name"]
        for d in v.get("key_dishes", []):
            dname = d["name"]
            dprice = d["price"]
            dwin = d["window"]
            if dprice < 5 and dwin != "happy_hour" and not any(
                w in dname.lower() for w in ["taco", "slice", "slider", "wing", "oyster"]
            ):
                weird.append(f"{rname}: {dname} (${dprice}, {dwin})")

    print("E2E FAILURES:", failures)
    print("CONSOLE ERRORS:", console_errs)
    print("BAD REQUESTS:", bad_reqs)
    print(
        f"STATS: burger_cards={burger_cards}, under_15_cards={len(badges)}, "
        f"map_markers={all_markers}, price_pins={price_pins}"
    )
    print("DATA AUDIT SUSPICIOUS DISHES (<$5 non-HH):", weird)
    return 1 if (failures or console_errs or bad_reqs) else 0


if __name__ == "__main__":
    raise SystemExit(main())
