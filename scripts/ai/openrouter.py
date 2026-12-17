"""
Single OpenRouter client with retry logic, rate limiting, and direct Gemini API fallback
(supports both Google AI Studio `AIza...` keys and Vertex AI Express Mode `AQ....` keys).
"""
import asyncio
import base64
import os
import re
import time
from pathlib import Path
from typing import Optional

import requests

try:
    import httpx
    _HAS_HTTPX = True
except ImportError:
    _HAS_HTTPX = False


_DATA_URI_RE = re.compile(r"^data:([^;]+);base64,(.+)$", re.DOTALL)


def load_local_dotenv(root_dir: Optional[Path] = None) -> None:
    """Populate missing env vars from a local gitignored .env file if present."""
    base = root_dir or Path(__file__).resolve().parent.parent.parent
    env_path = base / ".env"
    if not env_path.exists():
        return
    try:
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v
    except Exception:
        pass


def _normalize_gemini_model(model: str) -> str:
    """Strip OpenRouter provider prefix (e.g. 'google/gemini-2.5-flash-lite' -> 'gemini-2.5-flash-lite')."""
    if "/" in model:
        return model.split("/", 1)[1]
    return model


def _gemini_endpoint_url(gemini_api_key: str, model: str) -> str:
    """Auto-select Vertex AI Express Mode (`AQ.` key) vs Google AI Studio (`AIza` key)."""
    model_id = _normalize_gemini_model(model)
    if gemini_api_key.startswith("AQ."):
        return (
            f"https://aiplatform.googleapis.com/v1/publishers/google/models/"
            f"{model_id}:generateContent?key={gemini_api_key}"
        )
    return (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model_id}:generateContent?key={gemini_api_key}"
    )


def _extract_gemini_text(data: dict) -> str:
    candidates = data.get("candidates") or []
    if not candidates:
        raise Exception(f"Gemini API returned no candidates: {data}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    if not text:
        raise Exception(f"Gemini API returned empty content: {data}")
    return text


def _build_gemini_payload(
    parts: list,
    system: Optional[str] = None,
    temperature: float = 0.1,
) -> dict:
    payload: dict = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"temperature": temperature},
    }
    if system:
        payload["systemInstruction"] = {"parts": [{"text": system}]}
    return payload


class OpenRouterClient:
    """Client for OpenRouter API with built-in retry logic and direct Gemini fallback."""

    DEFAULT_MODEL = "google/gemini-2.5-flash-lite"

    def __init__(
        self,
        api_key: str,
        model: str = None,
        max_retries: int = 3,
        gemini_api_key: Optional[str] = None,
    ):
        self.api_key = (api_key or "").strip()
        self.gemini_api_key = (
            gemini_api_key if gemini_api_key is not None else os.environ.get("GEMINI_API_KEY", "")
        ).strip()
        self.model = model or self.DEFAULT_MODEL
        self.max_retries = max_retries
        self._openrouter_exhausted = not bool(self.api_key)
        self.headers = {
            "Authorization": f"Bearer {self.api_key}",
            "HTTP-Referer": "https://happy-hour-finder.local",
            "X-Title": "Happy Hour Finder",
            "Content-Type": "application/json",
        }

    def _complete_gemini(self, prompt: str, system: str = None, temperature: float = 0.1) -> str:
        url = _gemini_endpoint_url(self.gemini_api_key, self.model)
        payload = _build_gemini_payload([{"text": prompt}], system=system, temperature=temperature)
        for attempt in range(self.max_retries):
            try:
                response = requests.post(url, json=payload, timeout=60)
                if response.status_code == 429:
                    wait = 2 ** (attempt + 1)
                    print(f"  Gemini rate limited, waiting {wait}s...")
                    time.sleep(wait)
                    continue
                response.raise_for_status()
                return _extract_gemini_text(response.json())
            except requests.exceptions.RequestException as e:
                err_msg = str(e) or type(e).__name__
                if attempt == self.max_retries - 1:
                    raise Exception(f"Gemini API failed after {self.max_retries} retries: {err_msg}")
                wait = 2 ** (attempt + 1)
                time.sleep(wait)
        raise Exception("Gemini max retries exhausted")

    def complete(self, prompt: str, system: str = None, temperature: float = 0.1) -> str:
        """Send completion request with exponential backoff retry and Gemini fallback."""
        if self._openrouter_exhausted and self.gemini_api_key:
            return self._complete_gemini(prompt, system=system, temperature=temperature)

        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})

        for attempt in range(self.max_retries):
            try:
                response = requests.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers=self.headers,
                    json={
                        "model": self.model,
                        "messages": messages,
                        "temperature": temperature,
                    },
                    timeout=60,
                )

                if response.status_code in (402, 403) and self.gemini_api_key:
                    self._openrouter_exhausted = True
                    print(f"  OpenRouter HTTP {response.status_code}; switching to direct Gemini API fallback.")
                    return self._complete_gemini(prompt, system=system, temperature=temperature)

                if response.status_code == 429:
                    wait = 2 ** (attempt + 1)
                    print(f"  Rate limited, waiting {wait}s...")
                    time.sleep(wait)
                    continue

                response.raise_for_status()
                data = response.json()
                return data["choices"][0]["message"]["content"]

            except requests.exceptions.RequestException as e:
                err_msg = str(e) or type(e).__name__
                if attempt == self.max_retries - 1:
                    if self.gemini_api_key:
                        return self._complete_gemini(prompt, system=system, temperature=temperature)
                    raise Exception(f"OpenRouter API failed after {self.max_retries} retries: {err_msg}")
                wait = 2 ** (attempt + 1)
                print(f"  Request failed: {err_msg}, retrying in {wait}s...")
                time.sleep(wait)

        raise Exception("Max retries exhausted")


if _HAS_HTTPX:
    class AsyncOpenRouterClient:
        """Async OpenRouter client with concurrency control and direct Gemini fallback."""

        DEFAULT_MODEL = "google/gemini-2.5-flash-lite"

        def __init__(
            self,
            api_key: str,
            model: str = None,
            max_retries: int = 3,
            max_concurrent: int = 50,
            client: Optional["httpx.AsyncClient"] = None,
            gemini_api_key: Optional[str] = None,
        ):
            self.api_key = (api_key or "").strip()
            self.gemini_api_key = (
                gemini_api_key
                if gemini_api_key is not None
                else os.environ.get("GEMINI_API_KEY", "")
            ).strip()
            self.model = model or self.DEFAULT_MODEL
            self.max_retries = max_retries
            self.semaphore = asyncio.Semaphore(max_concurrent)
            self._openrouter_exhausted = not bool(self.api_key)
            self.headers = {
                "Authorization": f"Bearer {self.api_key}",
                "HTTP-Referer": "https://happy-hour-finder.local",
                "X-Title": "Happy Hour Finder",
                "Content-Type": "application/json",
            }
            self._client = client
            self._owned_client = client is None

        @property
        def client(self) -> "httpx.AsyncClient":
            if self._client is None:
                self._client = httpx.AsyncClient(timeout=60)
            return self._client

        async def _acomplete_gemini_parts(
            self,
            parts: list,
            model: str,
            system: str = None,
            temperature: float = 0.1,
        ) -> str:
            url = _gemini_endpoint_url(self.gemini_api_key, model)
            payload = _build_gemini_payload(parts, system=system, temperature=temperature)

            for attempt in range(self.max_retries):
                try:
                    response = await self.client.post(url, json=payload)
                    if response.status_code == 429:
                        wait = 2 ** (attempt + 1)
                        print(f"  Gemini rate limited, waiting {wait}s...")
                        await asyncio.sleep(wait)
                        continue
                    response.raise_for_status()
                    return _extract_gemini_text(response.json())
                except httpx.HTTPStatusError as e:
                    err_msg = str(e) or type(e).__name__
                    if e.response.status_code == 429:
                        wait = 2 ** (attempt + 1)
                        await asyncio.sleep(wait)
                        continue
                    # Don't waste retries on permanent 400/403 auth/billing errors
                    if e.response.status_code in (400, 401, 403):
                        raise Exception(f"Gemini API HTTP {e.response.status_code}: {e.response.text[:240]}")
                    if attempt == self.max_retries - 1:
                        raise Exception(f"Gemini API failed after {self.max_retries} retries: {err_msg}")
                    await asyncio.sleep(2 ** (attempt + 1))
                except httpx.RequestError as e:
                    err_msg = str(e) or type(e).__name__
                    if attempt == self.max_retries - 1:
                        raise Exception(f"Gemini API failed after {self.max_retries} retries: {err_msg}")
                    await asyncio.sleep(2 ** (attempt + 1))

            raise Exception("Gemini max retries exhausted")

        async def _image_urls_to_gemini_parts(self, image_urls: list) -> list:
            parts = []
            for url in image_urls:
                m = _DATA_URI_RE.match(url.strip())
                if m:
                    parts.append({"inlineData": {"mimeType": m.group(1), "data": m.group(2)}})
                elif url.startswith(("http://", "https://")):
                    try:
                        img_resp = await self.client.get(url)
                        img_resp.raise_for_status()
                        mime = img_resp.headers.get("content-type", "image/jpeg").split(";")[0].strip()
                        b64 = base64.b64encode(img_resp.content).decode("ascii")
                        parts.append({"inlineData": {"mimeType": mime, "data": b64}})
                    except Exception:
                        continue
            return parts

        async def acomplete(self, prompt: str, system: str = None, temperature: float = 0.1) -> str:
            """Send async completion request with concurrency control, retry, and Gemini fallback."""
            messages = []
            if system:
                messages.append({"role": "system", "content": system})
            messages.append({"role": "user", "content": prompt})

            async with self.semaphore:
                if self._openrouter_exhausted and self.gemini_api_key:
                    return await self._acomplete_gemini_parts(
                        [{"text": prompt}], self.model, system=system, temperature=temperature
                    )

                for attempt in range(self.max_retries):
                    try:
                        response = await self.client.post(
                            "https://openrouter.ai/api/v1/chat/completions",
                            headers=self.headers,
                            json={
                                "model": self.model,
                                "messages": messages,
                                "temperature": temperature,
                            },
                        )

                        if response.status_code in (402, 403) and self.gemini_api_key:
                            if not self._openrouter_exhausted:
                                print(
                                    f"  OpenRouter HTTP {response.status_code}; switching to direct Gemini API fallback."
                                )
                            self._openrouter_exhausted = True
                            return await self._acomplete_gemini_parts(
                                [{"text": prompt}], self.model, system=system, temperature=temperature
                            )

                        if response.status_code == 429:
                            wait = 2 ** (attempt + 1)
                            print(f"  Rate limited, waiting {wait}s...")
                            await asyncio.sleep(wait)
                            continue

                        response.raise_for_status()
                        data = response.json()
                        return data["choices"][0]["message"]["content"]

                    except httpx.HTTPStatusError as e:
                        err_msg = str(e) or type(e).__name__
                        if e.response.status_code in (402, 403) and self.gemini_api_key:
                            self._openrouter_exhausted = True
                            return await self._acomplete_gemini_parts(
                                [{"text": prompt}], self.model, system=system, temperature=temperature
                            )
                        if e.response.status_code == 429:
                            wait = 2 ** (attempt + 1)
                            print(f"  Rate limited, waiting {wait}s...")
                            await asyncio.sleep(wait)
                            continue
                        if attempt == self.max_retries - 1:
                            raise Exception(f"OpenRouter API failed after {self.max_retries} retries: {err_msg}")
                        wait = 2 ** (attempt + 1)
                        print(f"  Request failed: {err_msg}, retrying in {wait}s...")
                        await asyncio.sleep(wait)

                    except httpx.RequestError as e:
                        err_msg = str(e) or type(e).__name__
                        if attempt == self.max_retries - 1:
                            if self.gemini_api_key:
                                return await self._acomplete_gemini_parts(
                                    [{"text": prompt}], self.model, system=system, temperature=temperature
                                )
                            raise Exception(f"OpenRouter API failed after {self.max_retries} retries: {err_msg}")
                        wait = 2 ** (attempt + 1)
                        print(f"  Request failed: {err_msg}, retrying in {wait}s...")
                        await asyncio.sleep(wait)

            raise Exception("Max retries exhausted")

        async def acomplete_with_images(
            self,
            prompt: str,
            image_urls: list,
            system: str = None,
            temperature: float = 0.1,
            vision_model: str = None,
        ) -> str:
            """Send async completion request with image URLs (vision/multimodal) and Gemini fallback."""
            model = vision_model or self.model

            content = []
            for url in image_urls:
                content.append({"type": "image_url", "image_url": {"url": url}})
            content.append({"type": "text", "text": prompt})

            messages = []
            if system:
                messages.append({"role": "system", "content": system})
            messages.append({"role": "user", "content": content})

            async with self.semaphore:
                if self._openrouter_exhausted and self.gemini_api_key:
                    img_parts = await self._image_urls_to_gemini_parts(image_urls)
                    return await self._acomplete_gemini_parts(
                        [*img_parts, {"text": prompt}], model, system=system, temperature=temperature
                    )

                for attempt in range(self.max_retries):
                    try:
                        response = await self.client.post(
                            "https://openrouter.ai/api/v1/chat/completions",
                            headers=self.headers,
                            json={
                                "model": model,
                                "messages": messages,
                                "temperature": temperature,
                            },
                        )

                        if response.status_code in (402, 403) and self.gemini_api_key:
                            if not self._openrouter_exhausted:
                                print(
                                    f"  OpenRouter HTTP {response.status_code} (vision); switching to direct Gemini API fallback."
                                )
                            self._openrouter_exhausted = True
                            img_parts = await self._image_urls_to_gemini_parts(image_urls)
                            return await self._acomplete_gemini_parts(
                                [*img_parts, {"text": prompt}], model, system=system, temperature=temperature
                            )

                        if response.status_code == 429:
                            wait = 2 ** (attempt + 1)
                            print(f"  Rate limited, waiting {wait}s...")
                            await asyncio.sleep(wait)
                            continue

                        response.raise_for_status()
                        data = response.json()
                        return data["choices"][0]["message"]["content"]

                    except httpx.HTTPStatusError as e:
                        err_msg = str(e) or type(e).__name__
                        if e.response.status_code in (402, 403) and self.gemini_api_key:
                            self._openrouter_exhausted = True
                            img_parts = await self._image_urls_to_gemini_parts(image_urls)
                            return await self._acomplete_gemini_parts(
                                [*img_parts, {"text": prompt}], model, system=system, temperature=temperature
                            )
                        if e.response.status_code == 429:
                            wait = 2 ** (attempt + 1)
                            print(f"  Rate limited, waiting {wait}s...")
                            await asyncio.sleep(wait)
                            continue
                        if attempt == self.max_retries - 1:
                            raise Exception(f"OpenRouter API (vision) failed after {self.max_retries} retries: {err_msg}")
                        wait = 2 ** (attempt + 1)
                        print(f"  Request failed: {err_msg}, retrying in {wait}s...")
                        await asyncio.sleep(wait)

                    except httpx.RequestError as e:
                        err_msg = str(e) or type(e).__name__
                        if attempt == self.max_retries - 1:
                            if self.gemini_api_key:
                                img_parts = await self._image_urls_to_gemini_parts(image_urls)
                                return await self._acomplete_gemini_parts(
                                    [*img_parts, {"text": prompt}], model, system=system, temperature=temperature
                                )
                            raise Exception(f"OpenRouter API (vision) failed after {self.max_retries} retries: {err_msg}")
                        wait = 2 ** (attempt + 1)
                        print(f"  Request failed: {err_msg}, retrying in {wait}s...")
                        await asyncio.sleep(wait)

            raise Exception("Max retries exhausted")

        async def close(self):
            if self._owned_client and self._client is not None:
                await self._client.aclose()
                self._client = None

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            await self.close()
