import json
import os
import unittest
from unittest.mock import patch

import httpx

from src.main import process


class TestActor(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.url = 'https://example.org/photo.jpg'
        self.key = 'test-private-value'
        self.params = dict(mode='reverse_search', apiKey=self.key, maxSearchCredits=1,
                           imageUrls=[self.url], confirmShare=True)
        self.rows, self.calls = [], []

    async def run_actor(self, patch_fields, status=200):
        async def emit(row):
            self.rows.append(row)

        def stub(request):
            self.calls.append(request)
            return httpx.Response(status, headers={'Location': 'https://other.example/'}, json={
                'status': 'success', 'data': [{'source_url': 'https://example.org/match', 'key': self.key,
                                              'source': self.url, 'image_base64': 'private'}],
                'platform_count': 2, 'credit_balance': 540, 'share_id': 'internal',
                'contacts': {'db_providers_configured': ['private']},
            })

        async with httpx.AsyncClient(transport=httpx.MockTransport(stub), follow_redirects=True) as client:
            await process({**self.params, **patch_fields}, client, emit)

    async def test_input_validation_precedes_any_request(self):
        with patch.dict(os.environ, {'FACESEARCH_API_KEY': self.key}):
            for change in [{'apiBaseUrl': 'https://other.example'}, {'apiKey': ''}, {'confirmShare': 'true'},
                           {'maxSearchCredits': 0}, {'maxSearchCredits': 11}, {'maxSearchCredits': True},
                           {'imageUrls': [self.url, self.url + 'b']},
                           {'maxSearchCredits': 2, 'imageUrls': [self.url, self.url]},
                           {'imageUrls': ['https://127.0.0.1/']}, {'imageUrls': [self.url + '?token=test']},
                           {'imageUrls': ['https://user:password@example.org/']}]:
                with self.assertRaises(ValueError):
                    await self.run_actor(change)
        self.assertEqual(self.calls, [])

    async def test_redirect_never_followed_and_errors_never_published(self):
        for status in (307, 401, 502):
            with self.assertRaises(RuntimeError):
                await self.run_actor({}, status)
        self.assertEqual(len(self.calls), 3)
        self.assertEqual(self.rows, [])

    async def test_search_secret_scoped_to_official_api_and_outputs_redacted(self):
        await self.run_actor({'includeAutoReview': True})
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(str(self.calls[0].url), 'https://api-v2.facesearchai.com/api/v1/api-service/search')
        self.assertEqual(self.calls[0].headers['X-API-Key'], self.key)
        self.assertNotIn('X-API-Key', self.calls[1].headers)
        self.assertEqual(self.rows[0]['auto_review'], {'platform_count': 2, 'preview': True})
        for secret in (self.url, self.key, 'private', 'credit_balance', 'share_id', 'providers'):
            self.assertNotIn(secret, json.dumps(self.rows))

    async def test_preview_uses_no_secret(self):
        for mode in ['dmca_draft', 'auto_review']:
            await self.run_actor({'mode': mode, 'sourceUrls': [self.url]})
        self.assertEqual(len(self.calls), 2)
        for call in self.calls:
            self.assertNotIn('X-API-Key', call.headers)
        self.assertNotIn('private', json.dumps(self.rows))

    async def test_batch_limit_and_manual_review_default(self):
        await self.run_actor({'maxSearchCredits': 2, 'imageUrls': [self.url, self.url + 'b']})
        self.assertEqual([r['index'] for r in self.rows], [1, 2])
        self.assertEqual(len(self.calls), 2)
        self.assertTrue(all(r['auto_review'] is None for r in self.rows))

