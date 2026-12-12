from __future__ import annotations

import sys
from pathlib import Path
import unittest

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import check_duplicates as dc  # noqa: E402
import phonetics  # noqa: E402


def _make_doc(
    doc_id: str,
    title: str,
    *,
    metadata_source: str = "sairhythms_verified",
    lines: list[str] | None = None,
    recordings: list[dict] | None = None,
    slug_aliases: list[str] | None = None,
    bhajami_override: bool = False,
    raga_name: str | None = None,
    track_type: str | None = None,
) -> dict:
    return {
        "id": doc_id,
        "slug": doc_id,
        "title": title,
        "metadataSource": metadata_source,
        "bhajamiOverride": bhajami_override,
        **({"raga": {"name": raga_name}} if raga_name else {}),
        **({"trackType": track_type} if track_type else {}),
        "lyricsSets": (
            [{"language": "Roman", "script": "roman", "lines": lines}] if lines else []
        ),
        "recordings": recordings or [],
        "slugAliases": slug_aliases or [],
    }


class DuplicateCheckerTests(unittest.TestCase):
    def test_edit_proximity_and_phonetic_near_duplicate_caught(self) -> None:
        prox, dist = dc.edit_proximity("sundara vinayaka", "sundara vinaayaka")
        self.assertGreater(prox, 0.85)
        self.assertEqual(dist, 1)

        docs = [
            _make_doc(
                "shiva-shambho-mahadeva",
                "Shiva Shambho Mahadeva",
                metadata_source="sairhythms_verified",
                lines=[
                    "Shiva Shambho Mahadeva",
                    "Gangaadhara Hara Gauri Shiva",
                    "Nandi Vahana Naaga Bhooshana",
                ],
                recordings=[{"id": "rec_sr_1", "collection": "sairhythms_ref"}],
            ),
            _make_doc(
                "yt_siva_sambo",
                "Siva Sambo Mahadeva | Prasanthi Mandir Live",
                metadata_source="youtube_sss_bhajans",
                lines=[],
                recordings=[{"id": "yt_1", "collection": "youtube_sss_bhajans", "youtubeVideoId": "yt1"}],
            ),
        ]

        report = dc.scan_catalog_duplicates(docs, min_score=0.78)
        self.assertEqual(report["flaggedPairs"], 1)
        pair = report["pairs"][0]
        self.assertEqual(pair["targetId"], "shiva-shambho-mahadeva")
        self.assertEqual(pair["sourceId"], "yt_siva_sambo")
        self.assertGreaterEqual(pair["score"], 0.78)

    def test_full_lyrics_veto_prevents_merging_distinct_bhajans_sharing_opening_line(self) -> None:
        docs = [
            _make_doc(
                "subrahmanyam-one",
                "Subrahmanyam Subrahmanyam",
                lines=[
                    "Subrahmanyam Subrahmanyam",
                    "Shanmukhanatha Subrahmanyam",
                    "Shiva Shiva Shiva Shiva Subrahmanyam",
                    "Hara Hara Hara Hara Subrahmanyam",
                ],
            ),
            _make_doc(
                "subrahmanyam-two",
                "Subrahmanyam Subrahmanyam",
                metadata_source="sssmediacentre_verified",
                lines=[
                    "Subrahmanyam Subrahmanyam",
                    "Valli Manohara Subrahmanyam",
                    "Mayoora Vahana Subrahmanyam",
                    "Palani Andava Subrahmanyam",
                ],
            ),
        ]

        report = dc.scan_catalog_duplicates(docs, min_score=0.78)
        self.assertEqual(report["flaggedPairs"], 0)
        self.assertGreaterEqual(report["vetoedDifferentLyrics"], 1)

    def test_lyrics_confirmed_cross_title_duplicate_is_caught(self) -> None:
        shared_lines = [
            "Manasa Bhajare Guru Charanam",
            "Dusthara Bhava Sagara Tharanam",
            "Guru Maharaj Guru Jai Jai",
            "Sai Natha Sadguru Jai Jai",
        ]
        docs = [
            _make_doc(
                "manasa-bhajare-guru-charanam",
                "Manasa Bhajare Guru Charanam",
                metadata_source="sairhythms_verified",
                lines=shared_lines,
            ),
            _make_doc(
                "yt_guru_maharaj",
                "Manasa Bhajarey Guru Charanam Sai Baba",
                metadata_source="youtube_prasanthi_mandir_live",
                lines=shared_lines,
                recordings=[{"id": "yt_g1", "youtubeVideoId": "g1"}],
            ),
        ]

        report = dc.scan_catalog_duplicates(docs, min_score=0.78)
        self.assertEqual(report["flaggedPairs"], 1)
        self.assertEqual(report["pairs"][0]["targetId"], "manasa-bhajare-guru-charanam")
        self.assertEqual(report["pairs"][0]["sourceId"], "yt_guru_maharaj")

    def test_respects_do_not_merge_pairs_and_slug_aliases_and_instrumental_veto(self) -> None:
        docs = [
            _make_doc("song-a", "Govinda Krishna Jai", metadata_source="sairhythms_verified"),
            _make_doc("song-b", "Govinda Krishna Jai", metadata_source="youtube_sss_bhajans"),
            _make_doc(
                "song-c",
                "Govinda Krishna Jai",
                metadata_source="youtube_sss_bhajans",
                slug_aliases=["song-a"],
            ),
            _make_doc(
                "song-instr",
                "Govinda Krishna Jai (Veena Instrumental)",
                metadata_source="youtube_sss_bhajans",
            ),
        ]
        dnm = [phonetics.make_do_not_merge_key("song-a", "song-b")]

        report = dc.scan_catalog_duplicates(docs, do_not_merge_pairs=dnm, min_score=0.78)
        # song-a vs song-b blocked by doNotMergePairs; song-c aliased to song-a; song-instr vetoed vs vocals.
        # Only song-b vs song-c (two vocal YouTube stubs) remains unblocked.
        flagged_pairs = {(p["targetId"], p["sourceId"]) for p in report["pairs"]}
        self.assertNotIn(("song-a", "song-b"), flagged_pairs)
        self.assertNotIn(("song-a", "song-c"), flagged_pairs)
        self.assertFalse(any("song-instr" in pair for pair in flagged_pairs))
        self.assertGreaterEqual(report["skippedDoNotMerge"], 1)
        self.assertGreaterEqual(report["skippedAliased"], 1)

    def test_cluster_collapse_points_all_cluster_members_to_single_canonical_root(self) -> None:
        lyrics = [
            "Durga Bhavani Ma Jaya Jaya Sai Ma",
            "Kali Kapalini Ma Jaya Jaya Sai Ma",
            "Parama Shivani Ma Jaya Jaya Sai Ma",
            "Jagadoddharini Ma Jaya Jaya Sai Ma",
        ]
        docs = [
            _make_doc(
                "durga-bhavani-ma-jaya-jaya",
                "Durga Bhavani Ma Jaya Jaya",
                metadata_source="sairhythms_verified",
                lines=lyrics,
                recordings=[{"id": "sair_1", "collection": "sairhythms_ref", "externalUrl": "https://sair/1.mp3"}],
            ),
            _make_doc(
                "durga-sssmc",
                "Durga Bhavani Ma Jaya Jaya Sai Ma",
                metadata_source="sssmediacentre_verified",
                lines=lyrics,
                recordings=[{"id": "sssmc_1", "collection": "sssmediacentre_bhajan_a_day", "externalUrl": "https://sssmc/1.mp3"}],
            ),
            _make_doc(
                "yt_stub_empty",
                "Durga Bhavani Ma Jaya Jaya Sai Ma",
                metadata_source="youtube_sss_bhajans",
                lines=[],
                recordings=[{"id": "yt_1", "youtubeVideoId": "vid1"}],
            ),
        ]

        report = dc.scan_catalog_duplicates(docs, min_score=0.78)
        by_src = {}
        for p in report["pairs"]:
            by_src.setdefault(p["sourceId"], []).append(p["targetId"])

        # Both SSSMC and the YouTube stub collapse onto the single Sai Rhythms canonical target
        self.assertEqual(by_src.get("durga-sssmc"), ["durga-bhavani-ma-jaya-jaya"])
        self.assertEqual(by_src.get("yt_stub_empty"), ["durga-bhavani-ma-jaya-jaya"])
        self.assertEqual(report["flaggedPairs"], 2)

    def test_clearance_log_vetoes_different_raga_namavali_vs_stanza_and_generic_karaoke(self) -> None:
        shared_lines = [
            "Gajavadana Gananatha Natha",
            "Gowri Vara Tanaya Gunaalaya",
            "Vidya Dayaka Buddhi Pradayaka",
            "Siddhi Vinayaka Hey Shubha Dayaka",
        ]
        docs = [
            # Same lyrics but distinct specific Ragas -> MUST be vetoed (never merged)
            _make_doc(
                "gajavadana-hamsanandi",
                "Gajavadana Gananatha Natha",
                raga_name="Hamsanandi",
                lines=shared_lines,
            ),
            _make_doc(
                "gajavadana-shankarabharanam",
                "Gajavadana Gananatha Natha",
                raga_name="Shankarabharanam",
                lines=shared_lines,
            ),
            # 1-line namavali vs multi-stanza bhajan -> MUST be vetoed
            _make_doc(
                "rama-lakshmana-1line",
                "Rama Lakshmana Janaki Jai Bolo",
                lines=["Rama Lakshmana Janaki Jai Bolo Hanuman Ki"],
            ),
            _make_doc(
                "rama-lakshmana-multi",
                "Rama Lakshmana Janaki Jai Bolo",
                lines=[
                    "Rama Lakshmana Janaki Jai Bolo Hanuman Ki",
                    "Jai Bolo Hanuman Ki Siyavara Ramachandra Ki",
                    "Pavana Tanaya Sankata Harana Mangala Murti Roop",
                    "Ram Lakhan Sita Sahita Hriday Basahu Sura Bhoop",
                ],
            ),
            # Generic Karaoke stubs or special trackTypes -> MUST never collide
            _make_doc("k1", "Karaoke", metadata_source="youtube_sss_bhajans"),
            _make_doc("k2", "Karaoke", metadata_source="youtube_sss_bhajans"),
            _make_doc(
                "inst1",
                "Om Namah Shivaya",
                metadata_source="youtube_sss_bhajans",
                track_type="instrumental",
            ),
            _make_doc(
                "vocal1",
                "Om Namah Shivaya",
                metadata_source="sairhythms_verified",
            ),
        ]

        report = dc.scan_catalog_duplicates(docs, min_score=0.78)
        self.assertEqual(report["flaggedPairs"], 0)
        self.assertGreaterEqual(report["vetoedDifferentLyrics"], 2)

    def test_raga_normalization_and_shared_recording_different_bhajan_veto(self) -> None:
        # Space/tilde variants are compatible; genuinely distinct ragas are not
        self.assertTrue(dc._are_ragas_compatible("Shankara Bharanam", "~ Shankarabharanam / Bilawal"))  # noqa: SLF001
        self.assertTrue(dc._are_ragas_compatible("Nata Bhairavi", "~ Natabhairavi"))  # noqa: SLF001
        self.assertFalse(dc._are_ragas_compatible("Chakravakam", "Charukeshi"))  # noqa: SLF001
        self.assertFalse(dc._are_ragas_compatible("Desh", "Miyan ki Malhar"))  # noqa: SLF001

        shared_vid = {
            "id": "yt_multi_session",
            "collection": "youtube_prasanthi_mandir_live",
            "youtubeVideoId": "multiSess123",
            "label": "Mandir Live Session",
            "embeddable": True,
        }
        doc_a = _make_doc(
            "daya-nidhey",
            "Daya Nidhey Hari Narayana",
            lines=[
                "Daya Nidhey Hari Narayana",
                "Karuna Sagara Sai Narayana",
                "Bhava Bhaya Harana Sai Narayana",
            ],
            recordings=[shared_vid],
        )
        doc_b = _make_doc(
            "om-bhagawan",
            "Om Bhagawan Sri Sathya Sai",
            lines=[
                "Om Bhagawan Sri Sathya Sai",
                "Prasanthi Nilaya Deva Deva",
                "Parthi Pureeshwara Sai Deva",
            ],
            recordings=[shared_vid],
        )
        pa = dc.prepare_bhajan(doc_a)
        pb = dc.prepare_bhajan(doc_b)
        assert pa is not None and pb is not None
        res = dc.evaluate_duplicate_pair(pa, pb, min_score=0.78)
        self.assertEqual(res["status"], "vetoed")
        self.assertEqual(res["reason"], "shared_recording_different_bhajans")

    def test_auto_resolver_preferences_and_safety_gates(self) -> None:
        import auto_resolve_duplicates as ar

        # Recording priority: sss_audio > sss_video > mandir_video > sairhythms_audio > sairhythms_video (skipping karaoke)
        recs = [
            {
                "id": "sair_karaoke",
                "collection": "sairhythms_ref",
                "label": "Sai Rhythms Gents_Karaoke_C.mp3",
                "externalUrl": "https://sairhythms.sathyasai.org/audio/k.mp3",
            },
            {
                "id": "sair_yt",
                "collection": "sairhythms_ref",
                "label": "Sai Rhythms Reference Video",
                "youtubeVideoId": "sharedVid1",
                "embeddable": True,
            },
            {
                "id": "sair_mp3",
                "collection": "sairhythms_ref",
                "label": "Sai Rhythms Reference MP3",
                "externalUrl": "https://sairhythms.sathyasai.org/audio/ref.mp3",
            },
            {
                "id": "yt_mandir",
                "collection": "youtube_prasanthi_mandir_live",
                "youtubeVideoId": "mandir1",
                "label": "Mandir Video",
                "embeddable": True,
            },
            {
                "id": "yt_sss",
                "collection": "youtube_sss_bhajans",
                "youtubeVideoId": "sharedVid1",
                "label": "SSS Bhajans Video",
                "embeddable": True,
            },
            {
                "id": "sssmc_1",
                "collection": "sssmediacentre_bhajan_a_day",
                "externalUrl": "https://content.sssmediacentre.org/audio/a.mp3",
                "label": "SSS Media Centre Audio",
            },
        ]
        self.assertEqual(ar.pick_default_recording(recs), ("sssmc_1", "sss_audio"))
        self.assertEqual(
            ar.pick_default_recording([r for r in recs if r["id"] != "sssmc_1"]),
            ("yt_sss", "sss_video"),
        )
        self.assertEqual(
            ar.pick_default_recording([r for r in recs if r["id"] not in ("sssmc_1", "yt_sss")]),
            ("yt_mandir", "mandir_video"),
        )
        self.assertEqual(
            ar.pick_default_recording([r for r in recs if r["collection"] == "sairhythms_ref"]),
            ("sair_mp3", "sairhythms_audio"),
        )
        self.assertEqual(
            ar.pick_default_recording([recs[0], recs[1]]),
            ("sair_yt", "sairhythms_video"),
        )
        # Deduplicating same youtubeVideoId replaces sairhythms_ref with higher-tier youtube_sss_bhajans
        deduped_recs, chosen_id, chosen_tier = ar.dedupe_and_order_recordings([recs[1], recs[2]], [recs[4]])
        self.assertEqual(chosen_id, "yt_sss")
        self.assertEqual(chosen_tier, "sss_video")
        self.assertEqual(len(deduped_recs), 2)

        # Evaluate high-confidence vocal duplicate -> AUTO_MERGE with sss_video over sair_mp3
        base_lines = [
            "Veera Dheera Shoora Hanuman Ki Jai",
            "Rama Dootha Pavana Kumara Hanuman Ki Jai",
            "Sankata Harana Mangala Karana Hanuman Ki Jai",
        ]
        tgt_vocal = {
            "id": "veera-dheera-hanuman",
            "slug": "veera-dheera-hanuman",
            "title": "Veera Dheera Shoora Hanuman Ki",
            "deity": "Anjaneya",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "raga": {"name": "Shankarabharanam / Bilawal"},
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": base_lines}],
            "recordings": [recs[1], recs[2]],
        }
        src_dup = {
            "id": "yt_hanuman_dup",
            "slug": "yt_hanuman_dup",
            "title": "Veera Dheera Shoora Hanuman Ki Jai",
            "deity": "Rama",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "needs_verification",
            "raga": {"name": "Shankara Bharanam"},
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": base_lines}],
            "recordings": [recs[4]],
            "matchCandidates": [
                {"targetBhajanId": "veera-dheera-hanuman", "score": 1.0, "reason": "proximity+lyrics"}
            ],
        }
        # Instrumental source targeting vocal bhajan -> KEEP_DISTINCT_SPECIAL
        src_inst = {
            "id": "yt_inst_veena",
            "slug": "yt_inst_veena",
            "title": "Veera Dheera Shoora Hanuman Ki (Instrumental Veena)",
            "trackType": "instrumental",
            "matchStatus": "needs_verification",
            "lyricsMissing": True,
            "lyricsSets": [],
            "recordings": [{"id": "yt_v", "collection": "youtube_sss_bhajans", "youtubeVideoId": "v1"}],
            "matchCandidates": [
                {"targetBhajanId": "veera-dheera-hanuman", "score": 0.99, "reason": "title_proximity"}
            ],
        }
        # Genuine different raga -> MANUAL_REVIEW
        tgt_charukeshi = {
            **tgt_vocal,
            "id": "lambodara-charukeshi",
            "slug": "lambodara-charukeshi",
            "title": "Lambodhara Gananatha Gajanana",
            "raga": {"name": "Charukeshi"},
        }
        src_chakravakam = {
            **src_dup,
            "id": "src-chakravakam",
            "title": "Lambodara Gananatha Gajanana",
            "raga": {"name": "Chakravakam"},
            "matchCandidates": [
                {"targetBhajanId": "lambodara-charukeshi", "score": 0.99, "reason": "proximity+lyrics"}
            ],
        }
        # Lyrics-less source -> MANUAL_REVIEW
        src_nolyrics = {
            "id": "src-nolyrics",
            "slug": "src-nolyrics",
            "title": "Veera Dheera Shoora Hanuman Ki",
            "matchStatus": "needs_verification",
            "lyricsMissing": True,
            "lyricsSets": [],
            "recordings": [recs[3]],
            "matchCandidates": [
                {"targetBhajanId": "veera-dheera-hanuman", "score": 1.0, "reason": "title_proximity"}
            ],
        }
        # Multi-candidate -> MANUAL_REVIEW
        src_multi = {
            **src_dup,
            "id": "src-multi",
            "matchCandidates": [
                {"targetBhajanId": "veera-dheera-hanuman", "score": 1.0, "reason": "proximity+lyrics"},
                {"targetBhajanId": "lambodara-charukeshi", "score": 0.98, "reason": "proximity+lyrics"},
            ],
        }
        # Shared recording unrelated bhajans -> AUTO_KEEP_DISTINCT
        shared_rec = {"id": "shared_sess", "collection": "youtube_prasanthi_mandir_live", "youtubeVideoId": "sess99"}
        tgt_unrelated = {
            "id": "tgt-unrelated",
            "slug": "tgt-unrelated",
            "title": "Om Bhagawan Sri Sathya Sai",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": ["Om Bhagawan Sri Sathya Sai", "Prasanthi Nilaya Deva Deva"]}],
            "recordings": [shared_rec],
        }
        src_unrelated = {
            "id": "src-unrelated",
            "slug": "src-unrelated",
            "title": "Daya Nidhey Hari Narayana",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "needs_verification",
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": ["Daya Nidhey Hari Narayana", "Karuna Sagara Sai Narayana"]}],
            "recordings": [shared_rec],
            "matchCandidates": [
                {"targetBhajanId": "tgt-unrelated", "score": 1.0, "reason": "shared_recording_and_proximity"}
            ],
        }

        docs_map = {
            d["id"]: d
            for d in (
                tgt_vocal,
                src_dup,
                src_inst,
                tgt_charukeshi,
                src_chakravakam,
                src_nolyrics,
                src_multi,
                tgt_unrelated,
                src_unrelated,
            )
        }

        res_merge = ar.evaluate_queue_item(src_dup, docs_map)
        self.assertEqual(res_merge["action"], ar.ACTION_AUTO_MERGE)
        self.assertEqual(res_merge["defaultRecordingId"], "yt_sss")
        self.assertEqual(res_merge["targetPatch"]["deity"], "Hanuman")

        res_inst = ar.evaluate_queue_item(src_inst, docs_map)
        self.assertEqual(res_inst["action"], ar.ACTION_KEEP_DISTINCT_SPECIAL)
        self.assertEqual(res_inst["sourcePatch"]["trackType"], "instrumental")
        self.assertFalse(res_inst["sourcePatch"]["lyricsMissing"])

        res_raga = ar.evaluate_queue_item(src_chakravakam, docs_map)
        self.assertEqual(res_raga["action"], ar.ACTION_MANUAL_REVIEW)
        self.assertEqual(res_raga["reason"], "different_raga")

        res_nolyr = ar.evaluate_queue_item(src_nolyrics, docs_map)
        self.assertEqual(res_nolyr["action"], ar.ACTION_MANUAL_REVIEW)
        self.assertEqual(res_nolyr["reason"], "source_missing_lyrics")

        res_multi = ar.evaluate_queue_item(src_multi, docs_map)
        self.assertEqual(res_multi["action"], ar.ACTION_MANUAL_REVIEW)
        self.assertEqual(res_multi["reason"], "multiple_competing_targets")

        # One-line repeat chant ("...(4)") vs wrapped 4-line repeat -> AUTO_MERGE;
        # vs multi-stanza bhajan -> AUTO_KEEP_DISTINCT
        tgt_repeat = {
            "id": "rama-lakshmana-repeat",
            "slug": "rama-lakshmana-repeat",
            "title": "Rama Lakshmana Janaki Jai Bolo",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": ["Rama Lakshmana Janaki Jai Bolo Hanuman Ki (4)"]}],
            "recordings": [recs[2]],
        }
        src_repeat = {
            "id": "yt_repeat_4",
            "slug": "yt_repeat_4",
            "title": "Rama Lakshmana Janaki Jai Bolo Hanuman Ki",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "needs_verification",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Rama Lakshmana Janaki",
                        "Jai Bolo Hanuman Ki",
                        "Rama Lakshmana Janaki",
                        "Jai Bolo Hanuman Ki",
                    ],
                }
            ],
            "recordings": [recs[4]],
            "matchCandidates": [
                {"targetBhajanId": "rama-lakshmana-repeat", "score": 0.96, "reason": "title_proximity"}
            ],
        }
        res_shared = ar.evaluate_queue_item(src_unrelated, docs_map)
        self.assertEqual(res_shared["action"], ar.ACTION_AUTO_KEEP_DISTINCT)
        self.assertEqual(res_shared["reason"], "shared_recording_different_bhajans")

        repeat_map = {**docs_map, "rama-lakshmana-repeat": tgt_repeat, "yt_repeat_4": src_repeat}
        res_repeat = ar.evaluate_queue_item(src_repeat, repeat_map)
        self.assertEqual(res_repeat["action"], ar.ACTION_AUTO_MERGE)
        self.assertEqual(res_repeat["defaultRecordingId"], "yt_sss")

        # Second-pass checks: language guard + high-lyrics truncated title + near-exact title >=0.70 lyrics
        self.assertFalse(ar._are_languages_compatible("Spanish", "Sanskrit / Hindi"))  # noqa: SLF001
        self.assertTrue(ar._are_languages_compatible("", "Sanskrit / Hindi"))  # noqa: SLF001
        self.assertTrue(ar._are_languages_compatible("Sanskrit / Hindi", "Hindi"))  # noqa: SLF001

        shared_5_lines = [
            "Dum Dum Dum Dum Damaru Bajay",
            "Hara Hara Bhola Natha Shambho",
            "Gowri Natha Bhola Natha",
            "Parvati Pathey Hara Pashupathey",
            "Sai Natha Shambho Shiva Shankara",
        ]
        tgt_hindi = {
            "id": "dum-damaru-hindi",
            "slug": "dum-damaru-hindi",
            "title": "Dum Dum Dum Dum Damaru",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "raga": {"name": "Shankarabharanam / Bilawal"},
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": shared_5_lines}],
            "recordings": [recs[2]],
        }
        src_spanish = {
            "id": "dum-damaru-spanish",
            "slug": "dum-damaru-spanish",
            "title": "Dum Dum Dum Dum Toca Tu Tambor",
            "language": "Spanish",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "needs_verification",
            "raga": {"name": "Shankarabharanam / Bilawal"},
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": shared_5_lines}],
            "recordings": [recs[2]],
            "matchCandidates": [
                {"targetBhajanId": "dum-damaru-hindi", "score": 1.0, "reason": "proximity+lyrics"}
            ],
        }
        src_trunc_title = {
            "id": "yt_gangadhara_trunc",
            "slug": "yt_gangadhara_trunc",
            "title": "Gangadhara Hara Gangadhara",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "needs_verification",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Gangadhara Hara Gangadhara Hara Kailasa",
                        "Gowri Manohara Shiva Shankara",
                        "Nandi Vahana Nagabharana",
                    ],
                }
            ],
            "recordings": [recs[4]],
            "matchCandidates": [
                {"targetBhajanId": "gangadhara-kailasa", "score": 0.90, "reason": "proximity+lyrics"}
            ],
        }
        tgt_full_title = {
            "id": "gangadhara-kailasa",
            "slug": "gangadhara-kailasa",
            "title": "Gangadhara Hara Gangadhara Hara Kailasa Natha Bhava Shankara",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Gangadhara Hara Gangadhara Hara Kailasa",
                        "Gowri Manohara Shiva Shankara",
                        "Nandi Vahana Nagabharana",
                    ],
                }
            ],
            "recordings": [recs[2]],
        }
        src_pass2_72 = {
            "id": "src_pass2_72",
            "slug": "src_pass2_72",
            "title": "Veera Dheera Shoora Hanuman Ki Jai",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "needs_verification",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Veera Dheera Shoora Hanuman Ki Jai",
                        "Rama Dootha Pavana Kumara Hanuman Ki Jai",
                        "Sankata Harana Mangala Karana",
                        "Jai Bolo Bajranga Bali Ki Jai",
                    ],
                }
            ],
            "recordings": [recs[4]],
            "matchCandidates": [
                {"targetBhajanId": "veera-dheera-hanuman", "score": 0.96, "reason": "proximity+lyrics"}
            ],
        }
        pass2_map = {
            **docs_map,
            "dum-damaru-hindi": tgt_hindi,
            "dum-damaru-spanish": src_spanish,
            "gangadhara-kailasa": tgt_full_title,
            "yt_gangadhara_trunc": src_trunc_title,
            "src_pass2_72": src_pass2_72,
        }
        res_lang = ar.evaluate_queue_item(src_spanish, pass2_map)
        self.assertEqual(res_lang["action"], ar.ACTION_LINK_LANGUAGE_VERSIONS)
        self.assertEqual(res_lang["reason"], "different_language_edition")
        self.assertEqual(res_lang["sourcePatch"]["matchStatus"], "verified")
        self.assertEqual(len(res_lang["languageLinks"]), 2)
        self.assertEqual(len(res_lang["doNotMergeDocs"]), 1)

        # N-way cross-language aggregation & logged backfill test
        import json
        import tempfile

        src_english = {
            "id": "eng_drum",
            "slug": "eng_drum",
            "title": "Play The Drum",
            "language": "English",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "needs_verification",
            "lyricsSets": [{"language": "Roman", "script": "roman", "lines": shared_5_lines}],
            "recordings": [recs[4]],
            "matchCandidates": [{"targetBhajanId": "dum-damaru-hindi", "score": 0.90, "reason": "cross_lang"}],
        }
        tgt_doc_base = dict(pass2_map["dum-damaru-hindi"])
        tgt_doc_base["language"] = "Sanskrit / Hindi"
        nway_map = {**pass2_map, "dum-damaru-hindi": tgt_doc_base, "eng_drum": src_english}
        res_es = ar.evaluate_queue_item(src_spanish, nway_map)
        res_en = ar.evaluate_queue_item(src_english, nway_map)
        self.assertEqual(res_en["action"], ar.ACTION_LINK_LANGUAGE_VERSIONS)

        written_docs: dict[str, dict[str, object]] = {}

        class _FakeBatch:
            def __init__(self) -> None:
                self.ops: list[tuple[str, str, dict[str, object]]] = []

            def set(self, ref, data, merge=False):
                self.ops.append((ref.col_name, ref.doc_id, dict(data)))

            def delete(self, ref):
                pass

            def commit(self) -> None:
                for col, did, data in self.ops:
                    if col == "bhajans":
                        cur = written_docs.setdefault(did, {})
                        cur.update(data)
                self.ops.clear()

        class _FakeDocRef:
            def __init__(self, col_name: str, doc_id: str) -> None:
                self.col_name = col_name
                self.doc_id = doc_id

        class _FakeCol:
            def __init__(self, name: str) -> None:
                self.name = name

            def document(self, doc_id: str) -> _FakeDocRef:
                return _FakeDocRef(self.name, doc_id)

        class _FakeFS:
            def batch(self) -> _FakeBatch:
                return _FakeBatch()

            def collection(self, name: str) -> _FakeCol:
                return _FakeCol(name)

        with tempfile.TemporaryDirectory() as tmpdir:
            log_path = Path(tmpdir) / "clearance.jsonl"
            logged_docs = {
                **nway_map,
                "log_jp": {"id": "log_jp", "slug": "log_jp", "title": "O Bhagawan JP", "language": "Japanese"},
                "log_sa": {"id": "log_sa", "slug": "log_sa", "title": "O Bhagawan SA"},
            }
            log_path.write_text(
                json.dumps(
                    {
                        "id": "log_1",
                        "decision": "kept_distinct",
                        "sourceBhajanId": "log_jp",
                        "sourceTitle": "O Bhagawan JP",
                        "targetBhajanId": "log_sa",
                        "targetTitle": "O Bhagawan SA",
                        "adminNote": (
                            "They are same bhajan in different languages. keep them separate with a note; "
                            "Note: The Sanksrit version of the bhajan is here. or "
                            "Note: The Japanese version of the bhajan is here."
                        ),
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            logged_links = ar.collect_logged_language_link_patches(logged_docs, clearance_log_path=log_path)
            self.assertEqual(len(logged_links), 1)
            self.assertEqual(logged_links[0]["languagePatches"].get("log_sa"), "Sanskrit / Hindi")

            stats = ar.apply_resolutions_to_firestore(
                _FakeFS(),
                [res_es, res_en],
                docs_by_id=logged_docs,
                logged_links=logged_links,
                clearance_log_path=log_path,
            )
            self.assertEqual(stats["languageLinked"], 3)
            tgt_links = written_docs["dum-damaru-hindi"]["relatedLanguageVersions"]
            self.assertEqual({x["bhajanId"] for x in tgt_links}, {"dum-damaru-spanish", "eng_drum"})
            self.assertEqual(written_docs["log_sa"]["language"], "Sanskrit / Hindi")
            self.assertEqual(
                written_docs["log_jp"]["relatedLanguageVersions"][0]["language"],
                "Sanskrit / Hindi",
            )

            # Second pass after docs already carry the backfilled links & language should produce 0 writes
            logged_docs_after = {
                **logged_docs,
                "log_jp": {**logged_docs["log_jp"], **written_docs["log_jp"]},
                "log_sa": {**logged_docs["log_sa"], **written_docs["log_sa"]},
            }
            logged_links_after = ar.collect_logged_language_link_patches(
                logged_docs_after, clearance_log_path=log_path
            )
            stats_after = ar.apply_resolutions_to_firestore(
                _FakeFS(),
                [],
                docs_by_id=logged_docs_after,
                logged_links=logged_links_after,
                clearance_log_path=log_path,
            )
            self.assertEqual(stats_after["firestoreWrites"], 0)
            self.assertEqual(stats_after["languageLinked"], 0)

            # Firestore `doNotMergePairs` fallback should work even when JSONL log file is absent (e.g. CI runner)
            dnm_only_links = ar.collect_logged_language_link_patches(
                logged_docs,
                clearance_log_path=Path(tmpdir) / "missing.jsonl",
                dnm_docs=[
                    {
                        "entityA": "log_jp",
                        "entityB": "log_sa",
                        "note": "They are same bhajan in different languages. keep them separate.",
                    }
                ],
            )
            self.assertEqual(len(dnm_only_links), 1)
            self.assertEqual({dnm_only_links[0]["sourceId"], dnm_only_links[0]["targetId"]}, {"log_jp", "log_sa"})

        res_trunc = ar.evaluate_queue_item(src_trunc_title, pass2_map)
        self.assertEqual(res_trunc["action"], ar.ACTION_AUTO_MERGE)

        res_p2 = ar.evaluate_queue_item(src_pass2_72, pass2_map)
        self.assertEqual(res_p2["action"], ar.ACTION_AUTO_MERGE)

        # Regression test: yt_PtB-HTmV2bA ("Gauri Manohara Hey Nataraja" vs "Gowri Manohara Hey Nataraja")
        tgt_gowri = {
            "id": "gowri-manohara-hey-nataraja",
            "slug": "gowri-manohara-hey-nataraja",
            "title": "Gowri Manohara Hey Nataraja",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "raga": {"name": "Nata Bhairavi"},
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Gowri Manohara Hey Nataraja",
                        "Shiva Shiva Shankara Hey Shiva Raja",
                        "Pavana Charitha Paahi Mahesha",
                        "Paahi Mahesha Hey Jagadeesha",
                        "Karunamaya Prabho Hey Jagadeesha",
                    ],
                }
            ],
            "recordings": [recs[2]],
        }
        src_gauri = {
            "id": "yt_PtB-HTmV2bA",
            "slug": "yt_PtB-HTmV2bA",
            "title": "Gauri Manohara Hey Nataraja",
            "metadataSource": "youtube_prasanthi_mandir_live",
            "matchStatus": "needs_verification",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Gauri Manohara Hey Nataraja",
                        "Shiva Shiva Shankara Hey Shiva Raja",
                        "Pavana Charita Pahi Mahesha",
                        "Pahi Mahesha Hey Jagadeesha",
                        "Karunamaya Prabhu Hey Jagadeesha",
                    ],
                }
            ],
            "recordings": [recs[3]],
            "matchCandidates": [
                {
                    "targetBhajanId": "gowri-manohara-hey-nataraja",
                    "score": 0.899,
                    "reason": "proximity+lyrics (dist=2, prox=0.90, lyrics=0.74)",
                }
            ],
        }
        res_gauri = ar.evaluate_queue_item(
            src_gauri, {"gowri-manohara-hey-nataraja": tgt_gowri, "yt_PtB-HTmV2bA": src_gauri}
        )
        self.assertEqual(res_gauri["action"], ar.ACTION_AUTO_MERGE)
        self.assertIn("lyrics=1.00", res_gauri["lyricsCheck"])
        self.assertIn("title=1.00", res_gauri["lyricsCheck"])

        # Regression test: multi-Roman lyricsSets (Sanskrit/Hindi + Japanese) should not dilute overlap,
        # should keep only primary-language Roman lyrics in merged target, carry relatedLanguageVersions,
        # and repoint peer reverse links from deleted source ID to surviving target ID.
        tgt_namami = {
            "id": "tl2HLTTknGGs2ZlxGNP6",
            "slug": "tl2HLTTknGGs2ZlxGNP6",
            "title": "Hara Hara Hara Hara Namami Shankara",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "verified",
            "bhajamiOverride": True,
            "raga": {"name": "Mohanam"},
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Hara Hara Hara Hara Namami Shankara Bhaja Mana Sai Ram",
                        "Hara Hara Shiva Shiva Sadashiva Bhaja Mana Sai Ram",
                        "Shiva Shiva Shiva Shiva Sadashiva Bhaja Mana Sai Ram",
                    ],
                }
            ],
            "recordings": [recs[1]],
        }
        src_namami = {
            "id": "hara-hara-hara-hara-namami",
            "slug": "hara-hara-hara-hara-namami",
            "title": "Hara Hara Hara Hara Namami",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "needs_verification",
            "raga": {"name": "Mohanam / Bhoop"},
            "relatedLanguageVersions": [
                {
                    "bhajanId": "warera-wo-michibiku-guru-sai",
                    "title": "Warera wo Michibiku Guru Sai",
                    "language": "Japanese",
                }
            ],
            "lyricsSets": [
                {
                    "language": "Sanskrit / Hindi",
                    "script": "roman",
                    "lines": [
                        "Hara Hara Hara Hara Namami Shankara Bhaja Mana Sai Ram",
                        "Hara Hara Shiva Shiva Sadashiva Bhaja Mana Sai Ram",
                        "Shiva Shiva Shiva Shiva Sadashiva Bhaja Mana Sai Ram",
                    ],
                },
                {
                    "language": "Japanese",
                    "script": "roman",
                    "lines": [
                        "Warera wo Michibiku Guru Sai Baba, Tataeyou Sai Ram",
                        "Hara Hara Shiva Shiva Shiva Sadashiva, Tataeyou Sai Ram",
                        "Shiva Shiva Shiva Shiva Sadashiva Tateyou Sai Ram",
                    ],
                },
            ],
            "recordings": [recs[4]],
            "matchCandidates": [
                {
                    "targetBhajanId": "tl2HLTTknGGs2ZlxGNP6",
                    "score": 0.7926,
                    "reason": "proximity+lyrics (dist=9, prox=0.79, lyrics=0.56)",
                }
            ],
        }
        peer_jp_namami = {
            "id": "warera-wo-michibiku-guru-sai",
            "slug": "warera-wo-michibiku-guru-sai",
            "title": "Warera wo Michibiku Guru Sai",
            "language": "Japanese",
            "relatedLanguageVersions": [
                {
                    "bhajanId": "hara-hara-hara-hara-namami",
                    "title": "Hara Hara Hara Hara Namami",
                    "language": "Sanskrit / Hindi",
                }
            ],
        }
        namami_docs = {
            "tl2HLTTknGGs2ZlxGNP6": tgt_namami,
            "hara-hara-hara-hara-namami": src_namami,
            "warera-wo-michibiku-guru-sai": peer_jp_namami,
        }
        res_namami = ar.evaluate_queue_item(src_namami, namami_docs)
        self.assertEqual(res_namami["action"], ar.ACTION_AUTO_MERGE)
        self.assertIn("lyrics=1.00", res_namami["lyricsCheck"])
        self.assertEqual(
            [ls["language"] for ls in res_namami["targetPatch"]["lyricsSets"]],
            ["Roman"],
        )
        self.assertEqual(
            [r["bhajanId"] for r in res_namami["targetPatch"]["relatedLanguageVersions"]],
            ["warera-wo-michibiku-guru-sai"],
        )
        # Verify apply_resolutions_to_firestore repoints peer Japanese doc to surviving target
        written_namami: dict[str, dict[str, object]] = {}

        class _NamamiBatch:
            def __init__(self) -> None:
                self.ops: list[tuple[str, str, dict[str, object]]] = []

            def set(self, ref, data, merge=False):
                self.ops.append((ref.col_name, ref.doc_id, dict(data)))

            def delete(self, ref):
                pass

            def commit(self) -> None:
                for col, did, data in self.ops:
                    if col == "bhajans":
                        written_namami.setdefault(did, {}).update(data)
                self.ops.clear()

        class _NamamiFS:
            def batch(self):
                return _NamamiBatch()

            def collection(self, name: str):
                class _Col:
                    def __init__(self, cname: str) -> None:
                        self.cname = cname

                    def document(self, did: str):
                        class _Ref:
                            def __init__(self, col_name: str, doc_id: str) -> None:
                                self.col_name = col_name
                                self.doc_id = doc_id

                        return _Ref(self.cname, did)

                return _Col(name)

        ar.apply_resolutions_to_firestore(
            _NamamiFS(),
            [res_namami],
            docs_by_id=namami_docs,
            clearance_log_path=None,
        )
        self.assertEqual(
            [r["bhajanId"] for r in written_namami["warera-wo-michibiku-guru-sai"]["relatedLanguageVersions"]],
            ["tl2HLTTknGGs2ZlxGNP6"],
        )

        # Also test Original + Variation multi-Roman lyricsSets auto-merge cleanly
        tgt_orig_var = {
            "id": "ganapati-orig-var",
            "slug": "ganapati-orig-var",
            "title": "Jai Jai Jai Jai Ganapathi",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "lyricsSets": [
                {
                    "language": "Original",
                    "script": "roman",
                    "lines": [
                        "Jai Jai Jai Jai Ganapathi Deva",
                        "Gajanana Hey Shubhanana",
                        "Parvathi Nandana Sai Ganesha",
                    ],
                },
                {
                    "language": "Variation",
                    "script": "roman",
                    "lines": [
                        "Jai Jai Jai Jai Ganapathi Deva",
                        "Mata Maheshwari Parvathi Putra",
                        "Vighna Vinashaka Buddhi Pradata",
                        "Lambodara Hey Gauri Tanaya",
                    ],
                },
            ],
            "recordings": [recs[4]],
        }
        src_yt_ganapati = {
            "id": "yt_ganapati_deva",
            "slug": "yt_ganapati_deva",
            "title": "Jai Jai Jai Jai Ganapathi Deva",
            "metadataSource": "youtube_sss_bhajans",
            "matchStatus": "needs_verification",
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Jai Jai Jai Jai Ganapathi Deva",
                        "Gajanana Hey Shubhanana",
                        "Parvathi Nandana Sai Ganesha",
                    ],
                }
            ],
            "recordings": [recs[1]],
            "matchCandidates": [
                {"targetBhajanId": "ganapati-orig-var", "score": 0.90, "reason": "proximity+lyrics"}
            ],
        }
        res_ov = ar.evaluate_queue_item(
            src_yt_ganapati,
            {"ganapati-orig-var": tgt_orig_var, "yt_ganapati_deva": src_yt_ganapati},
        )
        self.assertEqual(res_ov["action"], ar.ACTION_AUTO_MERGE)
        self.assertIn("lyrics=1.00", res_ov["lyricsCheck"])

        # Also test N-way distinct-language competing targets (English -> Sanskrit/Hindi + Japanese)
        src_multi_en = {
            "id": "o-bhagawan-en",
            "slug": "o-bhagawan-en",
            "title": "O Bhagawan, Hear Our Prayer",
            "language": "English",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "needs_verification",
            "lyricsSets": [{"language": "English", "script": "roman", "lines": shared_5_lines}],
            "recordings": [recs[4]],
            "matchCandidates": [
                {"targetBhajanId": "o-bhagawan-sa", "score": 0.85, "reason": "cross_lang"},
                {"targetBhajanId": "o-bhagawan-jp", "score": 0.84, "reason": "cross_lang"},
            ],
        }
        tgt_multi_sa = {
            "id": "o-bhagawan-sa",
            "slug": "o-bhagawan-sa",
            "title": "O Bhagawan O Bhagawan Araj",
            "language": "Sanskrit / Hindi",
            "metadataSource": "sairhythms_verified",
            "recordings": [recs[4]],
        }
        tgt_multi_jp = {
            "id": "o-bhagawan-jp",
            "slug": "o-bhagawan-jp",
            "title": "O Bhagawan O Bhagawan",
            "language": "Japanese",
            "metadataSource": "sairhythms_verified",
            "recordings": [recs[4]],
        }
        res_multi_lang = ar.evaluate_queue_item(
            src_multi_en,
            {
                "o-bhagawan-en": src_multi_en,
                "o-bhagawan-sa": tgt_multi_sa,
                "o-bhagawan-jp": tgt_multi_jp,
            },
        )
        self.assertEqual(res_multi_lang["action"], ar.ACTION_LINK_LANGUAGE_VERSIONS)
        self.assertEqual(res_multi_lang["reason"], "different_language_edition_multi")
        self.assertEqual(len(res_multi_lang["doNotMergeDocs"]), 2)
        self.assertEqual(len(res_multi_lang["languageLinks"]), 6)

        # Curated admin resolution idempotency test (Yk1oqdzFXaDv3j7pUHpY)
        curated_docs = {
            "Yk1oqdzFXaDv3j7pUHpY": {
                "id": "Yk1oqdzFXaDv3j7pUHpY",
                "slug": "Yk1oqdzFXaDv3j7pUHpY",
                "title": "Rama Rama Rama Sita",
                "deity": "Rama",
                "matchStatus": "needs_verification",
                "lyricsMissing": True,
                "lyricsSets": [],
                "recordings": [recs[1]],
                "matchCandidates": [
                    {"targetBhajanId": "rama-rama-sai-ram-sita", "score": 0.8755, "reason": "title"}
                ],
            },
            "rama-rama-sai-ram-sita": {"id": "rama-rama-sai-ram-sita", "title": "Rama Rama Sai Ram Sita"},
            "sita-ram-sita-ram-sita": {"id": "sita-ram-sita-ram-sita", "title": "Sita Ram Sita Ram Sita"},
            "rama-rama-rama-sita-0": {"id": "rama-rama-rama-sita-0", "title": "Rama Rama Rama Sita"},
        }
        cur_first = ar.collect_curated_admin_patches(curated_docs, frozenset())
        self.assertIn("Yk1oqdzFXaDv3j7pUHpY", cur_first["bhajanPatches"])
        self.assertEqual(cur_first["bhajanPatches"]["Yk1oqdzFXaDv3j7pUHpY"]["language"], "Telugu")
        self.assertEqual(len(cur_first["bhajanPatches"]["Yk1oqdzFXaDv3j7pUHpY"]["lyricsSets"][0]["lines"]), 17)
        self.assertEqual(len(cur_first["doNotMergeDocs"]), 3)

        # Applying it via apply_resolutions_to_firestore, then running a second pass must be 0 writes
        curated_written: dict[str, dict[str, object]] = {}
        curated_dnm_written: set[str] = set()

        class _CuratedBatch:
            def __init__(self) -> None:
                self.ops: list[tuple[str, str, dict[str, object]]] = []

            def set(self, ref, data, merge=False):
                self.ops.append((ref.col_name, ref.doc_id, dict(data)))

            def delete(self, ref):
                pass

            def commit(self) -> None:
                for col, did, data in self.ops:
                    if col == "bhajans":
                        curated_written.setdefault(did, {}).update(data)
                    elif col == "doNotMergePairs":
                        curated_dnm_written.add(did)
                self.ops.clear()

        class _CuratedFS:
            def batch(self):
                return _CuratedBatch()

            def collection(self, name: str):
                class _Col:
                    def __init__(self, cname: str) -> None:
                        self.cname = cname

                    def document(self, did: str):
                        class _Ref:
                            def __init__(self, col_name: str, doc_id: str) -> None:
                                self.col_name = col_name
                                self.doc_id = doc_id

                        return _Ref(self.cname, did)

                return _Col(name)

        cur_stats_1 = ar.apply_resolutions_to_firestore(
            _CuratedFS(),
            [],
            docs_by_id=curated_docs,
            curated_resolutions=cur_first,
            clearance_log_path=None,
        )
        self.assertEqual(cur_stats_1["curatedApplied"], 1)
        self.assertEqual(cur_stats_1["firestoreWrites"], 4)

        curated_docs_after = {
            **curated_docs,
            "Yk1oqdzFXaDv3j7pUHpY": {
                **curated_docs["Yk1oqdzFXaDv3j7pUHpY"],
                **curated_written["Yk1oqdzFXaDv3j7pUHpY"],
            },
        }
        cur_second = ar.collect_curated_admin_patches(curated_docs_after, curated_dnm_written)
        self.assertEqual(cur_second["bhajanPatches"], {})
        self.assertEqual(cur_second["doNotMergeDocs"], [])

        # Curated appendRecordings idempotency test (allah-sai-allah-maulah-sai)
        append_docs = {
            "allah-sai-allah-maulah-sai": {
                "id": "allah-sai-allah-maulah-sai",
                "slug": "allah-sai-allah-maulah-sai",
                "title": "Allah Sai Allah Maulah Sai",
                "deity": "Sarva Dharma",
                "lyricsMissing": False,
                "lyricsSets": [{"language": "Sanskrit / Hindi", "script": "roman", "lines": ["Allah Sai Allah"]}],
                "recordings": [],
            }
        }
        append_first = ar.collect_curated_admin_patches(append_docs, frozenset())
        self.assertIn("allah-sai-allah-maulah-sai", append_first["bhajanPatches"])
        appended_recs = append_first["bhajanPatches"]["allah-sai-allah-maulah-sai"]["recordings"]
        self.assertEqual([r["id"] for r in appended_recs], ["yt_eC9t2mFqp5A"])
        self.assertEqual(appended_recs[0]["youtubeVideoId"], "eC9t2mFqp5A")

        # Second pass with existing recording + another recording emits no patch and preserves other recordings
        other_rec = {"id": "other_rec", "label": "Other Recording", "externalUrl": "https://example.com/other.mp3"}
        append_docs_after = {
            "allah-sai-allah-maulah-sai": {
                **append_docs["allah-sai-allah-maulah-sai"],
                "recordings": [other_rec, *appended_recs],
            }
        }
        append_second = ar.collect_curated_admin_patches(append_docs_after, frozenset())
        self.assertNotIn("allah-sai-allah-maulah-sai", append_second["bhajanPatches"])

    def test_youtube_boilerplate_stripping_and_hardened_cross_title_criterion(self) -> None:
        import sync_youtube as yt_sync

        mandir_desc = "\n".join(
            [
                "#prasanthimandirbhajans #saibhajans",
                "",
                "Lyrics - ",
                "Vayu Kumara Vanara Veera",
                "Ati Balavanta Hanumanta",
                "Kesari Nandana Anjani Putra",
                "Jaya Ho Jaya Ho Pavana Kumara",
                "",
                "Welcome to our Prasanthi Mandir Live - SSSMC channel, a sacred space dedicated to spreading love, peace, and spiritual wisdom through melodious bhajans, devotional songs, and inspirational music glorifying Bhagawan Sri Sathya Sai Baba.",
                "Our videos feature soul-stirring Sai bhajans and devotional music that inspire values such as Love, Truth, Peace, Right Conduct, and Non-Violence.",
                "🌼 Let Sai’s divine music fill your heart with devotion, positivity, and calmness.",
                "Now You can watch on 'Prasanthi Connect' Mobile App",
                "Google :",
            ]
        )
        self.assertEqual(
            yt_sync.extract_mandir_lyrics(mandir_desc),
            [
                "Vayu Kumara Vanara Veera",
                "Ati Balavanta Hanumanta",
                "Kesari Nandana Anjani Putra",
                "Jaya Ho Jaya Ho Pavana Kumara",
            ],
        )

        promo_lines = [
            "Welcome to our Prasanthi Mandir Live - SSSMC channel, a sacred space dedicated to spreading love, peace, and spiritual wisdom through melodious bhajans, devotional songs, and inspirational music glorifying Bhagawan Sri Sathya Sai Baba.",
            "Our videos feature soul-stirring Sai bhajans and devotional music that inspire values such as Love, Truth, Peace, Right Conduct, and Non-Violence. These songs are ideal for daily prayers, meditation, bhajan sessions, and moments of inner reflection.",
            "🌼 Let Sai’s divine music fill your heart with devotion, positivity, and calmness.",
        ]
        doc_vayu_dirty = _make_doc(
            "yt_J_QRjjoQ0DA",
            "Vayu Kumara Vanara Veera",
            metadata_source="youtube_prasanthi_mandir_live",
            lines=[
                "Vayu Kumara Vanara Veera",
                "Ati Balavanta Hanumanta",
                "Kesari Nandana Anjani Putra",
                "Jaya Ho Jaya Ho Pavana Kumara",
                *promo_lines,
            ],
        )
        doc_ghana_dirty = _make_doc(
            "yt_x-4cuJC8biw",
            "Ghana Shyama Gopala Ghana Shyama Gopala",
            metadata_source="youtube_prasanthi_mandir_live",
            lines=[
                "Ghana Shyama Gopala Ghana Shyama Gopala",
                "Mana Mohana Jagan Mohana",
                "Yadu Nandana Gopal",
                "Gopala Gopala Shyama Gopala",
                "Gopala Gopala Sai Gopala",
                *promo_lines,
            ],
        )
        res_unrelated_dirty = dc.evaluate_duplicate_pair(
            dc.prepare_bhajan(doc_vayu_dirty),
            dc.prepare_bhajan(doc_ghana_dirty),
            min_score=0.78,
        )
        self.assertNotEqual(res_unrelated_dirty["status"], "flagged")

        # Non-promo unrelated shared trailing English verse at very low title proximity (< 0.45)
        # must also be rejected when title/opening line never appears in the other bhajan's lyrics.
        shared_filler = [
            "Glory to the Lord of Puttaparthi",
            "Peace and Love to All Creation Forever",
            "Singing His Praises Day and Night",
            "May Truth and Righteousness Prevail Always",
            "Blessings Flow to Every Devotee Today",
            "Sacred Music Uplifts the Soul Forever",
        ]
        doc_x = _make_doc(
            "distinct-a",
            "Ganesha Vandana",
            lines=["Ganesha Vandana Jai Ganesha", *shared_filler],
        )
        doc_y = _make_doc(
            "distinct-b",
            "Hanuman Chalisa",
            lines=["Hanuman Chalisa Pavan Tanay", *shared_filler],
        )
        res_filler = dc.evaluate_duplicate_pair(
            dc.prepare_bhajan(doc_x),
            dc.prepare_bhajan(doc_y),
            min_score=0.78,
        )
        self.assertNotEqual(res_filler["status"], "flagged")

        # Genuine cross-title duplicate (title/opening line appears inside the other bhajan's verses,
        # not just matching at line 0) must still be flagged as lyrics_confirmed_cross_title even when prox < 0.45.
        doc_dwell_a = _make_doc(
            "dwell-our-hearts",
            "Dwell In Our Hearts",
            lines=[
                "Dwell In Our Hearts Sathya Sai",
                "From my heart there's a cry",
                "Oh my Lord hear my prayer",
                "Light the lamp of pure love every day",
                "Guide our steps on the path of Your truth",
            ],
        )
        doc_dwell_b = _make_doc(
            "my-heart-theres-cry",
            "From my heart there's a cry",
            metadata_source="sssmediacentre_verified",
            lines=[
                "From my heart there's a cry",
                "Oh my Lord hear my prayer",
                "Light the lamp of pure love every day",
                "Guide our steps on the path of Your truth",
            ],
        )
        res_dwell = dc.evaluate_duplicate_pair(
            dc.prepare_bhajan(doc_dwell_a),
            dc.prepare_bhajan(doc_dwell_b),
            min_score=0.78,
        )
        self.assertEqual(res_dwell["status"], "flagged")
        self.assertLess(res_dwell["titleProximity"], 0.45)
        self.assertIn("lyrics_confirmed_cross_title", res_dwell["reason"])

    def test_curated_undo_merge_is_zombie_proof_and_idempotent(self) -> None:
        import auto_resolve_duplicates as ar

        merged_target = {
            "id": "yt_x-4cuJC8biw",
            "slug": "yt-x-4cujc8biw",
            "title": "Ghana Shyama Gopala Ghana Shyama Gopala",
            "deity": "Krishna",
            "metadataSource": "youtube_prasanthi_mandir_live",
            "bhajamiOverride": True,
            "matchStatus": "unmatched",
            "slugAliases": ["yt_J_QRjjoQ0DA", "yt-j_qrjjoq0da"],
            "defaultRecordingId": "yt_J_QRjjoQ0DA",
            "recordings": [
                {"id": "yt_J_QRjjoQ0DA", "youtubeVideoId": "J_QRjjoQ0DA", "isDefault": True},
                {"id": "yt_x-4cuJC8biw", "youtubeVideoId": "x-4cuJC8biw"},
            ],
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Ghana Shyama Gopala Ghana Shyama Gopala",
                        "Welcome to our Prasanthi Mandir Live - SSSMC channel",
                    ],
                }
            ],
        }
        docs_before = {"yt_x-4cuJC8biw": merged_target}
        cur_1 = ar.collect_curated_admin_patches(docs_before, frozenset())
        self.assertIn("yt_J_QRjjoQ0DA", cur_1["bhajanCreates"])
        self.assertIn("yt_x-4cuJC8biw", cur_1["bhajanPatches"])
        self.assertEqual(
            cur_1["entityAliasDeletes"],
            [{"aliasId": "6dec4d45f9922185", "expectedTargetId": "yt_x-4cuJC8biw"}],
        )
        self.assertEqual(
            cur_1["youtubeVideoRestores"],
            [{"videoId": "J_QRjjoQ0DA", "fromBhajanId": "yt_x-4cuJC8biw", "toBhajanId": "yt_J_QRjjoQ0DA"}],
        )
        self.assertEqual(len(cur_1["doNotMergeDocs"]), 1)

        store: dict[str, dict[str, dict[str, object]]] = {
            "bhajans": {"yt_x-4cuJC8biw": dict(merged_target)},
            "entityAliases": {
                "6dec4d45f9922185": {
                    "id": "6dec4d45f9922185",
                    "targetBhajanId": "yt_x-4cuJC8biw",
                }
            },
            "youtubeVideos": {
                "J_QRjjoQ0DA": {
                    "videoId": "J_QRjjoQ0DA",
                    "linkedBhajanIds": ["yt_x-4cuJC8biw"],
                }
            },
            "doNotMergePairs": {},
        }

        class _UndoSnap:
            def __init__(self, data: dict[str, object] | None) -> None:
                self._data = data
                self.exists = data is not None

            def to_dict(self) -> dict[str, object] | None:
                return dict(self._data) if self._data is not None else None

        class _UndoRef:
            def __init__(self, col_name: str, doc_id: str) -> None:
                self.col_name = col_name
                self.doc_id = doc_id

            def get(self) -> _UndoSnap:
                return _UndoSnap(store.get(self.col_name, {}).get(self.doc_id))

        class _UndoBatch:
            def __init__(self) -> None:
                self.ops: list[tuple[str, str, str, dict[str, object] | None, bool]] = []

            def set(self, ref, data, merge=False):
                self.ops.append(("set", ref.col_name, ref.doc_id, dict(data), bool(merge)))

            def delete(self, ref):
                self.ops.append(("delete", ref.col_name, ref.doc_id, None, False))

            def commit(self) -> None:
                for kind, col, did, data, merge in self.ops:
                    bucket = store.setdefault(col, {})
                    if kind == "delete":
                        bucket.pop(did, None)
                    elif merge and did in bucket and data is not None:
                        bucket[did] = {**bucket[did], **data}
                    elif data is not None:
                        bucket[did] = dict(data)
                self.ops.clear()

        class _UndoFS:
            def batch(self) -> _UndoBatch:
                return _UndoBatch()

            def collection(self, name: str):
                class _Col:
                    def __init__(self, cname: str) -> None:
                        self.cname = cname

                    def document(self, did: str) -> _UndoRef:
                        return _UndoRef(self.cname, did)

                return _Col(name)

        stats_1 = ar.apply_resolutions_to_firestore(
            _UndoFS(),
            [],
            docs_by_id=docs_before,
            curated_resolutions=cur_1,
            clearance_log_path=None,
        )
        # 1 create (yt_J_QRjjoQ0DA) + 1 revert patch (yt_x-4cuJC8biw) + 1 alias delete + 1 ytVideos restore + 1 doNotMerge = 5 writes
        self.assertEqual(stats_1["firestoreWrites"], 5)
        self.assertIn("yt_J_QRjjoQ0DA", store["bhajans"])
        self.assertNotIn("6dec4d45f9922185", store["entityAliases"])
        self.assertEqual(store["youtubeVideos"]["J_QRjjoQ0DA"]["linkedBhajanIds"], ["yt_J_QRjjoQ0DA"])
        self.assertEqual(store["bhajans"]["yt_x-4cuJC8biw"]["defaultRecordingId"], "yt_x-4cuJC8biw")
        self.assertEqual(store["bhajans"]["yt_x-4cuJC8biw"]["slugAliases"], [])

        # Second pass after undo must emit 0 mutations
        dnm_after = set(store["doNotMergePairs"].keys())
        cur_2 = ar.collect_curated_admin_patches(store["bhajans"], dnm_after)
        self.assertEqual(cur_2["bhajanCreates"], {})
        self.assertEqual(cur_2["bhajanPatches"], {})
        self.assertEqual(cur_2["entityAliasDeletes"], [])
        self.assertEqual(cur_2["youtubeVideoRestores"], [])
        self.assertEqual(cur_2["doNotMergeDocs"], [])

        # Zombie-proof check: if yt_J_QRjjoQ0DA is later merged legitimately into vayu-kumara-vanara-veera and deleted,
        # yt_J_QRjjoQ0DA MUST NOT be resurrected because yt_x-4cuJC8biw no longer holds its recording/alias!
        docs_after_legit_merge = {
            "yt_x-4cuJC8biw": store["bhajans"]["yt_x-4cuJC8biw"],
            "vayu-kumara-vanara-veera": {"id": "vayu-kumara-vanara-veera", "title": "Vayu Kumara Vanara Veera"},
        }
        cur_zombie = ar.collect_curated_admin_patches(docs_after_legit_merge, dnm_after)
        self.assertEqual(cur_zombie["bhajanCreates"], {})
        self.assertEqual(cur_zombie["bhajanPatches"], {})
        self.assertEqual(cur_zombie["doNotMergeDocs"], [])

    def test_mey_may_mei_mein_equivalence_auto_resolves_man_mandir_mein(self) -> None:
        import auto_resolve_duplicates as ar

        tgt_mandir = {
            "id": "man-mandir-mey-sai-ram",
            "slug": "man-mandir-mey-sai-ram",
            "title": "Man Mandir Mey Sai Ram",
            "metadataSource": "sairhythms_verified",
            "matchStatus": "verified",
            "raga": {"name": "Gavati"},
            "lyricsSets": [
                {
                    "language": "Sanskrit / Hindi",
                    "script": "roman",
                    "lines": [
                        "Man Mandir Mey Sai Ram",
                        "Megha Shyam Radhey Shyam Sathya Sai Ram",
                        "Sri Ram Jaya Ram",
                        "Janam Janam Ka Tum Se Naata",
                        "Parthipuri Parameshwara Roopa",
                        "Deena Dayala Hey Jagannatha [ Parthipuri Parameshwara ... ]",
                        "Charan Mey Lelo Prabhu Sai Ram [ Megha Shyam ... ]",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "sair_57fb5b3e3a29",
                    "collection": "sairhythms_ref",
                    "externalUrl": "https://sairhythms.sathyasai.org/audio/man-mandir-mey-sai-ram.mp3",
                    "label": "Sai Rhythms Reference Audio",
                }
            ],
        }
        src_mandir = {
            "id": "yt_ZtYpr9dvfos",
            "slug": "yt-ztypr9dvfos",
            "title": "Man Mandir Mein Sai Ram",
            "metadataSource": "youtube_prasanthi_mandir_live",
            "matchStatus": "needs_verification",
            "raga": {"name": ""},
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Man Mandir Mein Sai Ram",
                        "Megha Shyam Radhe Shyam Sathya Sai Ram",
                        "Sri Ram Jaya Ram",
                        "Janam Janam Ka Tum Se Natha",
                        "Parthipuri Parameshwara Roopa",
                        "Deena Dayala Hey Jagannatha",
                        "Parthipuri Parameshwara Roopa",
                        "Sharan Mein Lelo Prabhu Sai Ram",
                        "Megha Shyam Radhe Shyam Sathya Sai Ram",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "yt_ZtYpr9dvfos",
                    "collection": "youtube_prasanthi_mandir_live",
                    "youtubeVideoId": "ZtYpr9dvfos",
                    "embeddable": True,
                    "label": "Prasanthi Mandir Live: Man Mandir Mein Sai Ram",
                }
            ],
            "matchCandidates": [
                {
                    "targetBhajanId": "man-mandir-mey-sai-ram",
                    "score": 0.8961,
                    "reason": "proximity+lyrics (dist=2, prox=0.90, lyrics=0.79)",
                }
            ],
        }
        res = ar.evaluate_queue_item(
            src_mandir,
            {"man-mandir-mey-sai-ram": tgt_mandir, "yt_ZtYpr9dvfos": src_mandir},
        )
        self.assertEqual(res["action"], ar.ACTION_AUTO_MERGE)
        self.assertIn("title=1.00", res["lyricsCheck"])
        self.assertEqual(res["defaultRecordingId"], "yt_ZtYpr9dvfos")

    def test_chapter_recordings_and_divergent_shared_recording_veto(self) -> None:
        # 1. Distinct chapter timestamps from the same volume video must NOT count as shared_recording
        doc_ch1 = {
            "id": "ganesha-one",
            "slug": "ganesha-one",
            "title": "Vighna Vinashaka Gananatha",
            "raga": {"name": "Janasammohini"},
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Vighna Vinashaka Gananatha",
                        "Gajanana Hey Gajavadana",
                        "Pranava Swaroopa Gananatha",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "yt_vol9_t0",
                    "collection": "youtube_volume_chapter",
                    "youtubeVideoId": "vol9Vid",
                    "startSec": 0,
                    "endSec": 210,
                }
            ],
        }
        doc_ch2 = {
            "id": "ganesha-two",
            "slug": "ganesha-two",
            "title": "Mangala Dayaka Hey Gananatha",
            "raga": {"name": "Natabhairavi"},
            "lyricsSets": [
                {
                    "language": "Roman",
                    "script": "roman",
                    "lines": [
                        "Mangala Dayaka Hey Gananatha",
                        "Pranava Swaroopa Vighna Vinasha",
                        "Parthi Pureeshwara Jagat Paripala",
                    ],
                }
            ],
            "recordings": [
                {
                    "id": "yt_vol9_t452",
                    "collection": "youtube_volume_chapter",
                    "youtubeVideoId": "vol9Vid",
                    "startSec": 452,
                    "endSec": 700,
                }
            ],
        }
        prep1 = dc.prepare_bhajan(doc_ch1)
        prep2 = dc.prepare_bhajan(doc_ch2)
        assert prep1 is not None and prep2 is not None
        self.assertEqual(prep1.recording_keys, frozenset({"yt:vol9Vid@t0"}))
        self.assertEqual(prep2.recording_keys, frozenset({"yt:vol9Vid@t452"}))
        res_chap = dc.evaluate_duplicate_pair(prep1, prep2)
        self.assertNotEqual(res_chap["status"], "flagged")

        # 2. Even if sharing a non-chapter recording, dist=14 + lyrics=0.42 + different ragas MUST be vetoed
        doc_shared_b = {
            **doc_ch2,
            "recordings": [{"id": "shared_x", "collection": "sssmediacentre_bhajan_a_day", "externalUrl": "https://example.com/x.mp3"}],
        }
        doc_shared_a = {
            **doc_ch1,
            "recordings": [{"id": "shared_x", "collection": "sssmediacentre_bhajan_a_day", "externalUrl": "https://example.com/x.mp3"}],
        }
        res_shared = dc.evaluate_duplicate_pair(dc.prepare_bhajan(doc_shared_a), dc.prepare_bhajan(doc_shared_b))
        self.assertEqual(res_shared["status"], "vetoed")
        self.assertEqual(res_shared["reason"], "shared_recording_different_bhajans")

        # 3. Generic "Prasanthi Mandir Bhajans" title must be skipped
        pmb_a = dc.prepare_bhajan({"id": "pmb-1", "title": "Prasanthi Mandir Bhajans", "recordings": []})
        pmb_b = dc.prepare_bhajan({"id": "pmb-2", "title": "Prasanthi Mandir Bhajans", "recordings": []})
        self.assertEqual(dc.evaluate_duplicate_pair(pmb_a, pmb_b)["status"], "skip")


if __name__ == "__main__":
    unittest.main()
