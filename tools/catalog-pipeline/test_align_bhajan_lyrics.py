import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import align_bhajan_lyrics as abl


class TestAlignBhajanLyrics(unittest.TestCase):
    def test_parse_bracketed_refrains_and_multipliers(self):
        p1 = abl.parse_bhajan_line_refrain(
            "Zohrashtra Mahavira Buddha Naam Bolo [ Govinda Bolo ... ]"
        )
        self.assertEqual(p1["coreLine"], "Zohrashtra Mahavira Buddha Naam Bolo")
        self.assertEqual(p1["refrainCue"], "Govinda Bolo")
        self.assertEqual(p1["repeatMultiplier"], 1)

        p2 = abl.parse_bhajan_line_refrain("Hari Nam Bina Anand Nahin (Hari Bhajan Bina…)")
        self.assertEqual(p2["coreLine"], "Hari Nam Bina Anand Nahin")
        self.assertEqual(p2["refrainCue"], "Hari Bhajan Bina")

        p3 = abl.parse_bhajan_line_refrain("Namah Shivaya Namah Shivaya (2)")
        self.assertEqual(p3["coreLine"], "Namah Shivaya Namah Shivaya")
        self.assertIsNone(p3["refrainCue"])
        self.assertEqual(p3["repeatMultiplier"], 2)

    def test_prepare_alignment_lines_maps_refrain_target_to_line_zero(self):
        lines = [
            "Govinda Bolo Gopala Bolo",
            "Ram Ram Bolo Hari Naam Bolo",
            "Allah Sai Yesu Nanak",
            "Zohrashtra Mahavira Buddha Naam Bolo [ Govinda Bolo ... ]",
            "Yeh Naam Saarey Hai Jeevan Saharey",
        ]
        prepared = abl.prepare_alignment_lines(lines)
        self.assertEqual(prepared[3]["coreLine"], "Zohrashtra Mahavira Buddha Naam Bolo")
        self.assertEqual(prepared[3]["refrainTargetIdx"], 0)
        self.assertIsNone(prepared[4]["refrainTargetIdx"])

    def test_parse_mmss_timestamp_handles_minute_boundaries_cleanly(self):
        self.assertEqual(abl.parse_mmss_timestamp("00:54.74"), 54.74)
        self.assertEqual(abl.parse_mmss_timestamp("01:04.75"), 64.75)
        self.assertEqual(abl.parse_mmss_timestamp("02:06.12"), 126.12)
        self.assertEqual(abl.parse_mmss_timestamp("04:18.14"), 258.14)
        with self.assertRaises(ValueError):
            abl.parse_mmss_timestamp("01:75.00")

    def test_validator_rejects_mmss_decimal_drift_and_stuck_spans(self):
        corrupted = [
            {"lineIdx": 0, "startSec": 1.77, "endSec": 8.16},
            {"lineIdx": 3, "startSec": 54.74, "endSec": 104.75},  # 50s minute-jump bug!
            {"lineIdx": 4, "startSec": 125.13, "endSec": 300.0},  # exceeds actual 258s!
        ]
        _, errors = abl.validate_and_normalize_spans(
            corrupted, num_lines=8, actual_duration_sec=258.14
        )
        self.assertTrue(any("exceeds max" in e for e in errors))

    def test_validator_accepts_clean_refrain_return_sequence(self):
        good = [
            {"lineIdx": 0, "start": "00:01.80", "end": "00:08.10"},
            {"lineIdx": 1, "start": "00:08.10", "end": "00:15.20"},
            {"lineIdx": 2, "start": "00:15.20", "end": "00:22.40"},
            {"lineIdx": 3, "start": "00:22.40", "end": "00:29.50"},
            {"lineIdx": 0, "start": "00:29.50", "end": "00:36.20", "isRefrainReturn": True},
            {"lineIdx": 4, "start": "00:36.20", "end": "00:44.00"},
        ]
        cleaned, errors = abl.validate_and_normalize_spans(
            good, num_lines=5, actual_duration_sec=46.0
        )
        self.assertEqual(errors, [])
        self.assertEqual([r["lineIdx"] for r in cleaned], [0, 1, 2, 3, 0, 4])
        self.assertTrue(cleaned[4].get("isRefrainReturn"))

    def test_select_batch_candidates_prioritizes_practice_then_sssmc_and_skips_existing(self):
        bhajans = [
            {
                "id": "already-done",
                "recordings": [{"id": "r1", "collection": "sssmediacentre_bhajan_a_day", "externalUrl": "https://x/1.mp3"}],
                "lyricsSets": [{"script": "roman", "lines": ["L1", "L2"]}],
            },
            {
                "id": "sr-only",
                "recordings": [{"id": "r2", "collection": "sairhythms_ref", "externalUrl": "https://x/2.mp3"}],
                "lyricsSets": [{"script": "roman", "lines": ["L1", "L2"]}],
            },
            {
                "id": "sssmc-track",
                "recordings": [{"id": "r3", "collection": "sssmediacentre_bhajan_a_day", "externalUrl": "https://x/3.mp3"}],
                "lyricsSets": [{"script": "roman", "lines": ["L1", "L2"]}],
            },
            {
                "id": "practice-track",
                "practiceAudioUrl": "https://cdn.bhajamisai.app/practice-audio/practice-track.mp3",
                "recordings": [{"id": "r4", "collection": "sairhythms_ref", "externalUrl": "https://x/4.mp3"}],
                "lyricsSets": [{"script": "roman", "lines": ["L1", "L2"]}],
            },
        ]
        sssmc = abl.select_batch_candidates(bhajans, existing_sync_ids={"already-done"}, scope="sssmc", limit=10)
        self.assertEqual([b["id"] for b, _, _ in sssmc], ["practice-track", "sssmc-track"])

        sr = abl.select_batch_candidates(bhajans, existing_sync_ids={"already-done"}, scope="sairhythms", limit=10)
        self.assertEqual([b["id"] for b, _, _ in sr], ["practice-track", "sr-only"])


if __name__ == "__main__":
    unittest.main()
