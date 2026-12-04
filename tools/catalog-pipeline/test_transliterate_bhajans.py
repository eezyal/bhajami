import json
import sys
from pathlib import Path
import unittest

PIPELINE_DIR = Path(__file__).resolve().parent
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

import transliterate_bhajans as tb  # noqa: E402


class TestTransliterateBhajans(unittest.TestCase):
    def test_normalize_mislabeled_lyrics_sets(self) -> None:
        sets = [
            {"language": "Sanskrit / Hindi", "script": "devanagari", "lines": ["Karuna Sagara Prema Swaroopa"]},
            {"language": "Sanskrit / Hindi (Devanagari)", "script": "roman", "lines": ["करुणा सागर प्रेम स्वरूप"]},
        ]
        normalized, changed = tb.normalize_mislabeled_lyrics_sets(sets)
        self.assertTrue(changed)
        self.assertEqual(normalized[0]["script"], "roman")
        self.assertEqual(normalized[1]["script"], "devanagari")

    def test_is_eligible_filters_non_indic_special_and_already_transliterated(self) -> None:
        eligible_doc = {
            "id": "ganadhi-pathayey",
            "title": "Ganadhi Pathayey",
            "language": "Sanskrit / Hindi",
            "trackType": "bhajan",
            "lyricsMissing": False,
            "lyricsSets": [
                {"language": "Sanskrit / Hindi", "script": "devanagari", "lines": ["Ganadhi Pathayey Paahi Maam"]},
            ],
        }
        self.assertTrue(tb.is_eligible_for_devanagari_transliteration(eligible_doc))

        english_doc = {
            "id": "love-is-my-form",
            "language": "English",
            "trackType": "bhajan",
            "lyricsSets": [{"language": "English", "script": "roman", "lines": ["Love is my form"]}],
        }
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(english_doc))

        inst_doc = {
            "id": "flute-1",
            "language": "Sanskrit / Hindi",
            "trackType": "instrumental",
            "lyricsSets": [{"language": "Original", "script": "roman", "lines": ["Ganadhi Pathayey"]}],
        }
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(inst_doc))

        already_deva = {
            "id": "sai-ram-deva",
            "language": "Sanskrit / Hindi",
            "trackType": "bhajan",
            "lyricsSets": [
                {"language": "Original", "script": "roman", "lines": ["Sai Ram"]},
                {"language": "Devanagari", "script": "devanagari", "lines": ["साईं राम"]},
            ],
        }
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(already_deva))

    def test_parse_gemini_transliteration_json_handles_code_fences(self) -> None:
        raw = '```json\n{"results": [{"id": "b1", "lines": ["राम नाम भजो (2)"]}]}\n```'
        parsed = tb.parse_gemini_transliteration_json(raw)
        self.assertEqual(parsed, {"b1": ["राम नाम भजो (2)"]})

    def test_verify_devanagari_transliteration_checks_lines_script_and_phonetic_similarity(self) -> None:
        roman = ["Ganadhi Pathayey Paahi Maam", "Girija Tava Sutha Raksha Maam (2)"]
        good_deva = ["गणाधिपतये पाहि माम्", "गिरिजा तव सुत रक्ष माम् (2)"]
        ok, sim, reason = tb.verify_devanagari_transliteration(roman, good_deva, min_sim=0.80)
        self.assertTrue(ok, f"Expected valid Devanagari check, got {reason} ({sim})")
        self.assertGreaterEqual(sim, 0.85)

        # Line count mismatch fails
        bad_len_ok, _, bad_len_reason = tb.verify_devanagari_transliteration(roman, [good_deva[0]])
        self.assertFalse(bad_len_ok)
        self.assertIn("line_count_mismatch", bad_len_reason)

        # Non-Devanagari text fails
        ascii_ok, _, ascii_reason = tb.verify_devanagari_transliteration(roman, roman)
        self.assertFalse(ascii_ok)
        self.assertIn("low_devanagari_ratio", ascii_reason)

        # Completely unrelated Devanagari fails round-trip similarity
        wrong_ok, _, wrong_reason = tb.verify_devanagari_transliteration(
            roman, ["कमल नयन भगवान", "कृष्ण गोपाल नन्दलाल"]
        )
        self.assertFalse(wrong_ok)
        self.assertIn("low_roundtrip_sim", wrong_reason)

    def test_apply_devanagari_to_bhajan_doc_preserves_curated_and_updates_missing_fields(self) -> None:
        doc = {
            "id": "b1",
            "bhajamiOverride": True,
            "missingFields": ["raga", "alternateScripts"],
            "lyricsSets": [
                {"language": "Sanskrit / Hindi", "script": "devanagari", "lines": ["Sai Ram Sai Ram"]},
                {"language": "Telugu", "script": "telugu", "lines": ["సాయి రామ్ సాయి రామ్"], "source": "curated"},
            ],
        }
        updated, changed = tb.apply_devanagari_to_bhajan_doc(doc, ["साईं राम साईं राम"])
        self.assertTrue(changed)
        self.assertEqual(updated["bhajamiOverride"], True)
        self.assertEqual(updated["missingFields"], ["raga"])
        self.assertEqual(updated["lyricsSets"][0]["script"], "roman")
        self.assertEqual(updated["lyricsSets"][1]["script"], "telugu")
        self.assertEqual(updated["lyricsSets"][1]["source"], "curated")
        self.assertEqual(updated["lyricsSets"][2]["script"], "devanagari")
        self.assertEqual(updated["lyricsSets"][2]["source"], "ai_transliterated")

    def test_japanese_eligibility_verification_and_doc_patch(self) -> None:
        jp_doc = {
            "id": "aa-subete-no-inochi-no",
            "language": "Japanese",
            "trackType": "bhajan",
            "missingFields": ["alternateScripts"],
            "lyricsSets": [
                {"language": "Sanskrit / Hindi", "script": "roman", "lines": ["Aao Pyaarey Nayana Hamarey"]},
                {"language": "Japanese", "script": "roman", "lines": ["Aa Subete no Inochi no Kami", "We Love You Sai Ram"]},
            ],
        }
        self.assertTrue(tb.is_eligible_for_japanese_transliteration(jp_doc))
        romaji = tb.extract_primary_japanese_roman_lyrics(jp_doc)
        self.assertEqual(romaji, ["Aa Subete no Inochi no Kami", "We Love You Sai Ram"])

        ok, ratio, reason = tb.verify_japanese_transliteration(
            romaji,
            ["ああ 全ての命の神", "We Love You サイ・ラム"],
        )
        self.assertTrue(ok, f"Expected Japanese verification pass, got {reason} ({ratio})")

        bad_ok, _, bad_reason = tb.verify_japanese_transliteration(
            romaji, ["Aa Subete no Inochi no Kami", "We Love You Sai Ram"]
        )
        self.assertFalse(bad_ok)
        self.assertIn("low_japanese_ratio", bad_reason)

        updated, changed = tb.apply_japanese_to_bhajan_doc(jp_doc, ["ああ 全ての命の神", "We Love You サイ・ラム"])
        self.assertTrue(changed)
        self.assertEqual(updated["missingFields"], [])
        self.assertEqual(updated["lyricsSets"][2]["script"], "japanese")
        self.assertEqual(updated["lyricsSets"][2]["source"], "ai_transliterated")


if __name__ == "__main__":
    unittest.main()
