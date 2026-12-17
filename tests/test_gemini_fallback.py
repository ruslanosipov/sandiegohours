"""Tests for direct Gemini API fallback (AI Studio + Vertex Express) on OpenRouter 403/402 or missing key."""
import httpx
import pytest
from scripts.ai.openrouter import AsyncOpenRouterClient, _gemini_endpoint_url


def test_gemini_endpoint_detection():
    vertex_url = _gemini_endpoint_url("AQ.test_vertex_key", "google/gemini-2.5-flash-lite")
    assert "aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash-lite:generateContent" in vertex_url

    studio_url = _gemini_endpoint_url("AIzaSyTestStudioKey", "google/gemini-2.5-flash-lite")
    assert "generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent" in studio_url


@pytest.mark.asyncio
async def test_falls_back_to_gemini_immediately_on_openrouter_403():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if "openrouter.ai" in str(request.url):
            return httpx.Response(403, json={"error": {"message": "Key limit exceeded"}})
        if "aiplatform.googleapis.com" in str(request.url):
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]},
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        ai = AsyncOpenRouterClient(
            api_key="sk-or-exhausted",
            gemini_api_key="AQ.test_vertex_key",
            client=http_client,
        )
        res1 = await ai.acomplete("Parse menu", system="Be concise")
        assert res1 == '{"ok": true}'
        assert ai._openrouter_exhausted is True

        # Second call skips OpenRouter completely because circuit breaker tripped
        res2 = await ai.acomplete("Parse second menu")
        assert res2 == '{"ok": true}'

    assert sum(1 for u in calls if "openrouter.ai" in u) == 1
    assert sum(1 for u in calls if "aiplatform.googleapis.com" in u) == 2


@pytest.mark.asyncio
async def test_gemini_only_mode_when_openrouter_key_empty():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "hello from gemini"}]}}]},
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        ai = AsyncOpenRouterClient(
            api_key="",
            gemini_api_key="AIzaSyTestStudioKey",
            client=http_client,
        )
        res = await ai.acomplete("Say hi")
        assert res == "hello from gemini"

    assert len(calls) == 1
    assert "generativelanguage.googleapis.com" in calls[0]


@pytest.mark.asyncio
async def test_gemini_vision_fallback_with_data_uri():
    captured_body = {}

    def handler(request: httpx.Request) -> httpx.Response:
        if "generativelanguage.googleapis.com" in str(request.url):
            import json as _json
            captured_body.update(_json.loads(request.content.decode("utf-8")))
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": '{"dishes": []}'}]}}]},
            )
        return httpx.Response(403, json={"error": {"message": "limit"}})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as http_client:
        ai = AsyncOpenRouterClient(
            api_key="sk-or-exhausted",
            gemini_api_key="AIzaSyTestStudioKey",
            client=http_client,
        )
        res = await ai.acomplete_with_images(
            "Extract menu",
            ["data:image/png;base64,iVBORw0KGgo="],
        )
        assert res == '{"dishes": []}'

    parts = captured_body["contents"][0]["parts"]
    assert parts[0] == {"inlineData": {"mimeType": "image/png", "data": "iVBORw0KGgo="}}
    assert parts[1] == {"text": "Extract menu"}
