#!/usr/bin/env python3
"""Unit tests for multi-source missing-lyrics reconciliation & enrichment."""

from __future__ import annotations

import sys
from pathlib import Path
import unittest
import urllib.error

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import check_duplicates as cd  # noqa: E402
import enrich_missing_lyrics as eml  # noqa: E402
import phonetics  # noqa: E402
import sync_youtube as yt_sync  # noqa: E402


class MissingLyricsEnrichmentTests(unittest.TestCase):
    def test_extract_mandir_lyrics_and_meaning_headers(self) -> None:
        desc = """
#mahashivratri2022 #saibhajans

Lyrics & Meaning:

Om Namah Shivaya Om Namah Shivaya
Hara Hara Bhole Namah Shivaya

Meaning:
Salutation to Lord Shiva, the auspicious and compassionate one.

Regular Prasanthi Mandir Schedule (IST)
Morning
"""
        lyrics = yt_sync.extract_mandir_lyrics(desc)
        meaning = yt_sync.extract_youtube_meaning(desc)
        self.assertEqual(
            lyrics,
            [
                "Om Namah Shivaya Om Namah Shivaya",
                "Hara Hara Bhole Namah Shivaya",
            ],
        )
        self.assertEqual(
            meaning,
            "Salutation to Lord Shiva, the auspicious and compassionate one.",
        )

    def test_prepare_bhajan_falls_back_for_headless_ghost_doc(self) -> None:
        ghost = {
            "id": "allah-eshwar-ek-hi-nam",
            "title": None,
            "lyricsSets": [],
            "bhajamiOverride": True,
            "recordings": [
                {
                    "id": "yt_nwTjUoNC54M",
                    "collection": "youtube_prasanthi_mandir_live",
                    "label": "Prasanthi Mandir Live: Allah Eshwar Ek Hi Nam",
                    "youtubeVideoId": "nwTjUoNC54M",
                }
            ],
        }
        prep = cd.prepare_bhajan(ghost)
        self.assertIsNotNone(prep)
        assert prep is not None
        self.assertEqual(prep.cleaned_title, "Allah Eshwar Ek Hi Nam")
        self.assertEqual(prep.tokens, ("alah", "eshvar", "ek", "hi", "nam"))

    def test_auto_merge_ghost_doc_promotes_sss_default_and_preserves_versions(self) -> None:
        ghost_doc = {
            "id": "allah-eshwar-ek-hi-nam",
            "bhajamiOverride": True,
            "tempo": "Medium",
            "missingFields": ["lyrics", "meaning", "raga"],
            "recordings": [
                {
                    "id": "yt_nwTjUoNC54M",
                    "label": "Prasanthi Mandir Live: Allah Eshwar Ek Hi Nam",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "nwTjUoNC54M",
                    "embeddable": True,
                }
            ],
        }
        yt_desc = """
Lyrics -
Allah Eshwar Ek Hi Nam
Bhajare Manuva Baba Nam
Allah Bolo Eshwar Bolo Bolo Sai Ram
Nanak Bolo Yeshu Bolo Bolo Sai Ram
Gautama Buddha Mahavir Bolo Bolo Sai Ram
Bolo Sairam Bolo Bolo Sai Ram
"""
        target_doc = {
            "id": "allah-eshwar-ek-hi-naam",
            "slug": "allah-eshwar-ek-hi-naam",
            "title": "Allah Eshwar Ek Hi Naam",
            "language": "Hindi / Sarva Dharma",
            "metadataSource": "sairhythms_verified",
            "lyricsMissing": False,
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Allah Eshwar Ek Hi Naam",
                        "Bhajarey Manuva Mohammad (Baba) Naam [ Allah Eshwar ... ]",
                        "Allah Bolo Eshwar Bolo Bolo Sai Ram",
                        "Nanak Bolo Yesu Bolo Bolo Sai Ram",
                        "Gauthama Buddha Mahaveer Bolo Bolo Sai Ram",
                        "Bolo Sai Ram Bolo Bolo Sai Ram",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "sssmc_5f6d81e29e4c999cabb0997d",
                    "collection": "sssmediacentre_bhajan_a_day",
                    "externalUrl": "https://content.sssmediacentre.org/audio/183_Allah.mp3",
                    "label": "SSS Media Centre — A Bhajan A Day",
                },
                {
                    "id": "sair_00cceed58201",
                    "collection": "sairhythms_ref",
                    "externalUrl": "https://sairhythms.sathyasai.org/audio/allah.mp3",
                    "label": "Sai Rhythms Reference Audio",
                },
                {
                    "id": "yt_bG4-GW0qRmA",
                    "collection": "youtube_sss_bhajans",
                    "youtubeVideoId": "bG4-GW0qRmA",
                    "embeddable": True,
                    "label": "SSS Bhajans: Allah Eshwar Ek Hi Nam",
                },
            ],
        }
        res = eml.evaluate_missing_lyrics_entry(
            ghost_doc,
            yt_description=yt_desc,
            candidate_docs=[target_doc],
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_AUTO_MERGE_TO_CATALOG)
        self.assertEqual(res["targetId"], "allah-eshwar-ek-hi-naam")
        self.assertEqual(res["defaultRecordingId"], "sssmc_5f6d81e29e4c999cabb0997d")
        self.assertEqual(res["defaultRecordingTier"], "sss_audio")
        rec_ids = [r["id"] for r in res["targetPatch"]["recordings"]]
        self.assertIn("yt_nwTjUoNC54M", rec_ids)
        self.assertIn("yt_bG4-GW0qRmA", rec_ids)
        self.assertIn("sair_00cceed58201", rec_ids)
        self.assertTrue(res["targetPatch"]["recordings"][0]["isDefault"])

    def test_auto_merge_truncated_sairhythms_title_with_high_lyrics_proximity(self) -> None:
        ghost_doc = {
            "id": "bala-gopala-sai-bala-gopala",
            "recordings": [
                {
                    "id": "yt_zKSZrqwMHpg",
                    "label": "Prasanthi Mandir Live: Bala Gopala Sai Bala Gopala",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "zKSZrqwMHpg",
                    "embeddable": True,
                }
            ],
        }
        yt_desc = """
Lyrics -
Bala Gopala Sai Bala Gopala
Devaki Nandana Gopala
Vasudeva Nandana Gopala
"""
        target_doc = {
            "id": "bala-gopala-sai",
            "title": "Bala Gopala Sai",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "lyricsMissing": False,
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Bala Gopala Sai Bala Gopala",
                        "Devaki Nandana Gopala [ Bala Gopala ... ]",
                        "Vasudeva Nandana Gopala",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "sair_795e1e6e7022",
                    "collection": "sairhythms_ref",
                    "externalUrl": "https://sairhythms.sathyasai.org/audio/bala.mp3",
                    "label": "Sai Rhythms Reference Audio",
                }
            ],
        }
        res = eml.evaluate_missing_lyrics_entry(
            ghost_doc,
            yt_description=yt_desc,
            candidate_docs=[target_doc],
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_AUTO_MERGE_TO_CATALOG)
        self.assertEqual(res["targetId"], "bala-gopala-sai")
        self.assertGreaterEqual(res["lyricsSim"], 0.90)

    def test_negative_control_distinct_lyrics_hydrates_in_place_no_merge(self) -> None:
        ghost_doc = {
            "id": "sri-ram-jaya-ram-jaya-jaya-ram-janaki-jeevana-ram",
            "bhajamiOverride": True,
            "recordings": [
                {
                    "id": "yt_wYhq65lVVSE",
                    "label": "Prasanthi Mandir Live: Sri Ram Jaya Ram Jaya Jaya Ram Janaki Jeevana Ram",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "wYhq65lVVSE",
                    "embeddable": True,
                }
            ],
        }
        yt_desc = """
Lyrics -
Sri Ram Jaya Ram Jaya Jaya Ram Janaki Jeevana Ram
Patita Pavana Rama Hare Jaya Raghava Sundara Ram
Deenoddharana Rama Hare Jaya Maruti Sevita Ram
"""
        distinct_target = {
            "id": "sri-ram-jaya-ram-jaya-jaya-ram",
            "title": "Sri Ram Jaya Ram Jaya Jaya Ram",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "lyricsMissing": False,
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Sri Ram Jaya Ram Jaya Jaya Ram",
                        "Raghupathi Raghava Raja Ram",
                        "Dasharatha Nandana Sri Raghu Ram",
                    ],
                }
            ],
            "recordings": [],
        }
        res = eml.evaluate_missing_lyrics_entry(
            ghost_doc,
            yt_description=yt_desc,
            candidate_docs=[distinct_target],
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_HYDRATE_IN_PLACE)
        patch = res["sourcePatch"]
        self.assertEqual(patch["title"], "Sri Ram Jaya Ram Jaya Jaya Ram Janaki Jeevana Ram")
        self.assertFalse(patch["lyricsMissing"])
        self.assertEqual(len(patch["lyricsSets"][0]["lines"]), 3)
        self.assertNotIn("lyrics", patch["missingFields"])

    def test_cross_source_sss_youtube_discovery_promotes_sss_default(self) -> None:
        mandir_doc = {
            "id": "sri-ram-jaya-ram-unique",
            "recordings": [
                {
                    "id": "yt_mandir1",
                    "label": "Prasanthi Mandir Live: Patita Pavana Rama Hare",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "mandir1",
                    "embeddable": True,
                }
            ],
        }
        mandir_desc = """
Lyrics -
Patita Pavana Rama Hare
Deenoddharana Rama Hare
Maruti Sevita Rama Hare
"""
        sss_prov = [
            {
                "videoId": "sssVid99",
                "channelId": yt_sync.SSS_BHAJANS_CHANNEL_ID,
                "classification": "single",
                "cleanedTitle": "Patita Pavana Rama Harey",
                "rawTitle": "45 - Patita Pavana Rama Harey | SSS Bhajans",
                "rawDescription": """
Lyrics:
Patita Pavana Rama Harey
Deenoddharana Rama Harey
Maruthi Sevitha Rama Harey

Meaning:
O Lord Rama, savior of the fallen, worshipped by Hanuman.
""",
                "durationSec": 210,
                "embeddable": True,
            }
        ]
        res = eml.evaluate_missing_lyrics_entry(
            mandir_doc,
            yt_description=mandir_desc,
            candidate_docs=[],
            sss_provenance_rows=sss_prov,
            allow_watch_fallback=False,
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_HYDRATE_IN_PLACE)
        self.assertEqual(res["defaultRecordingId"], "yt_sssVid99")
        self.assertEqual(res["defaultRecordingTier"], "sss_video")
        self.assertEqual(len(res["sourcePatch"]["recordings"]), 2)
        self.assertEqual(
            res["sourcePatch"]["meaning"],
            "O Lord Rama, savior of the fallen, worshipped by Hanuman.",
        )

    def test_do_not_merge_pair_respected_and_hydrated_in_place(self) -> None:
        ghost_doc = {
            "id": "bhaja-govindam-ghost",
            "recordings": [
                {
                    "id": "yt_gh1",
                    "label": "Prasanthi Mandir Live: Bhaja Govindam",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "gh1",
                }
            ],
        }
        target_doc = {
            "id": "bhaja-govindam-sr",
            "title": "Bhaja Govindam",
            "metadataSource": "sairhythms_verified",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Bhaja Govindam Bhaja Govindam",
                        "Govindam Bhaja Moodha Mate",
                    ],
                }
            ],
            "recordings": [],
        }
        dnm = {phonetics.make_do_not_merge_key("bhaja-govindam-ghost", "bhaja-govindam-sr")}
        res = eml.evaluate_missing_lyrics_entry(
            ghost_doc,
            yt_description="Lyrics -\nBhaja Govindam Bhaja Govindam\nGovindam Bhaja Moodha Mate\n",
            candidate_docs=[target_doc],
            do_not_merge_pairs=dnm,
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_HYDRATE_IN_PLACE)

    def test_no_external_lyrics_repairs_stub_and_queues_high_title_for_review(self) -> None:
        ghost_doc = {
            "id": "ranga-vitthala-stub",
            "recordings": [
                {
                    "id": "yt_syaSFkxOFQ8",
                    "label": "Prasanthi Mandir Live: Ranga Vitthala Panduranga Vitthala",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "syaSFkxOFQ8",
                }
            ],
        }
        target_doc = {
            "id": "ranga-vitthala-sr",
            "title": "Ranga Vitthala Panduranga Vitthala",
            "metadataSource": "sairhythms_verified",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": ["Ranga Vitthala Panduranga Vitthala", "Vithoba Vitthala"],
                }
            ],
            "recordings": [],
        }
        res = eml.evaluate_missing_lyrics_entry(
            ghost_doc,
            yt_description="#bhajan #ashadaekadashi\nNo lyrics posted in this video.",
            candidate_docs=[target_doc],
            now_iso="2026-12-02T12:00:00Z",
        )
        self.assertEqual(res["action"], eml.ACTION_REPAIR_STUB_QUEUE_MANUAL)
        self.assertEqual(res["sourcePatch"]["title"], "Ranga Vitthala Panduranga Vitthala")
        self.assertEqual(res["sourcePatch"]["matchStatus"], "needs_verification")
        self.assertEqual(res["sourcePatch"]["matchCandidates"][0]["targetBhajanId"], "ranga-vitthala-sr")

    def test_prefetch_youtube_descriptions_batch_prefers_provenance_then_api(self) -> None:
        class _FakeYtApiClient:
            def __init__(self) -> None:
                self.batched_ids: list[list[str]] = []

            def fetch_videos_batch(self, video_ids: list[str]) -> list[dict[str, str]]:
                self.batched_ids.append(list(video_ids))
                return [
                    {"videoId": vid, "rawDescription": f"Lyrics:\nLine for {vid}\nLine two"}
                    for vid in video_ids
                ]

        fake_client = _FakeYtApiClient()
        cache: dict[str, str] = {}
        eml.prefetch_youtube_descriptions_batch(
            ["prov1", "api1", "api2"],
            yt_provenance={"prov1": {"rawDescription": "From provenance"}},
            yt_api_client=fake_client,  # type: ignore[arg-type]
            cache=cache,
        )
        self.assertEqual(fake_client.batched_ids, [["api1", "api2"]])
        self.assertEqual(cache["prov1"], "From provenance")
        self.assertEqual(cache["api1"], "Lyrics:\nLine for api1\nLine two")
        self.assertEqual(cache["api2"], "Lyrics:\nLine for api2\nLine two")

    def test_watch_fallback_disabled_by_default_and_circuit_breaker_trips_on_429(self) -> None:
        calls: list[str] = []

        def _fake_watch(vid: str) -> str:
            calls.append(vid)
            raise urllib.error.HTTPError(
                url=f"https://www.youtube.com/watch?v={vid}",
                code=429,
                msg="Too Many Requests",
                hdrs=None,  # type: ignore[arg-type]
                fp=None,
            )

        # Default allow_watch_fallback=False never touches watch_fetcher
        desc_off = eml.fetch_youtube_video_description(
            "vid0",
            watch_fetcher=_fake_watch,
            sleep_sec=0.0,
        )
        self.assertEqual(desc_off, "")
        self.assertEqual(calls, [])

        # Opt-in allow_watch_fallback=True trips circuit breaker on first 429 and skips vid2
        circuit_state = {"tripped": False}
        cache: dict[str, str] = {}
        d1 = eml.fetch_youtube_video_description(
            "vid1",
            allow_watch_fallback=True,
            circuit_state=circuit_state,
            cache=cache,
            sleep_sec=0.0,
            watch_fetcher=_fake_watch,
        )
        d2 = eml.fetch_youtube_video_description(
            "vid2",
            allow_watch_fallback=True,
            circuit_state=circuit_state,
            cache=cache,
            sleep_sec=0.0,
            watch_fetcher=_fake_watch,
        )
        self.assertEqual(d1, "")
        self.assertEqual(d2, "")
        self.assertTrue(circuit_state["tripped"])
        self.assertEqual(calls, ["vid1"])


if __name__ == "__main__":
    unittest.main()
