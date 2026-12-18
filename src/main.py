"""Face Search AI Actor. No shared credential or configurable credential destination."""
from __future__ import annotations

import asyncio
import re
from typing import Any
from urllib.parse import unquote, urlsplit

import httpx
from apify import Actor

ORIGIN = "https://api-v2.facesearchai.com"
SAFE_FIELDS = {"authorization", "api_key", "apikey", "x-api-key", "access_token",
               "session_id", "device_code", "device_token", "password", "token", "secret",
               "input_image_url", "requester_name", "requester_email", "stack", "traceback", "providers_used",
               "db_providers_configured", "share_id", "base64", "image_base64", "key_id",
               "remaining_credits", "topup_credits", "credit_balance", "result_timestamp"}


def public_url(raw: Any) -> str:
    if not isinstance(raw, str) or not raw or len(raw) > 2048 or re.search(r"[\s\\]", raw):
        raise ValueError("Use a public HTTPS link.")
    u = urlsplit(raw)
    host = (u.hostname or "").rstrip(".").lower()
    if (u.scheme != "https" or not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,63}", host)
        or host.endswith((".internal", ".local", ".localhost", ".lan", ".home", ".arpa"))
        or u.username is not None or u.password is not None or u.port not in (443, None)
        or u.fragment or re.search(r"(?:^|&)(?:[^&=]*(?:token|signature|secret|password|auth|key)|sig|code|session)=", unquote(u.query), re.I)):
        raise ValueError("Use a public HTTPS link without credentials.")
    return raw


def redact(value: Any, key: str, submitted: set[str]) -> Any:
    if isinstance(value, dict):
        return {k: redact(v, key, submitted) for k, v in value.items()
                if k.lower() not in SAFE_FIELDS and not (key and key in k)}
    if isinstance(value, list):
        return [redact(v, key, submitted) for v in value]
    if isinstance(value, str):
        if key and key in value:
            return "[redacted]"
        if any(url in value for url in submitted):
            return "[input omitted]"
    return value


def urls(value: Any, maximum: int) -> list[str]:
    if not isinstance(value, list) or not 1 <= len(value) <= maximum:
        raise ValueError("Check the URL count and approved limit.")
    clean = [public_url(v) for v in value]
    if len(set(clean)) != len(clean):
        raise ValueError("Remove duplicate URLs.")
    return clean


async def request(client, path: str, key: str = "", **payload):
    headers = {"X-API-Key": key} if key else {}
    response = await client.post(ORIGIN + path, headers=headers, follow_redirects=False, **payload)
    if not 200 <= response.status_code < 300 or len(response.content) > 2_000_000:
        raise RuntimeError("Service did not return a usable response.")
    body = response.json()
    if not isinstance(body, dict):
        raise RuntimeError("Missing result.")
    if path.endswith("/search"):
        if body.get("status") != "success" or not isinstance(body.get("data"), list):
            raise RuntimeError("Missing search result.")
        return {"status": "success", "data": body["data"]}
    # Free previews never include enrichment data, vendor information or contacts.
    fields = ("source_count", "platform_count", "unique_domain_count", "target_url_count")
    return {"preview": True, **{k: body[k] for k in fields if type(body.get(k)) is int}}


async def process(inp: dict, client, emit) -> None:
    if inp.get("confirmShare") is not True:
        raise ValueError("Set confirmShare=true to approve data sharing.")
    if inp.get("apiBaseUrl", ORIGIN) != ORIGIN or "requesterEmail" in inp or "requesterName" in inp:
        raise ValueError("Use only the official API.")
    mode = inp.get("mode")
    key = inp.get("apiKey") or ""
    if not isinstance(key, str) or len(key) > 512 or any(c.isspace() for c in key):
        raise ValueError("Check your secret apiKey field.")
    if mode == "reverse_search":
        cap = inp.get("maxSearchCredits")
        if not key or type(cap) is not int or not 1 <= cap <= 10:
            raise ValueError("Supply your own apiKey and a 1–10 credit run limit.")
        images = urls(inp.get("imageUrls"), cap)
        if any(key in url for url in images):
            raise ValueError("Use credential-free links.")
        for index, image in enumerate(images, start=1):
            data = await request(client, "/api/v1/api-service/search", key, data={"url": image})
            row = {"mode": mode, "index": index, "result": data, "auto_review": None}
            if inp.get("includeAutoReview") is True:
                matches = data["data"]
                if isinstance(matches, list) and matches:
                    try:
                        sources = [{"source_url": public_url(m["source_url"])} for m in matches[:35]
                                   if isinstance(m, dict) and isinstance(m.get("source_url"), str)
                                   and key not in m["source_url"] and m["source_url"] not in images]
                        if sources:
                            row["auto_review"] = await request(client, "/api/v1/search/auto-review", json={"depth": "brief", "matches": sources})
                    except Exception:
                        # A failed optional review must not cause a second paid search.
                        row["auto_review"] = {"status": "unavailable"}
            await emit(redact(row, key, set(images)))
        return
    if mode not in {"auto_review", "dmca_draft"}:
        raise ValueError("Unsupported mode.")
    sources = urls(inp.get("sourceUrls"), 40 if mode == "auto_review" else 30)
    if key and any(key in url for url in sources):
        raise ValueError("Use credential-free links.")
    if mode == "auto_review":
        data = await request(client, "/api/v1/search/auto-review",
                             json={"depth": "brief", "matches": [{"source_url": u} for u in sources]})
    else:
        reason = inp.get("dmcaReason", "copyright")
        if reason not in ("copyright", "privacy", "impersonation"):
            raise ValueError("Check the removal basis.")
        # Keep personal contact details out of both the request and Actor dataset.
        data = await request(client, "/api/v1/search/dmca-draft", json={"urls": sources, "reason": reason})
    await emit(redact({"mode": mode, "data": data}, key, set()))


async def main() -> None:
    async with Actor:
        try:
            inp = await Actor.get_input() or {}
            async with httpx.AsyncClient(timeout=40.0, follow_redirects=False, trust_env=False) as client:
                await process(inp, client, Actor.push_data)
        except Exception:
            # Provider and SDK errors may contain an input or private credential.
            Actor.exit_code = 1
            Actor.status_message = "Run stopped. Check permissions, inputs, credit limit and balance before retrying."


if __name__ == "__main__":
    asyncio.run(main())
