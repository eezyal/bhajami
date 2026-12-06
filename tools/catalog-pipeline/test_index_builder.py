import datetime as dt
import hashlib
import unittest
from pathlib import Path
import sys

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import index_builder  # noqa: E402
import r2_publisher  # noqa: E402


class TestIndexBuilderHash(unittest.TestCase):
    def test_compute_index_hash_matches_canonical_sha256_vector(self) -> None:
        entries = [
            {
                "id": "b-two",
                "title": "Shiva Shambho",
                "ragaName": "Bowli",
                "tempo": "Fast",
                "updatedAt": "2026-12-05T12:00:00Z",
            },
            {
                "id": "a-one",
                "title": "Aao Aao Nandalala",
                "ragaName": "Bhimpalasi",
                "tempo": "Medium",
                "updatedAt": "2026-12-05T10:00:00Z",
            },
        ]
        expected_canonical = (
            "a-one|Aao Aao Nandalala|Bhimpalasi|Medium|2026-12-05T10:00:00Z\n"
            "b-two|Shiva Shambho|Bowli|Fast|2026-12-05T12:00:00Z\n"
        )
        expected_hash = hashlib.sha256(expected_canonical.encode("utf-8")).hexdigest()[:16]

        actual = index_builder.compute_index_hash(entries)
        actual_reversed = index_builder.compute_index_hash(list(reversed(entries)))
        self.assertEqual(len(actual), 16)
        self.assertEqual(actual, expected_hash)
        self.assertEqual(actual_reversed, expected_hash)

    def test_tier_a1_roman_lines_and_tier_a2_devanagari_pack(self) -> None:
        bhajans = [
            {
                "id": "sundara-vinayaka",
                "slug": "sundara-vinayaka",
                "title": "Sundara Sundara Vinayaka",
                "deity": "Ganesha",
                "language": "Sanskrit / Hindi",
                "lyricsSets": [
                    {
                        "language": "Roman",
                        "script": "roman",
                        "lines": ["Sundara Sundara Vinayaka", "Subha Mangala Dayaka Vinayaka"],
                    },
                    {
                        "language": "Devanagari",
                        "script": "devanagari",
                        "lines": ["सुन्दर सुन्दर विनायक", "शुभ मङ्गल दायक विनायक"],
                    },
                ],
                "recordings": [],
                "metadataSource": "sairhythms_verified",
            },
            {
                "id": "missing-stub",
                "slug": "missing-stub",
                "title": "Missing Stub",
                "lyricsMissing": True,
                "lyricsSets": [
                    {
                        "language": "Roman",
                        "script": "roman",
                        "lines": ["Lyrics are being curated..."],
                    }
                ],
                "recordings": [],
                "metadataSource": "youtube_sss_bhajans",
            },
        ]

        entry = index_builder.project_bhajan_to_index_entry(bhajans[0])
        self.assertEqual(
            entry.get("romanLines"),
            ["Sundara Sundara Vinayaka", "Subha Mangala Dayaka Vinayaka"],
        )
        missing_entry = index_builder.project_bhajan_to_index_entry(bhajans[1])
        self.assertNotIn("romanLines", missing_entry)

        deva_pack = index_builder.build_devanagari_pack(bhajans, version=70)
        self.assertEqual(deva_pack["version"], 70)
        self.assertEqual(
            deva_pack["entries"],
            {"sundara-vinayaka": ["सुन्दर सुन्दर विनायक", "शुभ मङ्गल दायक विनायक"]},
        )

    def test_r2_publisher_sigv4_and_publish_before_manifest(self) -> None:
        cfg = r2_publisher.R2Config(
            account_id="acc123456",
            access_key_id="AKIA_PY_TEST",
            secret_access_key="SECRET_PY_TEST",
            bucket_name="bhajami-cdn",
            public_base_url="https://cdn.bhajamisai.app",
        )
        url, headers = r2_publisher.sign_r2_request(
            method="PUT",
            key="catalog/v70/index.json",
            config=cfg,
            body=b'{"ok":true}',
            content_type="application/json",
            cache_control=r2_publisher.IMMUTABLE_CC,
            now=dt.datetime(2026, 12, 6, 12, 0, 0, tzinfo=dt.timezone.utc),
        )
        self.assertEqual(url, "https://acc123456.r2.cloudflarestorage.com/bhajami-cdn/catalog/v70/index.json")
        self.assertTrue(headers["Authorization"].startswith("AWS4-HMAC-SHA256 Credential=AKIA_PY_TEST/20261206/auto/s3/aws4_request"))
        self.assertEqual(headers["x-amz-date"], "20261206T120000Z")

        calls: list[tuple[str, str]] = []

        def _mock_req(**kwargs):
            calls.append((kwargs["method"], kwargs["key"]))
            return 200

        bhajans = [
            {
                "id": "aao-aao-nandalala",
                "title": "Aao Aao Nandalala",
                "updatedAt": dt.datetime(2026, 12, 6, 12, 0, 0, tzinfo=dt.timezone.utc),
                "lyricsSets": [
                    {"language": "Roman", "script": "roman", "lines": ["Aao Aao Nandalala"]},
                    {"language": "Devanagari", "script": "devanagari", "lines": ["आओ आओ नन्दलाला"]},
                ],
            }
        ]
        entries = [{"id": "aao-aao-nandalala", "title": "Aao Aao Nandalala"}]
        summary = r2_publisher.publish_catalog_to_r2(
            config=cfg,
            version=70,
            updated_at="2026-12-06T12:00:00Z",
            entries=entries,
            bhajans=bhajans,
            meta={"indexHash": "0123456789abcdef", "stats": {"totalBhajans": 1}},
            request_fn=_mock_req,
        )
        self.assertTrue(summary["ok"])
        self.assertEqual(summary["devaCount"], 1)
        self.assertEqual(
            calls,
            [
                ("PUT", "bhajans/aao-aao-nandalala.v70.json"),
                ("PUT", "bhajans/aao-aao-nandalala.json"),
                ("PUT", "catalog/v70/index.json"),
                ("PUT", "catalog/v70/deva.json"),
                ("HEAD", "catalog/v70/index.json"),
                ("HEAD", "catalog/v70/deva.json"),
                ("PUT", "meta.json"),
            ],
        )

        # Failed HEAD verification aborts before writing meta.json
        fail_calls: list[tuple[str, str]] = []

        def _mock_head_fail(**kwargs):
            fail_calls.append((kwargs["method"], kwargs["key"]))
            return 404 if kwargs["method"] == "HEAD" else 200

        with self.assertRaises(RuntimeError):
            r2_publisher.publish_catalog_to_r2(
                config=cfg,
                version=71,
                updated_at="2026-12-06T12:30:00Z",
                entries=entries,
                bhajans=bhajans,
                meta={"indexHash": "0123456789abcdef", "stats": {"totalBhajans": 1}},
                request_fn=_mock_head_fail,
            )
        self.assertFalse(any(k == "meta.json" for _, k in fail_calls))


if __name__ == "__main__":
    unittest.main()
