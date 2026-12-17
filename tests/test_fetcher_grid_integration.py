"""
Tests for fetcher type filtering and place_id capture.
"""
import pytest
from scripts.fetchers.google_places import (
    convert_to_restaurant,
    search_places_text,
    search_places_paginated,
)
from scripts.fetchers.grid import should_exclude_place


def test_convert_to_restaurant_captures_place_id():
    """Test that convert_to_restaurant extracts the place id."""
    place_data = {
        'id': 'ChIJabc123',
        'displayName': {'text': 'Test Restaurant'},
        'formattedAddress': '123 Main St, San Diego, CA',
    }

    result = convert_to_restaurant(place_data)

    assert result.place_id == "ChIJabc123"


def test_convert_to_restaurant_missing_place_id():
    """Test that convert_to_restaurant handles missing id."""
    place_data = {
        'displayName': {'text': 'Test Restaurant'},
        'formattedAddress': '123 Main St, San Diego, CA',
    }

    result = convert_to_restaurant(place_data)

    assert result.place_id == ""


def test_should_exclude_place_cafe():
    """Test pure cafe is excluded."""
    assert should_exclude_place(["cafe", "coffee_shop"]) is True


def test_should_exclude_place_bar_kept():
    """Test bar is not excluded."""
    assert should_exclude_place(["bar", "restaurant"]) is False


def test_should_exclude_place_mixed():
    """Test cafe + restaurant is kept because restaurant is not excluded."""
    assert should_exclude_place(["cafe", "restaurant"]) is False


@pytest.mark.asyncio
async def test_discover_place_ids_never_calls_place_details(monkeypatch):
    """discover_place_ids must stay strictly on $0 IDs-Only Text Search."""
    from scripts.fetchers.google_places_async import AsyncGooglePlacesFetcher
    from scripts.fetchers.grid import GridCell

    fetcher = AsyncGooglePlacesFetcher(api_key="fake-key")

    async def fake_search_text(**kwargs):
        return ([{"id": "ChIJ_one"}, {"id": "ChIJ_two"}], None)

    async def fail_details(place_id: str):
        raise AssertionError("Place Details must NOT be called in discover_place_ids")

    monkeypatch.setattr(fetcher, "_search_places_text", fake_search_text)
    monkeypatch.setattr(fetcher, "_get_place_details", fail_details)

    cell = GridCell(32.745, -117.130, 32.748, -117.126)
    ids = await fetcher.discover_place_ids([cell])
    assert set(ids) == {"ChIJ_one", "ChIJ_two"}
