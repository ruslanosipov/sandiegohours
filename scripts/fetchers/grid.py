"""
Adaptive grid generator for San Diego coverage with neighborhood presets.

Uses quadtree subdivision to ensure no cell returns the 60-result truncation cap.
"""
from dataclasses import dataclass
from typing import List, Optional, Dict


@dataclass
class GridCell:
    """A rectangular search cell."""
    south: float
    west: float
    north: float
    east: float

    @property
    def center(self) -> tuple:
        return ((self.south + self.north) / 2, (self.west + self.east) / 2)

    def to_location_restriction(self) -> dict:
        return {
            "rectangle": {
                "low": {"latitude": self.south, "longitude": self.west},
                "high": {"latitude": self.north, "longitude": self.east},
            }
        }

    def width_miles(self) -> float:
        # Approximate: 1 degree lng at ~32.7N lat ≈ 58 miles
        return (self.east - self.west) * 58.0

    def height_miles(self) -> float:
        # 1 degree lat ≈ 69 miles
        return (self.north - self.south) * 69.0


# Bounding box: North of Division St, West of ~I-15, South of UCSD
# Loose bounding box to cover all relevant SD areas
DEFAULT_BBOX = {
    "south": 32.64,   # Division St area
    "west": -117.28,  # Pacific Coast
    "north": 32.88,   # UCSD / Torrey Pines
    "east": -117.06,  # ~54th St / College Ave
}

# Minimum cell size in miles before we stop subdividing
# 0.35 mi lets dense corridors (North Park / 30th St / El Cajon Blvd / Convoy)
# subdivide past Google's 60-result Text Search cap at $0 (IDs Only SKU is free).
MIN_CELL_SIZE_MILES = 0.35

# Overlap factor to avoid seam dropping (15%)
OVERLAP_FACTOR = 0.075

# Google Places Text Search hard cap
RESULTS_CAP = 60

# Tier 1 keywords: used for truncation detection
TIER1_KEYWORDS = ["restaurant", "bar", "happy hour"]

# Tier 2 keywords: gap fillers, run only on finalized cells
TIER2_KEYWORDS = [
    "pub", "brewery", "brewpub", "gastropub", "cocktail bar", "wine bar",
    "sports bar", "lounge", "taproom", "distillery", "oyster bar", "bistro",
    "seafood restaurant", "steakhouse", "sushi restaurant", "japanese restaurant",
    "izakaya", "mexican restaurant", "italian restaurant", "american restaurant",
    "thai restaurant", "vietnamese restaurant", "pho", "korean restaurant",
    "chinese restaurant", "dim sum", "ramen", "tacos", "taco shop", "burgers",
    "bbq", "pizza", "deli", "mediterranean restaurant", "greek restaurant",
    "middle eastern restaurant", "indian restaurant", "ethiopian restaurant",
    "russian restaurant", "georgian restaurant",
]

# Generic "container" types that Google always appends to every place.
# On their own they say nothing about whether the venue serves alcohol.
_GENERIC_TYPES = {
    "food", "point_of_interest", "establishment", "service", "store",
    "food_store", "health", "finance", "market", "supplier", "manufacturer",
}

# Specific types that reliably indicate a non-happy-hour venue.
EXCLUDED_TYPES = {
    # Coffee / tea / non-alcoholic beverage spots
    "cafe", "coffee_shop",
    # Dessert / sweets
    "bakery", "ice_cream_shop", "dessert_shop", "dessert_restaurant",
    "confectionery", "donut_shop", "candy_store",
    # Fresh juice / health drinks
    "juice_bar", "juice_shop", "smoothie_shop",
    # Bubble tea / boba (commonly no liquor license)
    "bubble_tea_store", "coffee_roastery", "tea_house",
    # Fast food / quick-service chains unlikely to have happy hour
    "fast_food_restaurant", "meal_delivery", "food_delivery", "catering_service",
    # Breakfast / brunch focused
    "breakfast_restaurant", "brunch_restaurant",
    # Non-food retail & services
    "gas_station", "convenience_store", "supermarket", "grocery_store",
    "asian_grocery_store", "discount_supermarket", "butcher_shop", "farmers_market",
    "pharmacy", "bank", "atm", "car_repair", "car_dealer", "truck_dealer", "parking",
    "beauty_salon", "hair_care", "hair_salon", "nail_salon", "barber_shop", "spa", "massage",
    "clothing_store", "home_goods_store", "home_improvement_store", "furniture_store",
    "department_store", "discount_store", "shoe_store", "gift_shop", "jewelry_store",
    "art_gallery", "florist", "deli",
    "aircraft_rental_service", "transportation_service", "educational_institution",
    "employment_agency", "consultant", "event_venue", "banquet_hall", "convention_center",
    "association_or_organization", "subpremise", "street_address",
    # Public amenities / institutions
    "park", "school", "hospital", "library",
    "place_of_worship", "local_government_office", "museum",
} | _GENERIC_TYPES

# If a place has ANY of these types it is almost certainly happy-hour-capable,
# even if it also has excluded types (e.g. "cafe" + "bar").
HAPPY_HOUR_POSITIVE_TYPES = {
    "bar", "restaurant", "night_club", "liquor_store",
    "brewery", "winery", "distillery", "cocktail_bar",
    "wine_bar", "sports_bar", "gastropub", "pub", "tavern",
    "american_restaurant", "mexican_restaurant", "italian_restaurant",
    "japanese_restaurant", "chinese_restaurant", "thai_restaurant",
    "vietnamese_restaurant", "korean_restaurant", "seafood_restaurant",
    "steak_house", "sushi_restaurant", "pizza_restaurant",
    "mediterranean_restaurant", "indian_restaurant",
    "barbecue_restaurant", "hamburger_restaurant", "ramen_restaurant",
}

# Neighborhood presets (south, west, north, east)
NEIGHBORHOOD_PRESETS: Dict[str, GridCell] = {
    "downtown": GridCell(32.702, -117.175, 32.728, -117.142),
    "north_park": GridCell(32.740, -117.145, 32.770, -117.115),
    "south_park": GridCell(32.715, -117.142, 32.740, -117.115),
    "normal_heights": GridCell(32.755, -117.135, 32.775, -117.110),
    "university_heights": GridCell(32.752, -117.150, 32.768, -117.133),
    "bankers_hill": GridCell(32.725, -117.172, 32.743, -117.152),
    "hillcrest": GridCell(32.735, -117.170, 32.760, -117.145),
    "little_italy": GridCell(32.715, -117.170, 32.730, -117.155),
    "gaslamp": GridCell(32.705, -117.165, 32.720, -117.155),
    "kensington_talmadge": GridCell(32.755, -117.112, 32.778, -117.075),
    "little_saigon": GridCell(32.735, -117.115, 32.756, -117.075),
    "pacific_beach": GridCell(32.785, -117.260, 32.805, -117.230),
    "ocean_beach": GridCell(32.735, -117.260, 32.755, -117.235),
    "mission_valley": GridCell(32.755, -117.200, 32.782, -117.130),
    "clairemont": GridCell(32.785, -117.225, 32.835, -117.165),
    "convoy": GridCell(32.805, -117.165, 32.845, -117.125),  # Kearny Mesa / Convoy
    "la_jolla": GridCell(32.830, -117.280, 32.860, -117.240),
    "utc": GridCell(32.860, -117.240, 32.880, -117.220),
}


def subdivide_cell(cell: GridCell) -> List[GridCell]:
    """Split a cell into 4 quadrants with slight overlap."""
    mid_lat = (cell.south + cell.north) / 2
    mid_lng = (cell.west + cell.east) / 2
    lat_overlap = (cell.north - cell.south) * OVERLAP_FACTOR
    lng_overlap = (cell.east - cell.west) * OVERLAP_FACTOR

    return [
        GridCell(cell.south, cell.west, mid_lat + lat_overlap, mid_lng + lng_overlap),
        GridCell(cell.south, mid_lng - lng_overlap, mid_lat + lat_overlap, cell.east),
        GridCell(mid_lat - lat_overlap, cell.west, cell.north, mid_lng + lng_overlap),
        GridCell(mid_lat - lat_overlap, mid_lng - lng_overlap, cell.north, cell.east),
    ]


def should_subdivide(cell: GridCell, result_count: int) -> bool:
    """Determine if a cell needs subdivision based on truncation."""
    if result_count < RESULTS_CAP:
        return False
    if cell.width_miles() <= MIN_CELL_SIZE_MILES or cell.height_miles() <= MIN_CELL_SIZE_MILES:
        return False
    return True


def generate_grid(
    bbox: Optional[dict] = None,
    preset: Optional[str] = None,
    cell: Optional[GridCell] = None,
) -> List[GridCell]:
    """
    Generate search grid.

    Args:
        bbox: Custom bounding box dict with south/west/north/east
        preset: Neighborhood preset name
        cell: Single custom cell

    Returns:
        List of grid cells to search
    """
    if cell:
        return [cell]
    if preset:
        if preset not in NEIGHBORHOOD_PRESETS:
            raise ValueError(
                f"Unknown preset '{preset}'. Available: {list(NEIGHBORHOOD_PRESETS.keys())}"
            )
        return [NEIGHBORHOOD_PRESETS[preset]]

    bounds = bbox or DEFAULT_BBOX
    initial = GridCell(
        south=bounds["south"],
        west=bounds["west"],
        north=bounds["north"],
        east=bounds["east"],
    )
    return [initial]


def get_keywords_for_cell(cell: GridCell, tier1_only: bool = False) -> List[str]:
    """
    Return keywords to use for a given cell.
    Tier 1 is always used. Tier 2 is used unless tier1_only is set.
    In practice, tier2 keywords are run after the cell is finalized
    (i.e., not truncated).
    """
    if tier1_only:
        return list(TIER1_KEYWORDS)
    return list(TIER1_KEYWORDS) + list(TIER2_KEYWORDS)


def should_exclude_place(place_types: List[str], has_happy_hours: bool = False) -> bool:
    """
    Return True if the place is definitely not a happy-hour venue.

    Logic:
    1. If the place already has Google-confirmed happy hours, always keep it.
    2. If any type signals a happy-hour-capable venue (bar, restaurant, etc.), keep it.
    3. If every remaining type is either a known excluded type or a generic
       Google metadata type (food, point_of_interest, establishment), exclude it.

    This correctly handles venues like Starbucks whose Google types are
    ["cafe", "coffee_shop", "food", "point_of_interest", "establishment"] — none
    of those are positive types and all are in EXCLUDED_TYPES, so it is excluded.
    Meanwhile "Bar & Grill" typed as ["cafe", "bar", "food", ...] is kept because
    "bar" is a positive type.
    """
    if has_happy_hours:
        return False  # Always keep places with confirmed happy hours

    if not place_types:
        return False  # Be conservative if no types

    place_type_set = set(t.lower() for t in place_types)

    # Keep anything that looks like a real bar/restaurant
    if place_type_set & HAPPY_HOUR_POSITIVE_TYPES:
        return False

    # Exclude if any type is explicitly excluded (nail_salon, barber_shop, grocery_store, etc.)
    # or if every type is generic metadata (e.g. ["store", "point_of_interest", "establishment"] for dispensaries/smoke shops).
    if place_type_set & EXCLUDED_TYPES:
        return True

    return place_type_set.issubset(EXCLUDED_TYPES)


def get_all_preset_names() -> List[str]:
    """Return list of available neighborhood preset names."""
    return list(NEIGHBORHOOD_PRESETS.keys())
