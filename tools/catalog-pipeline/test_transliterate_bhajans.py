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
        self.assertTrue(updated["lyricsSets"][2]["sourceHash"])

    def test_source_hash_triggers_retransliteration_when_roman_changes_and_replaces_in_place(self) -> None:
        initial_roman = ["Ganadhi Pathayey Paahi Maam"]
        old_hash = tb.compute_source_lyrics_hash(initial_roman)
        doc = {
            "id": "b-stale",
            "language": "Sanskrit / Hindi",
            "trackType": "bhajan",
            "lyricsSets": [
                {"language": "Sanskrit / Hindi", "script": "roman", "lines": initial_roman},
                {
                    "language": "Sanskrit / Hindi (Devanagari)",
                    "script": "devanagari",
                    "lines": ["गणाधिपतये पाहि माम्"],
                    "source": "ai_transliterated",
                    "sourceHash": old_hash,
                },
            ],
        }
        # Matching hash is skipped
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(doc))

        # Editing Roman lyrics invalidates sourceHash and replaces the AI set in place
        doc["lyricsSets"][0]["lines"] = ["Ganadhi Pathayey Paahi Maam", "Girija Sutha Raksha Maam"]
        self.assertTrue(tb.is_eligible_for_devanagari_transliteration(doc))

        updated, changed = tb.apply_devanagari_to_bhajan_doc(
            doc, ["गणाधिपतये पाहि माम्", "गिरिजा सुत रक्ष माम्"]
        )
        self.assertTrue(changed)
        self.assertEqual(len(updated["lyricsSets"]), 2)
        self.assertEqual(updated["lyricsSets"][1]["lines"][1], "गिरिजा सुत रक्ष माम्")
        self.assertEqual(
            updated["lyricsSets"][1]["sourceHash"],
            tb.compute_source_lyrics_hash(doc["lyricsSets"][0]["lines"]),
        )

    def test_curated_native_script_is_never_overwritten_when_roman_changes(self) -> None:
        curated_deva_doc = {
            "id": "b-curated-deva",
            "language": "Sanskrit / Hindi",
            "trackType": "bhajan",
            "lyricsSets": [
                {"language": "Sanskrit / Hindi", "script": "roman", "lines": ["Sai Ram Edited"]},
                {
                    "language": "Sanskrit / Hindi (Devanagari)",
                    "script": "devanagari",
                    "lines": ["साईं राम"],
                    "source": "curated",
                },
            ],
        }
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(curated_deva_doc))
        updated, changed = tb.apply_devanagari_to_bhajan_doc(curated_deva_doc, ["साईं राम एडिटेड"])
        self.assertFalse(changed)
        self.assertEqual(len(updated["lyricsSets"]), 2)
        self.assertEqual(updated["lyricsSets"][1]["lines"], ["साईं राम"])

        curated_jp_doc = {
            "id": "b-curated-jp",
            "language": "Japanese",
            "trackType": "bhajan",
            "lyricsSets": [
                {"language": "Japanese", "script": "roman", "lines": ["Ai no Hikari Edited"]},
                {
                    "language": "Japanese (日本語)",
                    "script": "japanese",
                    "lines": ["愛の光"],
                    "source": "curated",
                },
            ],
        }
        self.assertFalse(tb.is_eligible_for_japanese_transliteration(curated_jp_doc))
        updated_jp, changed_jp = tb.apply_japanese_to_bhajan_doc(curated_jp_doc, ["愛の光 編集"])
        self.assertFalse(changed_jp)
        self.assertEqual(updated_jp["lyricsSets"][1]["lines"], ["愛の光"])

    def test_pipeline_jp_limit_and_pinned_ids_order(self) -> None:
        fake_docs = [
            {
                "id": "a-hindi",
                "title": "A Hindi",
                "language": "Sanskrit / Hindi",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Original", "script": "roman", "lines": ["Om Sai Ram"]}],
            },
            {
                "id": "jagadodharini-mata-durga-jagadodharini-ma",
                "title": "Jagadodharini Mata Durga",
                "language": "Sanskrit / Hindi",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Original", "script": "roman", "lines": ["Jagadodharini Mata Durga"]}],
            },
            {
                "id": "jp-1",
                "title": "JP 1",
                "language": "Japanese",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Japanese", "script": "roman", "lines": ["Ai no Hikari"]}],
            },
            {
                "id": "jp-2",
                "title": "JP 2",
                "language": "Japanese",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Japanese", "script": "roman", "lines": ["Kami no Ai"]}],
            },
        ]
        orig_loader = tb._load_all_docs_rest
        tb._load_all_docs_rest = lambda *args, **kwargs: list(fake_docs)
        try:
            res = tb.run_transliteration_pipeline(
                source="rest",
                mode="all",
                limit=1,
                jp_limit=1,
                pinned_ids=["jagadodharini-mata-durga-jagadodharini-ma"],
                transliterate_fn=lambda batch: {
                    row["id"]: (
                        ["जगदोद्धारिणी माता दुर्गा"]
                        if row["id"].startswith("jagad")
                        else ["ओम् साईं राम"]
                    )
                    for row in batch
                },
                japanese_transliterate_fn=lambda batch: {row["id"]: ["愛の光"] for row in batch},
            )
        finally:
            tb._load_all_docs_rest = orig_loader

        self.assertEqual(res["totalEligibleIndic"], 2)
        self.assertEqual(res["totalEligibleJapanese"], 2)
        self.assertEqual(res["processedEligible"], 2)
        preview_ids = [row["id"] for row in res["preview"]]
        self.assertEqual(preview_ids, ["jagadodharini-mata-durga-jagadodharini-ma", "jp-1"])
        self.assertEqual(res["preview"][0]["reason"], "missing_script")

    def test_verify_roundtrip_handles_devanagari_spelling_and_boilerplate_filter(self) -> None:
        # Authentic Sai/Hindi/Sanskrit lines with anusvara, ng/ny clusters, vocalic ri, and E/I vowels
        roman = [
            "Aao Aao Ganapathi Deva",
            "Aao Aao Sai Guru Deva",
            "Eshwari Nandana Gajamukha Deva",
            "Hrudaya Vihari Shankara Narayana",
        ]
        deva = [
            "आओ आओ गणपति देव",
            "आओ आओ साईं गुरु देव",
            "ईश्वरी नन्दन गजमुख देव",
            "हृदय विहारी शङ्कर नारायण",
        ]
        ok, sim, reason = tb.verify_devanagari_transliteration(roman, deva, min_sim=0.80)
        self.assertTrue(ok, f"Expected pass with roundtrip normalization, got {reason} ({sim})")
        self.assertGreaterEqual(sim, 0.85)

        ma_ok, ma_sim, ma_reason = tb.verify_devanagari_transliteration(
            ["Jagadodharini Mata Durga Jagadodharini Ma"],
            ["जगदोद्धारिणी माता दुर्गा जगदोद्धारिणी माँ"],
            min_sim=0.80,
        )
        self.assertTrue(ma_ok, f"Expected माँ to match Ma, got {ma_reason} ({ma_sim})")
        self.assertGreaterEqual(ma_sim, 0.85)

        swaroop_ok, swaroop_sim, swaroop_reason = tb.verify_devanagari_transliteration(
            ["Gnana Pradayini Jyothi Swaroopini", "Omkara Roopini Hey Sai Roopini"],
            ["ज्ञान प्रदायिनि ज्योति स्वरूपिणि", "ओंकार रूपिणि हे साइ रूपिणि"],
            min_sim=0.80,
        )
        self.assertTrue(
            swaroop_ok,
            f"Expected Swaroopini/Gnana/Omkara/Hey to pass round-trip check, got {swaroop_reason} ({swaroop_sim})",
        )
        self.assertGreaterEqual(swaroop_sim, 0.85)

        wrong_ok, wrong_sim, _ = tb.verify_devanagari_transliteration(
            roman, ["कमल नयन भगवान", "कृष्ण गोपाल", "जय राम जय", "हरि नाम बोलो"], min_sim=0.80
        )
        self.assertFalse(wrong_ok)
        self.assertLess(wrong_sim, 0.50)

        doc_with_cta = {
            "id": "cta-bhajan",
            "language": "Sanskrit / Hindi",
            "lyricsSets": [
                {
                    "language": "Sanskrit / Hindi",
                    "script": "roman",
                    "lines": [
                        "Amba Bhavani Tribhuvana Mohini",
                        "To learn this bhajan line by line, click on the link  below:",
                    ],
                }
            ],
        }
        extracted = tb.extract_primary_roman_lyrics(doc_with_cta)
        self.assertEqual(extracted, ["Amba Bhavani Tribhuvana Mohini"])

    def test_prompt_heuristics_and_retry_helper(self) -> None:
        prompt = tb.build_transliteration_prompt(
            [
                {
                    "id": "jagadodharini",
                    "title": "Jagadodharini Mata",
                    "lines": ["Jagadodharini Mata Durga Jagadodharini Ma"],
                }
            ]
        )
        self.assertIn("जगदोद्धारिणि", prompt)
        self.assertIn("नारायण", prompt)
        self.assertIn("Narayana", prompt)
        self.assertIn("राम्", prompt)
        self.assertIn("Ram", prompt)
        self.assertIn("रामा", prompt)

        attempts = {"n": 0}

        def flaky_batch(items):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise RuntimeError("transient 503")
            return {items[0]["id"]: ["जगदोद्धारिणि माता दुर्गा जगदोद्धारिणि मा"]}

        res = tb._call_batch_with_retry(
            flaky_batch,
            [{"id": "jagadodharini", "lines": ["Jagadodharini Mata Durga Jagadodharini Ma"]}],
            retries=3,
            sleep_fn=lambda _: None,
        )
        self.assertEqual(attempts["n"], 2)
        self.assertEqual(res["jagadodharini"], ["जगदोद्धारिणि माता दुर्गा जगदोद्धारिणि मा"])

    def test_spend_cap_circuit_breaker_halts_immediately_without_retries(self) -> None:
        quota_attempts = {"n": 0}

        def spend_cap_fail(_items):
            quota_attempts["n"] += 1
            raise RuntimeError("Error code: 429 - Your project has exceeded its monthly spending cap.")

        with self.assertRaises(tb.QuotaExhaustedError):
            tb._call_batch_with_retry(
                spend_cap_fail,
                [{"id": "b1", "lines": ["Sai Ram"]}],
                retries=3,
                sleep_fn=lambda _: None,
            )
        self.assertEqual(quota_attempts["n"], 1)

        fake_docs = [
            {
                "id": "b-1",
                "title": "B 1",
                "language": "Sanskrit / Hindi",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Original", "script": "roman", "lines": ["Om Sai Ram"]}],
            },
            {
                "id": "b-2",
                "title": "B 2",
                "language": "Sanskrit / Hindi",
                "trackType": "bhajan",
                "lyricsSets": [{"language": "Original", "script": "roman", "lines": ["Jaya Sai Ram"]}],
            },
        ]
        orig_loader = tb._load_all_docs_rest
        tb._load_all_docs_rest = lambda *args, **kwargs: list(fake_docs)
        try:
            call_count = {"n": 0}

            def first_ok_second_quota(batch):
                call_count["n"] += 1
                if call_count["n"] == 1:
                    return {batch[0]["id"]: ["ओम् साईं राम्"]}
                raise RuntimeError("Your project has exceeded its monthly spending cap.")

            out = tb.run_transliteration_pipeline(
                source="rest",
                mode="sanskrit_hindi",
                limit=2,
                batch_size=1,
                workers=1,
                transliterate_fn=first_ok_second_quota,
            )
        finally:
            tb._load_all_docs_rest = orig_loader

        self.assertTrue(out["stoppedByQuota"])
        self.assertEqual(out["verifiedCount"], 1)
        self.assertEqual(out["rejectedCount"], 0)

    def test_economic_defaults_402_breaker_and_persistent_rejection_skip(self) -> None:
        self.assertEqual(tb.DEFAULT_MODEL, "gemini-3.8-flash")
        self.assertEqual(tb.DEFAULT_SERVICE_TIER, "flex")
        self.assertEqual(tb.DEFAULT_THINKING_LEVEL, "medium")
        self.assertEqual(tb._resolve_thinking_level("gemini-3.5-flash-lite", "minimal"), "minimal")
        self.assertEqual(tb._resolve_thinking_level("gemini-4-hydrogen", "minimal"), "low")
        self.assertIsNone(tb._resolve_thinking_level("gemini-3.5-flash-lite", "none"))

        payment_err = RuntimeError(
            "APIStatusError: Error code: 402 - {'error': {'message': 'Your prepayment credits are depleted.', 'code': 'payment_required'}}"
        )
        self.assertTrue(tb._is_hard_quota_error(payment_err))

        roman = ["Om Sai Ram Jaya Sai Ram"]
        doc = {
            "id": "b-mixed",
            "title": "B Mixed",
            "language": "Sanskrit / Hindi",
            "trackType": "bhajan",
            "lyricsSets": [{"language": "Sanskrit / Hindi", "script": "roman", "lines": roman}],
        }
        src_hash = tb.compute_source_lyrics_hash(roman)
        rejected_doc, changed = tb.mark_transliteration_rejected(
            doc, "devanagari", src_hash, "low_devanagari_ratio:0.45", 0.42
        )
        self.assertTrue(changed)
        self.assertFalse(tb.is_eligible_for_devanagari_transliteration(rejected_doc))
        self.assertTrue(tb.is_eligible_for_devanagari_transliteration(rejected_doc, retry_rejected=True))

        # Editing lyrics produces a new hash and re-enables eligibility
        edited_doc = dict(rejected_doc)
        edited_doc["lyricsSets"] = [
            {"language": "Sanskrit / Hindi", "script": "roman", "lines": ["Om Sai Ram Parthi Maheshwara"]}
        ]
        self.assertTrue(tb.is_eligible_for_devanagari_transliteration(edited_doc))

        # Succeeding later clears the persistent rejection entry
        healed_doc, healed = tb.apply_devanagari_to_bhajan_doc(rejected_doc, ["ओम् साईं राम् जय साईं राम्"])
        self.assertTrue(healed)
        self.assertNotIn("devanagari", healed_doc.get("translitRejected", {}))

    def test_indic_languages_eligible_for_devanagari_while_non_indic_excluded(self) -> None:
        roman = ["Om Sai Ram Jaya Sai Ram", "Parthi Pureesha Sai Maheshwara"]
        for lang in ("Tamil", "Telugu", "Kannada", "Malayalam", "Marathi", "Punjabi", "Bengali", "Hindi / Telugu"):
            doc = {
                "id": f"bhajan-{lang.lower().replace(' ', '-')}",
                "title": f"Test {lang}",
                "language": lang,
                "trackType": "bhajan",
                "lyricsSets": [{"language": lang, "script": "roman", "lines": roman}],
            }
            self.assertTrue(
                tb.is_eligible_for_devanagari_transliteration(doc),
                f"Expected {lang} bhajan to be eligible for Devanagari transliteration",
            )
            applied, changed = tb.apply_devanagari_to_bhajan_doc(
                doc, ["ओम् साईं राम् जय साईं राम्", "पर्थी पुरीश साईं महेश्वरा"]
            )
            self.assertTrue(changed)
            deva_sets = [ls for ls in applied["lyricsSets"] if ls.get("script") == "devanagari"]
            self.assertEqual(len(deva_sets), 1)
            expected_label = (
                "Sanskrit / Hindi (Devanagari)"
                if ("hindi" in lang.lower() or "sanskrit" in lang.lower())
                else "Devanagari"
            )
            self.assertEqual(deva_sets[0]["language"], expected_label)
            self.assertEqual(deva_sets[0]["source"], "ai_transliterated")

        for non_indic in ("English", "Spanish", "Japanese", "Chinese"):
            doc = {
                "id": f"bhajan-{non_indic.lower()}",
                "title": f"Test {non_indic}",
                "language": non_indic,
                "trackType": "bhajan",
                "lyricsSets": [{"language": non_indic, "script": "roman", "lines": roman}],
            }
            self.assertFalse(
                tb.is_eligible_for_devanagari_transliteration(doc),
                f"Expected {non_indic} bhajan NOT to be eligible for Devanagari transliteration",
            )

        jp_doc = {
            "id": "bhajan-jp-1",
            "title": "Test Japanese",
            "language": "Japanese",
            "trackType": "bhajan",
            "lyricsSets": [{"language": "Japanese", "script": "roman", "lines": roman}],
        }
        self.assertTrue(tb.is_eligible_for_japanese_transliteration(jp_doc))


if __name__ == "__main__":
    unittest.main()
