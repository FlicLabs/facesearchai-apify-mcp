"""Official Face Search AI Apify Actor entrypoint."""

from __future__ import annotations

import asyncio
import os
from typing import Any, Dict, List

import httpx
from apify import Actor

DEFAULT_BASE_URL = "https://api-v2.facesearchai.com"


async def _run_reverse_search(
    client: httpx.AsyncClient,
    base_url: str,
    api_key: str,
    image_urls: List[str],
    include_auto_review: bool,
) -> List[Dict[str, Any]]:
    if not api_key:
        raise ValueError("apiKey is required for reverse_search mode (get one at https://www.facesearchai.com/api-access).")
    if not image_urls:
        raise ValueError("Provide at least one public HTTPS URL in imageUrls.")

    outputs: List[Dict[str, Any]] = []
    for image_url in image_urls:
        clean_url = (image_url or "").strip()
        if not clean_url:
            continue

        resp = await client.post(
            f"{base_url}/api/v1/api-service/search",
            headers={"X-API-Key": api_key},
            data={"url": clean_url},
        )
        try:
            body = resp.json()
        except Exception:
            body = {"raw": resp.text[:500]}

        item: Dict[str, Any] = {
            "mode": "reverse_search",
            "input_image_url": clean_url,
            "http_status": resp.status_code,
            "result": body,
            "auto_review": None,
        }

        if resp.status_code == 200 and include_auto_review:
            raw_matches = (
                body.get("results")
                or body.get("search_results")
                or body.get("matches")
                or []
            )
            if isinstance(raw_matches, list) and raw_matches:
                ar_resp = await client.post(
                    f"{base_url}/api/v1/search/auto-review",
                    headers={"X-API-Key": api_key, "Content-Type": "application/json"},
                    json={"matches": raw_matches[:35]},
                )
                if ar_resp.status_code == 200:
                    item["auto_review"] = ar_resp.json()

        outputs.append(item)
    return outputs


async def main() -> None:
    async with Actor:
        inp = await Actor.get_input() or {}
        mode = (inp.get("mode") or "reverse_search").strip().lower()
        base_url = (inp.get("apiBaseUrl") or os.getenv("FACESEARCH_API_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        api_key = (inp.get("apiKey") or os.getenv("FACESEARCH_API_KEY") or "").strip()

        async with httpx.AsyncClient(timeout=60.0) as client:
            if mode == "reverse_search":
                rows = await _run_reverse_search(
                    client,
                    base_url,
                    api_key,
                    inp.get("imageUrls") or [],
                    bool(inp.get("includeAutoReview", True)),
                )
                for row in rows:
                    await Actor.push_data(row)

            elif mode == "auto_review":
                urls = [str(u).strip() for u in (inp.get("sourceUrls") or []) if str(u).strip()]
                if not urls:
                    raise ValueError("Provide at least one URL in sourceUrls for auto_review mode.")
                headers = {"Content-Type": "application/json"}
                if api_key:
                    headers["X-API-Key"] = api_key
                resp = await client.post(
                    f"{base_url}/api/v1/search/auto-review",
                    headers=headers,
                    json={"matches": [{"source_url": u} for u in urls[:40]]},
                )
                await Actor.push_data({"mode": "auto_review", "http_status": resp.status_code, "data": resp.json()})

            elif mode == "dmca_draft":
                urls = [str(u).strip() for u in (inp.get("sourceUrls") or []) if str(u).strip()]
                if not urls:
                    raise ValueError("Provide at least one URL in sourceUrls for dmca_draft mode.")
                headers = {"Content-Type": "application/json"}
                if api_key:
                    headers["X-API-Key"] = api_key
                resp = await client.post(
                    f"{base_url}/api/v1/search/dmca-draft",
                    headers=headers,
                    json={
                        "urls": urls[:30],
                        "reason": inp.get("dmcaReason") or "copyright",
                        "requester_name": inp.get("requesterName") or None,
                        "requester_email": inp.get("requesterEmail") or None,
                    },
                )
                await Actor.push_data({"mode": "dmca_draft", "http_status": resp.status_code, "data": resp.json()})

            else:
                raise ValueError(f"Unsupported mode: {mode}")


if __name__ == "__main__":
    asyncio.run(main())
