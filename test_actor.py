import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import httpx

from src.main import (
    ORIGIN,
    SITE_URL,
    UpstreamServiceError,
    canonical_url,
    process,
    public_url,
    quote_b2b,
    redact,
)

REPO_ROOT = Path(__file__).resolve().parent


class TestActor(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.url = "https://example.org/photo.jpg"
        self.key = "test-private-value"
        self.params = dict(
            mode="reverse_search",
            apiKey=self.key,
            maxSearchCredits=1,
            imageUrls=[self.url],
            confirmShare=True,
        )
        self.rows, self.calls = [], []

    async def run_actor(self, patch_fields, *, status=200, payload=None, handler=None):
        async def emit(row):
            self.rows.append(row)

        default_payload = {
            "status": "success",
            "data": [
                {
                    "source_url": "https://example.org/match",
                    "key": self.key,
                    "apiKey": self.key,
                    "x_api_key": self.key,
                    "accessToken": "tok-private",
                    "source": self.url,
                    "image_base64": "private",
                    "imageBase64": "private-camel",
                    "requesterEmail": "owner@example.org",
                }
            ],
            "platform_count": 2,
            "credit_balance": 540,
            "creditBalance": 540,
            "remaining_credits": 540,
            "remainingCredits": 540,
            "share_id": "internal",
            "shareId": "internal-camel",
            "keyId": 42,
            "resultTimestamp": 1730000000,
            "contacts": {"db_providers_configured": ["private"], "dbProvidersConfigured": ["private"]},
        }

        def stub(request):
            self.calls.append(request)
            if handler is not None:
                return handler(request)
            return httpx.Response(
                status,
                headers={"Location": "https://other.example/"},
                json=default_payload if payload is None else payload,
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(stub), follow_redirects=True) as client:
            await process({**self.params, **patch_fields}, client, emit)

    async def test_apify_schema_files_are_valid_and_aligned(self):
        actor_cfg = json.loads((REPO_ROOT / ".actor" / "actor.json").read_text(encoding="utf-8"))
        input_schema = json.loads((REPO_ROOT / ".actor" / "input_schema.json").read_text(encoding="utf-8"))
        output_schema = json.loads((REPO_ROOT / ".actor" / "output_schema.json").read_text(encoding="utf-8"))

        self.assertEqual(actor_cfg["actorSpecification"], 1)
        self.assertLessEqual(len(actor_cfg["title"]), 100)
        self.assertLessEqual(len(actor_cfg["description"]), 300)
        self.assertEqual(output_schema["actorOutputSchemaVersion"], 1)

        props = input_schema["properties"]
        self.assertEqual(props["mode"]["enum"], ["reverse_search", "auto_review", "dmca_draft", "b2b_quote"])
        self.assertEqual(len(props["mode"]["enum"]), len(props["mode"]["enumTitles"]))
        self.assertTrue(props["apiKey"]["isSecret"])
        self.assertEqual(props["maxSearchCredits"]["default"], 0)
        self.assertEqual(props["maxSearchCredits"]["maximum"], 10)
        self.assertEqual(props["confirmShare"]["default"], False)

        # Every non-boolean property in Apify input_schema.json must specify a title, description, and editor.
        for name, spec in props.items():
            self.assertIn("title", spec, name)
            self.assertIn("description", spec, name)
            if spec["type"] != "boolean":
                self.assertIn("editor", spec, name)

        # Build the exact default payload Apify Console submits and ensure b2b_quote runs cleanly with it.
        console_defaults = {k: v["default"] for k, v in props.items() if "default" in v}
        await self.run_actor({**console_defaults, "mode": "b2b_quote"})
        self.assertEqual(len(self.calls), 0)
        self.assertEqual(len(self.rows), 1)
        self.assertEqual(self.rows[0]["data"]["total_price_usd"], 50.0)

    async def test_input_validation_precedes_any_request(self):
        invalid_changes = [
            {"apiBaseUrl": "https://other.example"},
            {"requesterEmail": "user@example.org"},
            {"requesterName": "Jane Doe"},
            {"apiKey": ""},
            {"apiKey": "has space"},
            {"apiKey": "x" * 513},
            {"confirmShare": False},
            {"confirmShare": "true"},
            {"maxSearchCredits": 0},
            {"maxSearchCredits": 11},
            {"maxSearchCredits": True},
            {"maxSearchCredits": 1.5},
            {"imageUrls": []},
            {"imageUrls": [self.url, self.url + "b"]},
            {"maxSearchCredits": 2, "imageUrls": [self.url, self.url]},
            {"maxSearchCredits": 2, "imageUrls": [self.url, "https://EXAMPLE.ORG/photo.jpg"]},
            {"imageUrls": ["http://example.org/photo.jpg"]},
            {"imageUrls": ["https://127.0.0.1/"]},
            {"imageUrls": ["https://10.0.0.1/photo.jpg"]},
            {"imageUrls": ["https://169.254.169.254/latest/meta-data/"]},
            {"imageUrls": ["https://[::1]/photo.jpg"]},
            {"imageUrls": ["https://localhost/photo.jpg"]},
            {"imageUrls": ["https://printer.local/photo.jpg"]},
            {"imageUrls": ["https://svc.internal/photo.jpg"]},
            {"imageUrls": ["https://bad..example.org/photo.jpg"]},
            {"imageUrls": ["https://-bad.example.org/photo.jpg"]},
            {"imageUrls": ["https://example.org:8443/photo.jpg"]},
            {"imageUrls": ["https://example.org:abc/photo.jpg"]},
            {"imageUrls": ["https://example.org/photo.jpg#frag"]},
            {"imageUrls": [self.url + "?token=test"]},
            {"imageUrls": [self.url + "?token"]},
            {"imageUrls": [self.url + "?sig=abc"]},
            {"imageUrls": [self.url + "?%2574oken=double"]},
            {"imageUrls": ["https://example.org/a\x00.jpg"]},
            {"imageUrls": ["https://user:password@example.org/"]},
            {"imageUrls": ["https://example.org/" + self.key + ".jpg"]},
            {"mode": "unsupported_mode"},
            {"mode": "dmca_draft", "sourceUrls": [self.url], "dmcaReason": "trademark"},
            {"mode": "dmca_draft", "sourceUrls": [f"https://example.org/{i}.jpg" for i in range(31)]},
            {"mode": "auto_review", "sourceUrls": [f"https://example.org/{i}.jpg" for i in range(41)]},
            {"mode": "b2b_quote", "quoteProduct": "invalid"},
            {"mode": "b2b_quote", "quoteProduct": "api_credits", "quoteCredits": 0},
            {"mode": "b2b_quote", "quoteProduct": "api_credits", "quoteCredits": True},
            {"mode": "b2b_quote", "quoteProduct": "api_credits", "quoteCredits": 4_000_000},
            {"mode": "b2b_quote", "quoteProduct": "dmca_concierge", "dmcaPackageId": "invalid"},
        ]
        with patch.dict(os.environ, {"FACESEARCH_API_KEY": self.key}):
            for change in invalid_changes:
                with self.assertRaises(ValueError, msg=f"Expected ValueError for {change}"):
                    await self.run_actor(change)
        self.assertEqual(self.calls, [])

    async def test_redirect_never_followed_and_errors_never_published(self):
        for status in (307, 400, 401, 402, 403, 422, 429, 502):
            with self.assertRaises(RuntimeError) as ctx:
                await self.run_actor({}, status=status, payload={"detail": {"error_code": "TEST_CODE", "message": self.key}})
            self.assertNotIn(self.key, str(ctx.exception))
        self.assertEqual(len(self.calls), 8)
        self.assertEqual(self.rows, [])

    async def test_charge_aware_error_codes_and_transport_failures(self):
        cases = [
            (401, {"detail": {"error_code": "INVALID_API_KEY"}}, "INVALID_API_KEY", "No credit was charged"),
            (402, {"detail": {"error_code": "INSUFFICIENT_CREDITS"}}, "INSUFFICIENT_CREDITS", f"{SITE_URL}/api-keys"),
            (403, {"detail": {"error_code": "EMAIL_NOT_VERIFIED"}}, "EMAIL_NOT_VERIFIED", "No credit was charged"),
            (422, {"detail": {"error_code": "NO_FACE_DETECTED"}}, "NO_FACE_DETECTED", "refunds credits"),
            (429, {"detail": {"error_code": "RATE_LIMIT_EXCEEDED"}}, "RATE_LIMIT_EXCEEDED", "No credit was charged"),
            (502, {"detail": {"error_code": "SEARCH_ERROR"}}, "SEARCH_ERROR", "refunded"),
            (200, {"status": "error", "error_code": "SEARCH_ERROR"}, "SEARCH_ERROR", "error payload"),
        ]
        for status, body, expected_code, expected_phrase in cases:
            with self.assertRaises(UpstreamServiceError) as ctx:
                await self.run_actor({}, status=status, payload=body)
            self.assertEqual(ctx.exception.code, expected_code)
            self.assertIn(expected_phrase, str(ctx.exception))

        # Timeout on paid search warns DELIVERY_UNKNOWN_CHECK_CREDITS
        def raise_timeout(_req):
            raise httpx.ReadTimeout(f"timeout {self.key}")

        with self.assertRaises(UpstreamServiceError) as ctx:
            await self.run_actor({}, handler=raise_timeout)
        self.assertEqual(ctx.exception.code, "DELIVERY_UNKNOWN_CHECK_CREDITS")
        self.assertNotIn(self.key, str(ctx.exception))

        # Timeout on free preview reports NETWORK_ERROR and no credit charged
        with self.assertRaises(UpstreamServiceError) as ctx:
            await self.run_actor({"mode": "auto_review", "sourceUrls": [self.url]}, handler=raise_timeout)
        self.assertEqual(ctx.exception.code, "NETWORK_ERROR")
        self.assertIn("No API credit was charged", str(ctx.exception))

        # Oversized body > 2MB and invalid JSON
        with self.assertRaises(UpstreamServiceError) as ctx:
            await self.run_actor({}, handler=lambda _r: httpx.Response(200, content=b"x" * 2_000_010))
        self.assertEqual(ctx.exception.code, "RESPONSE_TOO_LARGE")

        with self.assertRaises(UpstreamServiceError) as ctx:
            await self.run_actor({}, handler=lambda _r: httpx.Response(200, text=f"<html>{self.key}</html>"))
        self.assertEqual(ctx.exception.code, "INVALID_RESPONSE")
        self.assertNotIn(self.key, str(ctx.exception))
        self.assertEqual(self.rows, [])

    async def test_search_secret_scoped_to_official_api_and_outputs_redacted(self):
        await self.run_actor({"includeAutoReview": True})
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(str(self.calls[0].url), f"{ORIGIN}/api/v1/api-service/search")
        self.assertEqual(self.calls[0].headers["X-API-Key"], self.key)
        self.assertNotIn("X-API-Key", self.calls[1].headers)
        self.assertEqual(self.rows[0]["auto_review"], {"platform_count": 2, "preview": True})
        dumped = json.dumps(self.rows)
        for secret in (
            self.url,
            self.key,
            "private",
            "tok-private",
            "owner@example.org",
            "credit_balance",
            "creditBalance",
            "remaining_credits",
            "remainingCredits",
            "share_id",
            "shareId",
            "keyId",
            "resultTimestamp",
            "providers",
            "Providers",
        ):
            self.assertNotIn(secret, dumped)

    async def test_reverse_search_normalizes_results_key_and_resilient_auto_review_filtering(self):
        def mixed_handler(req):
            if req.url.path.endswith("/search"):
                return httpx.Response(
                    200,
                    json={
                        "status": "success",
                        "results": [
                            {"source_url": "http://insecure.example/skip"},
                            {"source_url": "https://example.org/skip?token=secret"},
                            {"source_url": self.url},
                            {"url": "https://good.example/profile-1"},
                            {"source_url": "https://GOOD.EXAMPLE/profile-1"},
                            {"source_url": "https://good.example/profile-2"},
                        ],
                    },
                )
            body = json.loads(req.content.decode("utf-8"))
            self.assertEqual(
                body["matches"],
                [
                    {"source_url": "https://good.example/profile-1"},
                    {"source_url": "https://good.example/profile-2"},
                ],
            )
            return httpx.Response(200, json={"source_count": 2, "unique_domain_count": 1, "platform_count": 1})

        await self.run_actor({"includeAutoReview": True}, handler=mixed_handler)
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(
            self.rows[0]["auto_review"],
            {"preview": True, "source_count": 2, "unique_domain_count": 1, "platform_count": 1},
        )

    async def test_optional_auto_review_failure_does_not_retry_paid_search(self):
        def review_fails(req):
            if req.url.path.endswith("/search"):
                return httpx.Response(200, json={"status": "success", "data": [{"source_url": "https://good.example/p"}]})
            return httpx.Response(503, json={"detail": {"error_code": "OVERLOADED"}})

        await self.run_actor({"includeAutoReview": True}, handler=review_fails)
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(len(self.rows), 1)
        self.assertEqual(self.rows[0]["auto_review"], {"status": "unavailable"})

    async def test_preview_uses_no_secret(self):
        for mode in ("dmca_draft", "auto_review"):
            await self.run_actor({"mode": mode, "sourceUrls": [self.url]})
        self.assertEqual(len(self.calls), 2)
        for call in self.calls:
            self.assertNotIn("X-API-Key", call.headers)
        self.assertNotIn("private", json.dumps(self.rows))

    async def test_batch_limit_partial_failure_and_manual_review_default(self):
        await self.run_actor({"maxSearchCredits": 2, "imageUrls": [self.url, self.url + "b"]})
        self.assertEqual([r["index"] for r in self.rows], [1, 2])
        self.assertEqual(len(self.calls), 2)
        self.assertTrue(all(r["auto_review"] is None for r in self.rows))

        # Partial batch failure: row 1 emitted cleanly, row 2 fails without retrying row 1 or pushing an error row.
        self.rows, self.calls = [], []

        def fail_second(_req):
            if len(self.calls) == 1:
                return httpx.Response(200, json={"status": "success", "data": [{"source_url": "https://example.org/ok"}]})
            return httpx.Response(422, json={"detail": {"error_code": "NO_FACE_DETECTED"}})

        with self.assertRaises(UpstreamServiceError) as ctx:
            await self.run_actor({"maxSearchCredits": 2, "imageUrls": [self.url, self.url + "b"]}, handler=fail_second)
        self.assertEqual(ctx.exception.code, "NO_FACE_DETECTED")
        self.assertEqual(len(self.calls), 2)
        self.assertEqual([r["index"] for r in self.rows], [1])

    async def test_b2b_quote_mode_covers_api_packs_and_dmca_concierge_without_network(self):
        # Works even when confirmShare is False and apiKey is absent
        base = {"mode": "b2b_quote", "confirmShare": False, "apiKey": ""}

        for qty, unit_usd, total_usd, savings in [
            (1, 0.5, 0.5, 0),
            (100, 0.5, 50.0, 0),
            (250, 0.4, 100.0, 20),
            (500, 0.4, 200.0, 20),
            (1000, 0.32, 320.0, 36),
            (2500, 0.28, 700.0, 44),
            (5000, 0.25, 1250.0, 50),
        ]:
            self.rows = []
            await self.run_actor({**base, "quoteProduct": "api_credits", "quoteCredits": qty})
            self.assertEqual(len(self.rows), 1)
            q = self.rows[0]["data"]
            self.assertEqual(q["credits"], qty)
            self.assertEqual(q["unit_price_usd"], unit_usd)
            self.assertEqual(q["total_price_usd"], total_usd)
            self.assertEqual(q["savings_percent"], savings)
            self.assertFalse(q["charged"])
            self.assertEqual(q["review_url"], f"{SITE_URL}/api-keys?credits={qty}")
            self.assertEqual(q["payment_rails"]["stripe_checkout"]["status"], "live")
            self.assertEqual(q["payment_rails"]["x402"]["status"], "planned")

        for pkg_id, price_usd, review_path in [
            ("global_optout_49", 49, "/data-removal"),
            ("single_photo_filing", 149, "/dmca"),
            ("full_sweep_199", 199, "/dmca"),
        ]:
            self.rows = []
            await self.run_actor({**base, "quoteProduct": "dmca_concierge", "dmcaPackageId": pkg_id})
            q = self.rows[0]["data"]
            self.assertEqual(q["package_id"], pkg_id)
            self.assertEqual(q["total_price_usd"], price_usd)
            self.assertFalse(q["charged"])
            self.assertFalse(q["notice_filed"])
            self.assertTrue(q["guest_checkout_supported"])
            self.assertEqual(q["review_url"], f"{SITE_URL}{review_path}")
            self.assertEqual(q["free_self_serve_url"], f"{SITE_URL}/data-removal")

        self.assertEqual(self.calls, [])

    def test_helper_functions_direct(self):
        self.assertEqual(public_url("https://example.org:443/a.jpg?w=500"), "https://example.org:443/a.jpg?w=500")
        self.assertEqual(canonical_url("https://EXAMPLE.ORG/Photo.jpg"), "https://example.org/Photo.jpg")
        self.assertEqual(quote_b2b(product="api_credits", credits=500)["total_price_usd"], 200.0)
        cleaned = redact({"apiKey": "sec", "creditBalance": 9, "ok": "val"}, "sec", {"https://example.org/in.jpg"})
        self.assertEqual(cleaned, {"ok": "val"})

    async def test_main_entrypoint_sanitizes_status_message_on_failure(self):
        import src.main as actor_mod

        class FakeActor:
            def __init__(self, inp):
                self._inp = inp
                self.exit_code = 0
                self.status_message = ""
                self.pushed = []

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def get_input(self):
                return self._inp

            async def push_data(self, row):
                self.pushed.append(row)

        # Case 1: clean b2b_quote via main() succeeds with exit_code 0
        fake_ok = FakeActor({"mode": "b2b_quote", "quoteProduct": "dmca_concierge", "dmcaPackageId": "global_optout_49"})
        with patch.object(actor_mod, "Actor", fake_ok):
            await actor_mod.main()
        self.assertEqual(fake_ok.exit_code, 0)
        self.assertEqual(len(fake_ok.pushed), 1)
        self.assertEqual(fake_ok.pushed[0]["data"]["total_price_usd"], 49)

        # Case 2: UpstreamServiceError surfaces safe code only, never secrets
        fake_err = FakeActor(self.params)

        async def fail_upstream(_inp, _client, _emit):
            raise UpstreamServiceError("INSUFFICIENT_CREDITS", f"hidden {self.key}", http_status=402)

        with patch.object(actor_mod, "Actor", fake_err), patch.object(actor_mod, "process", fail_upstream):
            await actor_mod.main()
        self.assertEqual(fake_err.exit_code, 1)
        self.assertIn("INSUFFICIENT_CREDITS", fake_err.status_message)
        self.assertNotIn(self.key, fake_err.status_message)

        # Case 3: unexpected exception never leaks secret or raw error message
        fake_unexpected = FakeActor(self.params)

        async def fail_unexpected(_inp, _client, _emit):
            raise RuntimeError(f"boom {self.key} {self.url}")

        with patch.object(actor_mod, "Actor", fake_unexpected), patch.object(actor_mod, "process", fail_unexpected):
            await actor_mod.main()
        self.assertEqual(fake_unexpected.exit_code, 1)
        self.assertNotIn(self.key, fake_unexpected.status_message)
        self.assertNotIn(self.url, fake_unexpected.status_message)


if __name__ == "__main__":
    unittest.main()
