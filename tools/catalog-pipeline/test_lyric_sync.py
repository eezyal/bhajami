from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parents[1]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import lyric_sync_v3  # noqa: E402
from phonetics import (  # noqa: E402
    compute_lyrics_sync_hash,
    derive_recording_key,
    extract_sync_roman_lines,
    transliterate_indic_to_roman,
)


class LyricSyncV3ParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        golden_path = REPO_ROOT / "packages" / "shared" / "data" / "lyric-sync-golden.json"
        cls.golden = json.loads(golden_path.read_text(encoding="utf-8"))

    def test_compute_lyrics_sync_hash_golden_vectors(self) -> None:
        for case in self.golden["hashCases"]:
            with self.subTest(case=case["name"]):
                self.assertEqual(compute_lyrics_sync_hash(case["lines"]), case["expectedHash"])

    def test_derive_recording_key_golden_vectors(self) -> None:
        for case in self.golden["recordingKeyCases"]:
            with self.subTest(case=case["name"]):
                actual = derive_recording_key(
                    case["rec"],
                    is_practice_track=bool(case["isPracticeTrack"]),
                    practice_audio_recording_id=case["practiceAudioRecordingId"],
                )
                self.assertEqual(actual, case["expected"])

    def test_indic_translit_golden_vectors(self) -> None:
        for case in self.golden["indicTranslitCases"]:
            out = " ".join(transliterate_indic_to_roman(case["input"]).lower().split())
            self.assertIn(case["expectedContains"].lower(), out)

    def test_extract_sync_roman_lines_prioritizes_core_roman(self) -> None:
        lines = extract_sync_roman_lines(
            [
                {"script": "roman", "language": "Japanese", "lines": ["Shinri no kaze", "Ai"]},
                {"script": "roman", "language": "Variation", "lines": ["Alt 1", "Alt 2"]},
                {
                    "script": "devanagari",
                    "language": "Sanskrit / Hindi",
                    "lines": ["Govinda Bolo Gopala Bolo", "", "Ram Ram Bolo Hari Naam Bolo"],
                },
            ]
        )
        self.assertEqual(lines, ["Govinda Bolo Gopala Bolo", "Ram Ram Bolo Hari Naam Bolo"])

    def test_align_words_handles_devanagari_asr_and_refrain_returns(self) -> None:
        raw_lines = [
            "Govinda Bolo Gopala Bolo",
            "Ram Ram Bolo Hari Naam Bolo",
            "Allah Sai Yesu Nanak",
            "Zohrashtra Mahavira Buddha Naam Bolo [ Govinda Bolo ... ]",
            "Yeh Naam Saarey Hai Jeevan Saharey",
        ]
        words = [
            # Line 0 lead + chorus
            {"text": "गोविंद", "startSec": 2.78, "endSec": 3.98, "speaker": "spk:0"},
            {"text": "बोलो", "startSec": 3.98, "endSec": 5.42, "speaker": "spk:0"},
            {"text": "गोपाल", "startSec": 5.42, "endSec": 6.82, "speaker": "spk:0"},
            {"text": "बोलो", "startSec": 6.82, "endSec": 7.14, "speaker": "spk:0"},
            {"text": "गोविंद", "startSec": 8.70, "endSec": 9.62, "speaker": "spk:1"},
            {"text": "बोलो", "startSec": 9.62, "endSec": 10.94, "speaker": "spk:1"},
            {"text": "गोपाल", "startSec": 10.94, "endSec": 12.30, "speaker": "spk:1"},
            {"text": "बोलो", "startSec": 12.30, "endSec": 13.38, "speaker": "spk:1"},
            # Line 1
            {"text": "राम", "startSec": 14.50, "endSec": 15.20, "speaker": "spk:0"},
            {"text": "राम", "startSec": 15.20, "endSec": 15.90, "speaker": "spk:0"},
            {"text": "बोलो", "startSec": 15.90, "endSec": 16.80, "speaker": "spk:0"},
            {"text": "हरि", "startSec": 16.80, "endSec": 17.50, "speaker": "spk:0"},
            {"text": "नाम", "startSec": 17.50, "endSec": 18.20, "speaker": "spk:0"},
            {"text": "बोलो", "startSec": 18.20, "endSec": 19.10, "speaker": "spk:0"},
            # Line 2 (noisy ASR mishearing Allah -> हल्लार)
            {"text": "हल्लार", "startSec": 20.00, "endSec": 21.00, "speaker": "spk:0"},
            {"text": "साईं", "startSec": 21.00, "endSec": 22.00, "speaker": "spk:0"},
            {"text": "यीशु", "startSec": 22.00, "endSec": 23.00, "speaker": "spk:0"},
            {"text": "नानक", "startSec": 23.00, "endSec": 24.10, "speaker": "spk:0"},
            # Line 3
            {"text": "जोराष्ट्रा", "startSec": 25.00, "endSec": 26.20, "speaker": "spk:0"},
            {"text": "महावीर", "startSec": 26.20, "endSec": 27.40, "speaker": "spk:0"},
            {"text": "बुद्ध", "startSec": 27.40, "endSec": 28.40, "speaker": "spk:0"},
            {"text": "नाम", "startSec": 28.40, "endSec": 29.20, "speaker": "spk:0"},
            {"text": "बोलो", "startSec": 29.20, "endSec": 30.20, "speaker": "spk:0"},
            # Refrain return to line 0
            {"text": "गोविंद", "startSec": 31.00, "endSec": 32.00, "speaker": "spk:1"},
            {"text": "बोलो", "startSec": 32.00, "endSec": 33.00, "speaker": "spk:1"},
            {"text": "गोपाल", "startSec": 33.00, "endSec": 34.00, "speaker": "spk:1"},
            {"text": "बोलो", "startSec": 34.00, "endSec": 35.10, "speaker": "spk:1"},
            # Line 4
            {"text": "ये", "startSec": 36.00, "endSec": 36.60, "speaker": "spk:0"},
            {"text": "नाम", "startSec": 36.60, "endSec": 37.30, "speaker": "spk:0"},
            {"text": "सारे", "startSec": 37.30, "endSec": 38.20, "speaker": "spk:0"},
            {"text": "हैं", "startSec": 38.20, "endSec": 38.90, "speaker": "spk:0"},
            {"text": "जीवन", "startSec": 38.90, "endSec": 39.80, "speaker": "spk:0"},
            {"text": "सहारे", "startSec": 39.80, "endSec": 41.20, "speaker": "spk:0"},
        ]

        spans, diag = lyric_sync_v3.align_words_to_bhajan_lines(words, raw_lines, 43.0)
        self.assertGreaterEqual(len(spans), 5, f"Expected valid aligned spans, got diag={diag}")
        matched_indices = [s["lineIdx"] for s in spans]
        self.assertEqual(matched_indices[0], 0)
        self.assertIn(4, matched_indices)
        # Ensure refrain return to lineIdx 0 occurs between lineIdx 3 and lineIdx 4
        idx3_pos = matched_indices.index(3)
        idx4_pos = matched_indices.index(4)
        self.assertTrue(
            any(s["lineIdx"] == 0 and s.get("isRefrainReturn") for s in spans[idx3_pos + 1 : idx4_pos]),
            f"Expected refrain return span between line 3 and 4: {spans}",
        )
        # Ensure chronological non-overlapping spans <= 28s
        for idx, sp in enumerate(spans):
            self.assertLessEqual(sp["endSec"] - sp["startSec"], 28.0)
            if idx > 0:
                self.assertGreaterEqual(sp["startSec"], spans[idx - 1]["endSec"])

    def test_quarantine_rejects_mismatched_asr_and_budget_math(self) -> None:
        raw_lines = [
            "Om Namah Shivaya Om Namah Shivaya",
            "Hara Hara Bholey Namah Shivaya",
            "Ganga Jataadhara Gauri Shankara",
        ]
        garbage_words = [
            {"text": "welcome", "startSec": 1.0, "endSec": 2.0, "speaker": "spk:0"},
            {"text": "everybody", "startSec": 2.0, "endSec": 3.0, "speaker": "spk:0"},
            {"text": "thank", "startSec": 3.0, "endSec": 4.0, "speaker": "spk:0"},
            {"text": "you", "startSec": 4.0, "endSec": 5.0, "speaker": "spk:0"},
        ]
        spans, diag = lyric_sync_v3.align_words_to_bhajan_lines(garbage_words, raw_lines, 60.0)
        self.assertEqual(spans, [])
        self.assertIn("reason", diag)

        cost_cad = lyric_sync_v3.compute_transcribe_cost_cad(
            {"total_input_tokens": 6445, "total_output_tokens": 307},
            usd_to_cad=1.40,
        )
        self.assertAlmostEqual(cost_cad, 0.0145, places=3)

    def test_second_speed_cycle_restart_and_recording_order(self) -> None:
        raw_lines = [
            "Allah Allah Karo Pukar",
            "Sathya Sai Ki Jai Jai Kaar",
            "Yesu Pitha Ki Jai Jai Kaar",
            "Sarva Dharma Ki Jai Jai Kaar",
        ]
        # Build synthetic 1st-speed + 2nd-speed + closing refrain sequence
        seq = [
            ("अल्लाह अल्लाह करो पुकार".split(), 2.0, 6.0),
            ("सत्य साईं की जय जयकार".split(), 6.5, 11.0),
            ("ईशु पिता की जय जयकार".split(), 11.5, 16.0),
            ("सर्व धर्म की जय जयकार".split(), 16.5, 21.0),
            # 2nd speed cycle restart L00 -> L01 -> L02 -> L03 -> L00
            ("अल्लाह अल्लाह करो पुकार".split(), 21.5, 24.5),
            ("सत्य साईं की जय जयकार".split(), 24.6, 27.6),
            ("ईशु पिता की जय जयकार".split(), 27.7, 30.7),
            ("सर्व धर्म की जय जयकार".split(), 30.8, 33.8),
            ("अल्लाह अल्लाह करो पुकार".split(), 34.0, 37.0),
        ]
        words = []
        for tokens, st, en in seq:
            step = (en - st) / len(tokens)
            for idx, tok in enumerate(tokens):
                words.append(
                    {
                        "text": tok,
                        "startSec": round(st + idx * step, 2),
                        "endSec": round(st + (idx + 1) * step, 2),
                        "speaker": "spk:0",
                    }
                )
        spans, diag = lyric_sync_v3.align_words_to_bhajan_lines(words, raw_lines, 39.0)
        self.assertGreaterEqual(diag.get("meanScore", 0.0), 0.80, f"diag={diag}, spans={spans}")
        self.assertEqual(diag.get("coverage"), 1.0)
        second_half = [s["lineIdx"] for s in spans if s["startSec"] >= 21.0]
        self.assertIn(1, second_half, f"Expected L01 in 2nd speed: {spans}")
        self.assertIn(2, second_half, f"Expected L02 in 2nd speed: {spans}")
        self.assertIn(3, second_half, f"Expected L03 in 2nd speed: {spans}")

        # Verify original array order preserved within same sairhythms_ref priority tier
        bhajan = {
            "language": "Hindi",
            "recordings": [
                {
                    "id": "sair_f4e3cdf99fcf",
                    "collection": "sairhythms_ref",
                    "externalUrl": "https://sairhythms.sathyasai.org/a.mp3",
                },
                {
                    "id": "sair_4c66ee7e3fdd",
                    "collection": "sairhythms_ref",
                    "externalUrl": "https://sairhythms.sathyasai.org/b.mp3",
                },
            ],
        }
        picked = lyric_sync_v3.extract_eligible_direct_recordings(bhajan)
        self.assertEqual([r["id"] for r in picked], ["sair_f4e3cdf99fcf"])


if __name__ == "__main__":
    unittest.main()
