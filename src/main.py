"""Face Search AI Actor. No shared credential or configurable credential destination."""
from __future__ import annotations

import asyncio
import re
from typing import Any
from urllib.parse import parse_qsl, unquote, urlsplit

import httpx
from apify import Actor

ORIGIN = "https://api-v2.facesearchai.com"
SITE_URL = "https://www.facesearchai.com"
MAX_RESPONSE_BYTES = 2_000_000
MAX_SINGLE_CHECKOUT_CREDITS = 3_999_999
MIN_INITIAL_CREDITS = 100
BASE_UNIT_CENTS = 50
MCP_PRESET_QUANTITIES = [100, 250, 500, 1000, 2500, 5000]

_DNS_HOST_RE = re.compile(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
_PRIVATE_SUFFIXES = (".internal", ".local", ".localhost", ".lan", ".home", ".arpa", ".corp", ".localdomain")
_CREDENTIAL_PARAM_RE = re.compile(r"(?:token|signature|secret|password|auth|key|^sig$|^code$|session)", re.I)
_SAFE_CODE_RE = re.compile(r"^[A-Z0-9_]{1,64}$")
_CAMEL_BOUNDARY_RE = re.compile(r"([a-z0-9])([A-Z])")
_SECRET_KEY_RE = re.compile(
    r"(^|_)(api_?key|token|secret|password|authorization|stack|traceback|providers|session|"
    r"device_?code|base64|share_?id|credits|balance|requester|key_?id|result_?timestamp)(_|$)"
)
_PREVIEW_FIELDS = ("source_count", "platform_count", "unique_domain_count", "target_url_count")

_CREDIT_TIERS: tuple[dict[str, Any], ...] = (
    {"min": 1, "max": 249, "unit_cents": 50, "label": "Starter"},
    {"min": 250, "max": 999, "unit_cents": 40, "label": "Growth"},
    {"min": 1000, "max": 2499, "unit_cents": 32, "label": "Scale"},
    {"min": 2500, "max": 4999, "unit_cents": 28, "label": "High Volume"},
    {"min": 5000, "max": None, "unit_cents": 25, "label": "Volume 25c"},
)

_DMCA_PACKAGES: dict[str, dict[str, Any]] = {
    "global_optout_49": {
        "package_id": "global_optout_49",
        "name": "Multi-Platform Face-Search & Web Opt-Out Concierge",
        "short_name": "Multi-Platform Opt-Out",
        "total_price_usd": 49,
        "max_urls": 10,
        "review_url": f"{SITE_URL}/data-removal",
        "deliverables": [
            "Done-for-you multi-platform opt-out across external face-search engines (PimEyes, FaceCheck.ID, Lenso.ai, Search4faces, Yandex)",
            "Google and Bing image de-indexing submissions",
            "Personalized GDPR / DMCA filing packets",
        ],
    },
    "single_photo_filing": {
        "package_id": "single_photo_filing",
        "name": "Single-Photo Concierge Takedown Filing",
        "short_name": "Single-Photo Filing",
        "total_price_usd": 149,
        "max_urls": 1,
        "review_url": f"{SITE_URL}/dmca",
        "deliverables": [
            "Done-for-you DMCA / Privacy / Impersonation takedown filing with the external hosting website",
            "Upstream web host and CDN abuse escalation",
            "Google and Bing search de-indexing for 1 matched photo",
        ],
    },
    "full_sweep_199": {
        "package_id": "full_sweep_199",
        "name": "Full-Sweep DMCA Takedown + Multi-Platform Opt-Out (Up to 10 URLs)",
        "short_name": "Full-Sweep Priority Filing",
        "total_price_usd": 199,
        "max_urls": 10,
        "review_url": f"{SITE_URL}/dmca",
        "deliverables": [
            "Priority done-for-you DMCA / Privacy takedown filing across up to 10 external source URLs",
            "Upstream web host and CDN abuse escalation",
            "Google and Bing search de-indexing plus multi-platform face-search opt-out packets with email confirmations",
        ],
    },
}


class UpstreamServiceError(RuntimeError):
    """Sanitized, charge-aware upstream error that never leaks secrets or raw payloads."""

    def __init__(self, code: str, message: str, *, http_status: int | None = None):
        super().__init__(message)
        self.code = code
        self.http_status = http_status


def _safe_error_code(value: Any) -> str | None:
    return value if isinstance(value, str) and _SAFE_CODE_RE.fullmatch(value) else None


def _normalize_key(key: str) -> str:
    return _CAMEL_BOUNDARY_RE.sub(r"\1_\2", key).replace("-", "_").lower()


def public_url(raw: Any) -> str:
    if not isinstance(raw, str) or not raw or len(raw) > 2048 or re.search(r"[\s\\\x00-\x1f\x7f]", raw):
        raise ValueError("Use a public HTTPS link.")
    u = urlsplit(raw)
    try:
        port = u.port
    except ValueError as exc:
        raise ValueError("Use a public HTTPS link without credentials.") from exc
    host = (u.hostname or "").rstrip(".").lower()
    if (
        u.scheme != "https"
        or len(host) > 253
        or not _DNS_HOST_RE.fullmatch(host)
        or host.endswith(_PRIVATE_SUFFIXES)
        or u.username is not None
        or u.password is not None
        or port not in (443, None)
        or u.fragment
    ):
        raise ValueError("Use a public HTTPS link without credentials.")
    query_keys: list[str] = [k for k, _ in parse_qsl(u.query, keep_blank_values=True)]
    if u.query:
        for segment in u.query.split("&"):
            cur = segment.split("=", 1)[0]
            query_keys.append(cur)
            for _ in range(3):
                nxt = unquote(cur)
                if nxt == cur:
                    break
                cur = nxt
                query_keys.append(cur)
    if any(_CREDENTIAL_PARAM_RE.search(k) for k in query_keys):
        raise ValueError("Use a public HTTPS link without credentials.")
    return raw


def canonical_url(raw: str) -> str:
    u = urlsplit(raw)
    host = (u.hostname or "").rstrip(".").lower()
    path = u.path or "/"
    query = f"?{u.query}" if u.query else ""
    return f"https://{host}{path}{query}"


def redact(value: Any, key: str, submitted: set[str]) -> Any:
    hidden = set(submitted)
    for item in list(hidden):
        try:
            hidden.add(canonical_url(item))
        except Exception:
            pass
    if isinstance(value, dict):
        return {
            k: redact(v, key, hidden)
            for k, v in value.items()
            if not _SECRET_KEY_RE.search(_normalize_key(str(k))) and not (key and key in str(k))
        }
    if isinstance(value, list):
        return [redact(v, key, hidden) for v in value]
    if isinstance(value, str):
        if key and key in value:
            return "[redacted]"
        if any(url in value for url in hidden):
            return "[input omitted]"
    return value


def urls(value: Any, maximum: int) -> list[str]:
    if not isinstance(value, list) or not 1 <= len(value) <= maximum:
        raise ValueError("Check the URL count and approved limit.")
    clean = [public_url(v) for v in value]
    canonical = [canonical_url(v) for v in clean]
    if len(set(canonical)) != len(clean):
        raise ValueError("Remove duplicate URLs.")
    return clean


def quote_b2b(
    *,
    product: str = "api_credits",
    credits: Any = None,
    package_id: Any = None,
) -> dict[str, Any]:
    """Generate a deterministic, zero-charge USD quote and Stripe/hosted-MCP/x402 checkout bridge."""
    if product not in ("api_credits", "dmca_concierge"):
        raise ValueError("Set quoteProduct to api_credits or dmca_concierge.")

    if product == "api_credits":
        qty = MIN_INITIAL_CREDITS if credits is None else credits
        if type(qty) is not int or not 1 <= qty <= MAX_SINGLE_CHECKOUT_CREDITS:
            raise ValueError(f"Set quoteCredits to an integer between 1 and {MAX_SINGLE_CHECKOUT_CREDITS}.")
        tier = next(
            (t for t in _CREDIT_TIERS if qty >= t["min"] and (t["max"] is None or qty <= t["max"])),
            _CREDIT_TIERS[-1],
        )
        unit_cents = int(tier["unit_cents"])
        total_cents = unit_cents * qty
        savings_pct = max(0, round((1.0 - (unit_cents / BASE_UNIT_CENTS)) * 100))
        review_url = f"{SITE_URL}/api-keys?credits={qty}"
        return {
            "product": "api_credits",
            "credits": qty,
            "currency": "USD",
            "tier_label": tier["label"],
            "unit_price_usd": unit_cents / 100.0,
            "total_price_usd": total_cents / 100.0,
            "savings_percent": savings_pct,
            "minimum_initial_credits": MIN_INITIAL_CREDITS,
            "requires_existing_api_access_below_100": qty < MIN_INITIAL_CREDITS,
            "auto_renews": False,
            "charged": False,
            "payment_required": True,
            "credits_never_expire": True,
            "review_url": review_url,
            "api_access_url": f"{SITE_URL}/api-access",
            "monthly_plans": [
                {"plan_id": "api_plan", "name": "API Starter", "monthly_price_usd": 50, "monthly_credits": 100},
                {"plan_id": "api_scale_plan", "name": "API Scale + Founder Call", "monthly_price_usd": 500, "monthly_credits": 2000},
            ],
            "payment_rails": {
                "stripe_checkout": {
                    "status": "live",
                    "mode": "one_time_payment",
                    "review_url": review_url,
                    "note": "Review quantity and USD total before paying. Opening review_url cannot charge you.",
                },
                "hosted_mcp": {
                    "status": "live",
                    "endpoint": f"{SITE_URL}/api/mcp",
                    "tool": "prepare_checkout",
                    "preset_quantities": list(MCP_PRESET_QUANTITIES),
                    "direct_preset_match": qty in MCP_PRESET_QUANTITIES,
                },
                "x402": {
                    "status": "planned",
                    "protocol": "HTTP 402 / Base USDC",
                    "endpoint": None,
                    "note": "x402 per-request machine payments are not yet live on api-v2.facesearchai.com. Use prepaid API credit packs via Stripe Checkout today.",
                },
            },
            "instructions": (
                "Existing API customers can top up from 1 credit ($0.50). First-time API purchases start at 100 credits ($50.00). "
                "Review the total at review_url before paying."
                if qty < MIN_INITIAL_CREDITS
                else "Review the quantity and total at review_url, then choose whether to pay. One successful API search uses one credit."
            ),
        }

    pkg_key = "global_optout_49" if package_id is None else package_id
    if not isinstance(pkg_key, str) or pkg_key not in _DMCA_PACKAGES:
        raise ValueError("Set dmcaPackageId to global_optout_49, single_photo_filing, or full_sweep_199.")
    pkg = _DMCA_PACKAGES[pkg_key]
    return {
        "product": "dmca_concierge",
        "package_id": pkg["package_id"],
        "name": pkg["name"],
        "short_name": pkg["short_name"],
        "currency": "USD",
        "total_price_usd": pkg["total_price_usd"],
        "max_urls": pkg["max_urls"],
        "auto_renews": False,
        "charged": False,
        "payment_required": True,
        "notice_filed": False,
        "guest_checkout_supported": True,
        "review_url": pkg["review_url"],
        "free_self_serve_url": f"{SITE_URL}/data-removal",
        "deliverables": list(pkg["deliverables"]),
        "payment_rails": {
            "stripe_checkout": {
                "status": "live",
                "mode": "one_time_guest_checkout",
                "review_url": pkg["review_url"],
                "note": "Guest Stripe Checkout is supported with zero account creation required. No notice is filed until submitted and paid.",
            },
            "hosted_mcp": {
                "status": "live",
                "endpoint": f"{SITE_URL}/api/mcp",
                "tool": "get_pricing_and_plans",
            },
            "x402": {
                "status": "planned",
                "protocol": "HTTP 402 / Base USDC",
                "endpoint": None,
                "note": "DMCA Concierge requires legal accuracy/perjury attestations and settles via Stripe Checkout.",
            },
        },
        "instructions": "Removing your photo from Face Search AI own index is always free at free_self_serve_url. Open review_url to review scope and start optional done-for-you filing.",
    }


def _classify_http_error(status: int, code: str | None) -> UpstreamServiceError:
    if 300 <= status < 400:
        return UpstreamServiceError(
            "REDIRECT_BLOCKED",
            "Unexpected redirect rejected (REDIRECT_BLOCKED). Requests are pinned to the official Face Search AI API origin.",
            http_status=status,
        )
    if status == 401:
        c = code or "UNAUTHORIZED"
        return UpstreamServiceError(c, f"Authentication failed ({c}). No credit was charged. Verify apiKey at {SITE_URL}/api-access.", http_status=status)
    if status == 402:
        c = code or "INSUFFICIENT_CREDITS"
        return UpstreamServiceError(c, f"Insufficient API credits ({c}). No credit was charged. Top up at {SITE_URL}/api-keys.", http_status=status)
    if status == 403:
        c = code or "FORBIDDEN"
        return UpstreamServiceError(c, f"API access blocked ({c}). No credit was charged. Verify account status at {SITE_URL}/api-access.", http_status=status)
    if status == 400:
        c = code or "BAD_REQUEST"
        return UpstreamServiceError(c, f"Upstream rejected input ({c}). No credit was charged because input is validated before deduction.", http_status=status)
    if status == 422:
        c = code or "UNPROCESSABLE_ENTITY"
        return UpstreamServiceError(c, f"Search returned no usable face match ({c}). The API refunds credits on explicit 422 search failures; check your balance before retrying.", http_status=status)
    if status == 429:
        c = code or "RATE_LIMIT_EXCEEDED"
        return UpstreamServiceError(c, f"Rate limit exceeded ({c}). No credit was charged. Wait before retrying.", http_status=status)
    if status >= 500:
        c = code or "UPSTREAM_ERROR"
        return UpstreamServiceError(c, f"Upstream service error ({c}, HTTP {status}). Explicit provider failures are refunded by the API, but check your balance before retrying.", http_status=status)
    c = code or "UPSTREAM_ERROR"
    return UpstreamServiceError(c, f"Service did not return a usable response ({c}). Check your balance before retrying.", http_status=status)


def _extract_error_code(response: httpx.Response) -> str | None:
    try:
        body = response.json()
    except Exception:
        return None
    if not isinstance(body, dict):
        return None
    payload = body.get("detail") if isinstance(body.get("detail"), dict) else body
    return _safe_error_code(payload.get("error_code"))


async def request(client, path: str, key: str = "", **payload) -> dict[str, Any]:
    paid = path.endswith("/search")
    headers = {"X-API-Key": key} if key else {}
    try:
        response = await client.post(ORIGIN + path, headers=headers, follow_redirects=False, **payload)
    except (httpx.TimeoutException, httpx.RequestError) as exc:
        if paid:
            raise UpstreamServiceError(
                "DELIVERY_UNKNOWN_CHECK_CREDITS",
                "Request timed out or failed in transit (DELIVERY_UNKNOWN_CHECK_CREDITS). A credit may have been spent; check your balance before retrying.",
            ) from exc
        raise UpstreamServiceError(
            "NETWORK_ERROR",
            "Preview request timed out or failed in transit (NETWORK_ERROR). No API credit was charged.",
        ) from exc

    if 300 <= response.status_code < 400:
        raise _classify_http_error(response.status_code, None)
    if len(response.content) > MAX_RESPONSE_BYTES:
        raise UpstreamServiceError(
            "RESPONSE_TOO_LARGE",
            "Upstream response exceeded the 2 MB safety limit (RESPONSE_TOO_LARGE). Check your balance before retrying.",
            http_status=response.status_code,
        )
    if not 200 <= response.status_code < 300:
        raise _classify_http_error(response.status_code, _extract_error_code(response))

    try:
        body = response.json()
    except Exception as exc:
        raise UpstreamServiceError(
            "INVALID_RESPONSE",
            "Upstream returned invalid JSON (INVALID_RESPONSE). Check your balance before retrying.",
            http_status=response.status_code,
        ) from exc

    if not isinstance(body, dict):
        raise UpstreamServiceError(
            "INVALID_RESPONSE",
            "Missing result payload (INVALID_RESPONSE).",
            http_status=response.status_code,
        )
    detail = body.get("detail") if isinstance(body.get("detail"), dict) else body
    if detail.get("status") == "error" or detail.get("error_code"):
        code = _safe_error_code(detail.get("error_code")) or "SERVICE_ERROR"
        raise UpstreamServiceError(
            code,
            f"Upstream returned an error payload ({code}). Check your balance before retrying.",
            http_status=response.status_code,
        )
    if paid:
        items = body.get("data") if isinstance(body.get("data"), list) else body.get("results")
        if body.get("status") != "success" or not isinstance(items, list):
            raise UpstreamServiceError(
                "INVALID_RESPONSE",
                "Missing search result list (INVALID_RESPONSE).",
                http_status=response.status_code,
            )
        return {"status": "success", "data": items}
    # Free previews never include enrichment data, vendor information or contacts.
    return {"preview": True, **{k: body[k] for k in _PREVIEW_FIELDS if type(body.get(k)) is int}}


def _extract_safe_review_sources(matches: list[Any], key: str, submitted_images: list[str]) -> list[dict[str, str]]:
    excluded = {canonical_url(u) for u in submitted_images}
    seen: set[str] = set()
    sources: list[dict[str, str]] = []
    for item in matches:
        if len(sources) >= 35:
            break
        if not isinstance(item, dict):
            continue
        raw = item.get("source_url") or item.get("url")
        if not isinstance(raw, str) or (key and key in raw):
            continue
        try:
            clean = public_url(raw)
        except ValueError:
            continue
        canon = canonical_url(clean)
        if canon in excluded or canon in seen:
            continue
        seen.add(canon)
        sources.append({"source_url": clean})
    return sources


async def process(inp: dict, client, emit) -> None:
    if not isinstance(inp, dict):
        raise ValueError("Input must be an object.")
    if inp.get("apiBaseUrl", ORIGIN) != ORIGIN or "requesterEmail" in inp or "requesterName" in inp:
        raise ValueError("Use only the official API.")
    mode = inp.get("mode")
    if mode == "b2b_quote":
        raw_product = inp.get("quoteProduct")
        quote = quote_b2b(
            product="api_credits" if raw_product is None else raw_product,
            credits=inp.get("quoteCredits"),
            package_id=inp.get("dmcaPackageId"),
        )
        await emit({"mode": "b2b_quote", "data": quote})
        return

    if inp.get("confirmShare") is not True:
        raise ValueError("Set confirmShare=true to approve data sharing.")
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
                        sources = _extract_safe_review_sources(matches, key, images)
                        if sources:
                            row["auto_review"] = await request(
                                client,
                                "/api/v1/search/auto-review",
                                json={"depth": "brief", "matches": sources},
                            )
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
        data = await request(
            client,
            "/api/v1/search/auto-review",
            json={"depth": "brief", "matches": [{"source_url": u} for u in sources]},
        )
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
        except UpstreamServiceError as exc:
            Actor.exit_code = 1
            Actor.status_message = f"Run stopped ({exc.code}). Check inputs, credit limit, and balance before retrying."
        except Exception:
            # Provider and SDK errors may contain an input or private credential.
            Actor.exit_code = 1
            Actor.status_message = "Run stopped. Check permissions, inputs, credit limit and balance before retrying."


if __name__ == "__main__":
    asyncio.run(main())
