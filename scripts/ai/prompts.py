"""
All AI prompt templates in one place.
"""
from typing import Optional

HAPPY_HOUR_PARSER_PROMPT = """Parse this website content and extract happy hour schedule information.

Website content:
{text}

CRITICAL: Only extract HAPPY HOUR times, NOT regular opening hours.
- Happy hours are special discount periods (e.g., "3-6 PM", "4-7 PM")
- Opening hours are when the restaurant is open (e.g., "11 AM - 10 PM")
- If you only see "Opening Hours", "Hours", "Business Hours" - these are NOT happy hours
- Look for explicit mentions of "happy hour", "hh", "drink specials", "appetizer specials"

Extract happy hour times for each day of the week. Look for:
- Days of week (Monday, Tuesday, etc.)
- Time ranges (3-6 PM, 4:00-7:00 PM, etc.)
- "Closed" or similar indicators

Return JSON in this exact format:
{{
  "happy_hours": [
    {{"day": "Monday", "times": "3:00 PM - 6:00 PM"}},
    {{"day": "Tuesday", "times": "3:00 PM - 6:00 PM"}},
    {{"day": "Wednesday", "times": "3:00 PM - 6:00 PM"}},
    {{"day": "Thursday", "times": "3:00 PM - 6:00 PM"}},
    {{"day": "Friday", "times": "4:00 PM - 7:00 PM"}},
    {{"day": "Saturday", "times": "Closed"}},
    {{"day": "Sunday", "times": "Closed"}}
  ],
  "confidence": "high"
}}

Confidence can be "high", "medium", or "low".
- Use "high" only if you see explicit "happy hour" text
- Use "medium" if you see "specials" or "discounts" with times
- Use "low" if you're unsure
- Use "Closed" for days with no happy hour

If no happy hour info found, return empty happy_hours array and confidence "none"."""

MENU_PARSER_PROMPT = """Parse this happy hour menu from {restaurant_name}.
{schedule_block}Menu content:
{text}

SCOPE (most important):
- Consider ONLY drink and food items that are clearly **happy hour / HH / happy-hour specials** pricing (same subsection, same labeled lines, or wording like "during happy hour", "HH price", "happy hour menu").
- Do NOT pick the cheapest item on the whole page if it comes from: wine-by-the-glass or bottle lists, brunch/lunch/dinner menus, regular bar or dining menus, catering, or retail — unless that exact line is explicitly tied to happy hour / HH / specials-for-happy-hour.
- EXCEPTION: If the text comes from a restaurant's dedicated happy hour page or menu section (indicated by a known happy hour schedule above, or by context like "HAPPY HOUR" appearing as a section heading in the text), then the drink and food items listed in that section ARE the happy hour items, even if the word "happy hour" doesn't appear on each individual price line.
- If you cannot find any drink or food line that is clearly happy-hour-priced in the text, return null for that field (do NOT fall back to the cheapest wine or plate elsewhere on the page).

CRITICAL RULES:
1. ONLY extract items that are EXPLICITLY listed in the text above
2. DO NOT make up items, DO NOT use "typical" happy hour items
3. If the text is empty, too short, or doesn't mention specific happy-hour-priced items, return null
4. The text might be a loading page or error page - if so, return null

Extract drink and food items with prices ONLY if explicitly shown under the scope above. Look for:
- Dollar amounts with items in happy hour context (e.g., "$6 HH beer", "$8 sliders during happy hour")
- Sections titled Happy Hour, HH, or equivalent with listed prices
- Items listed under a "HAPPY HOUR" navigation tab or page section on a restaurant website

Return JSON in this exact format:
{{
  "drink": {{"name": "cheapest happy-hour drink with price", "price": 5.00}},
  "food": {{"name": "cheapest happy-hour food with price", "price": 6.00}},
  "short_summary": "$1 wings, $3 sliders, $5 bottled, $7 draft and cocktails"
}}

Examples of VALID responses (only if text contains these as happy-hour-priced lines):
{{"drink": {{"name": "$5 bottled beer", "price": 5}}, "food": {{"name": "$1 wings", "price": 1}}, "short_summary": "$1 wings, $3 sliders, $5 bottled and $7 cocktails"}}

If text is empty, too short (< 100 chars), or doesn't contain identifiable happy hour-priced items:
{{"drink": null, "food": null, "short_summary": ""}}

Rules:
- ONLY use items EXPLICITLY in the text AND within the SCOPE above
- Find the CHEAPEST qualifying happy-hour drink and CHEAPEST qualifying happy-hour food (if any)
- Include 3-5 popular happy-hour items in short_summary (ONLY if found)
- short_summary must be UNDER 15 words
- Order by price: cheapest first
- Use "and" before last item
- If no qualifying items found, return null/empty"""


MENU_IMAGE_PROMPT = """This is a happy hour menu image from {restaurant_name}.
{schedule_block}
Extract drink and food items with prices from this happy hour menu image.
ONLY include items and prices you can actually read in the image. If the image is a logo, photo of food without prices, or unreadable, return null for drink and food and "" for short_summary.

Return JSON in this exact format:
{{
  "drink": {{"name": "<cheapest happy-hour drink from image>", "price": 0.00}},
  "food": {{"name": "<cheapest happy-hour food from image>", "price": 0.00}},
  "short_summary": "<comma-separated summary of actual HH items read from image, under 15 words>"
}}

Rules:
- NEVER invent items or prices not visible in the image
- Find the CHEAPEST qualifying happy-hour drink and CHEAPEST qualifying happy-hour food
- Include 3-5 popular happy-hour items in short_summary
- short_summary must be UNDER 15 words
- Order by price: cheapest first
- Use "and" before last item
- If no items with prices are readable in the image, return {{"drink": null, "food": null, "short_summary": ""}}"""


VALUE_MENU_PROMPT = """Analyze this restaurant menu text for {restaurant_name} to identify realistic meal pricing and standout value dishes.
{context_block}
Menu content:
{text}

CRITICAL ANTI-HALLUCINATION RULES:
1. ONLY extract dishes and dollar prices EXPLICITLY written in the menu content above.
2. NEVER invent, estimate, or copy dishes or prices that are not present in the text.
3. Ignore drinks, sauces, sides (like fries, chips & salsa, edamame, bread, soup cup), kids items, and desserts when computing meal_price_usd. Focus on FILLING MAINS / FULL MEALS (burgers, sandwiches, burritos, pastas, bowls, ramen, pho, entrées, pizza, or a 3-taco / 2-small-plate meal).
4. If the text has fewer than 2 real priced food items (or is an error/loading/reservation-only page), return meal_price_usd: null and key_dishes: [].

Determine:
- dining_tier:
  - "quick": counter-service, taco shop, deli, bakery, fast-casual
  - "casual": sit-down neighborhood restaurant, pub, cantina, diner, pizzeria, ramen/sushi sit-down
  - "upscale": fine dining, steakhouse, cocktail lounge, chef-driven seafood/Italian (entrees typically $28+)
- meal_price_usd: realistic median price (number) for 1 filling regular-menu main/meal (null if only happy-hour or no regular food prices appear).
- hh_meal_price_usd: realistic price (number) for a filling happy-hour meal (e.g. 1 HH burger/entrée, or 3x HH tacos, or 2x substantial HH plates), ONLY if explicit happy-hour food prices appear in the text; otherwise null.
- key_dishes: up to 3 best-value filling dishes actually listed in the text (prioritize hearty full-meal dishes priced well for their category, or premium proteins/handmade items at standout prices). Each object:
  - "name": exact dish name from menu (concise, <= 45 chars)
  - "price": exact numeric price from menu (e.g. 14.5)
  - "window": "all_day" | "lunch" | "happy_hour"
  - "note": short factual cue <= 8 words (e.g. "Full burger with fries", "3 tacos + drink under $14 HH")

Return JSON ONLY in this exact format:
{{
  "dining_tier": "casual",
  "meal_price_usd": 16.5,
  "hh_meal_price_usd": null,
  "key_dishes": [
    {{"name": "<exact dish from text>", "price": 15.0, "window": "all_day", "note": "<short factual cue>"}}
  ]
}}"""


VALUE_MENU_IMAGE_PROMPT = """These image(s) are from {restaurant_name}'s website or menu PDF.
{context_block}
Extract realistic 1-person meal pricing and up to 3 standout value dishes ONLY if you can clearly read actual dish names and dollar prices in the image(s).

CRITICAL RULES:
1. NEVER invent, guess, or estimate dishes or prices not clearly readable in the image(s).
2. If the image(s) are logos, ambiance photos, drink-only lists, or unreadable, return {{"dining_tier": null, "meal_price_usd": null, "hh_meal_price_usd": null, "key_dishes": []}}.
3. Ignore drinks, sauces, sides (fries, chips & salsa, edamame), and merch/tote bags. Focus on FILLING MAINS / FULL MEALS (burgers, burritos, ramen, pho, pastas, bowls, plates, pizzas, or 3-taco meals).

Return JSON ONLY in this exact format:
{{
  "dining_tier": "quick" | "casual" | "upscale",
  "meal_price_usd": 16.5,
  "hh_meal_price_usd": null,
  "key_dishes": [
    {{"name": "<exact dish readable in image>", "price": 15.0, "window": "all_day" | "lunch" | "happy_hour", "note": "<short factual cue <= 8 words>"}}
  ]
}}"""


HAPPY_HOUR_IMAGE_PROMPT = """This image is from {restaurant_name}'s website.

Extract ONLY explicit happy hour schedule times from the image.
- Happy hours are discount periods, not regular opening hours.
- Look for "happy hour", "HH", "specials", drink specials, or appetizer specials with times.
- If an image only lists regular business hours or a normal menu, return no happy hours.

Return JSON in this exact format:
{{
  "happy_hours": [
    {{"day": "Monday", "times": "3:00 PM - 6:00 PM"}},
    {{"day": "Tuesday", "times": "3:00 PM - 6:00 PM"}}
  ],
  "confidence": "high"
}}

Confidence can be "high", "medium", "low", or "none".
Use "Closed" for days with no happy hour only when the image explicitly says so.

If no happy hour info found, return empty happy_hours array and confidence "none"."""


def format_menu_image_prompt(
    restaurant_name: str,
    happy_hour_times: Optional[str] = None,
) -> str:
    """Format the menu image parser prompt for vision AI."""
    schedule_block = ""
    if happy_hour_times and str(happy_hour_times).strip():
        schedule_block = (
            f"Known happy hour schedule: {str(happy_hour_times).strip()}\n"
        )
    return MENU_IMAGE_PROMPT.format(
        restaurant_name=restaurant_name,
        schedule_block=schedule_block,
    )


def format_happy_hour_image_prompt(restaurant_name: str) -> str:
    """Format the happy hour schedule image parser prompt."""
    return HAPPY_HOUR_IMAGE_PROMPT.format(restaurant_name=restaurant_name)


def format_happy_hour_prompt(text: str) -> str:
    """Format the happy hour parser prompt."""
    return HAPPY_HOUR_PARSER_PROMPT.format(text=text)


def format_menu_prompt(
    restaurant_name: str,
    text: str,
    happy_hour_times: Optional[str] = None,
) -> str:
    """Format the menu parser prompt."""
    schedule_block = ""
    if happy_hour_times and str(happy_hour_times).strip():
        schedule_block = (
            "Known happy hour schedule (for context only; happy-hour *pricing* must still appear in the menu text): "
            f"{str(happy_hour_times).strip()}\n\n"
        )
    return MENU_PARSER_PROMPT.format(
        restaurant_name=restaurant_name,
        text=text,
        schedule_block=schedule_block,
    )


def format_value_menu_prompt(
    restaurant_name: str,
    text: str,
    price_level: Optional[str] = None,
    happy_hour_times: Optional[str] = None,
    generative_summary: Optional[str] = None,
) -> str:
    """Format the full-menu value dining analysis prompt."""
    ctx_lines = []
    if price_level:
        ctx_lines.append(f"Google price level: {price_level}")
    if generative_summary:
        ctx_lines.append(f"Venue summary: {generative_summary}")
    if happy_hour_times and str(happy_hour_times).strip():
        ctx_lines.append(f"Known happy hour schedule: {str(happy_hour_times).strip()}")
    context_block = ("\n".join(ctx_lines) + "\n") if ctx_lines else ""
    return VALUE_MENU_PROMPT.format(
        restaurant_name=restaurant_name,
        context_block=context_block,
        text=text,
    )


def format_value_menu_image_prompt(
    restaurant_name: str,
    price_level: Optional[str] = None,
    happy_hour_times: Optional[str] = None,
    generative_summary: Optional[str] = None,
) -> str:
    """Format the vision AI prompt for menu images and rendered menu PDFs."""
    ctx_lines = []
    if price_level:
        ctx_lines.append(f"Google price level: {price_level}")
    if generative_summary:
        ctx_lines.append(f"Venue summary: {generative_summary}")
    if happy_hour_times and str(happy_hour_times).strip():
        ctx_lines.append(f"Known happy hour schedule: {str(happy_hour_times).strip()}")
    context_block = ("\n".join(ctx_lines) + "\n") if ctx_lines else ""
    return VALUE_MENU_IMAGE_PROMPT.format(
        restaurant_name=restaurant_name,
        context_block=context_block,
    )
