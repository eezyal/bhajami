#!/usr/bin/env python3
"""Auto-resolve high-confidence duplicate candidates using learned admin preferences.

Default behavior is read-only (`--dry-run`). Live mutations to Firestore and
`apps/web/data/duplicate-clearance-log.jsonl` require explicit `--apply --publish-firestore`.

Default recording preference priority (for vocal bhajan merges):
  1. SSS Media Centre Audio (`sssmediacentre_bhajan_a_day`, non-karaoke/non-instrumental)
  2. SSS Bhajans YouTube Video (`youtube_sss_bhajans`, embeddable, non-karaoke/non-instrumental)
  3. Prasanthi Mandir Live Video (`youtube_prasanthi_mandir_live`, embeddable, non-karaoke/non-instrumental)
  4. Sai Rhythms default first non-karaoke/non-instrumental video or audio (`sairhythms_ref`)
  5. Fallback first remaining non-karaoke/non-instrumental recording
"""

from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import random
import re
import sys
import urllib.parse
import urllib.request
from typing import Any, Mapping, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
SHARED_DATA_DIR = REPO_ROOT / "packages" / "shared" / "data"
DEFAULT_CLEARANCE_LOG_PATH = REPO_ROOT / "apps" / "web" / "data" / "duplicate-clearance-log.jsonl"
DEFAULT_CURATED_RESOLUTIONS_PATH = SCRIPT_DIR / "curated_admin_resolutions.json"
DEFAULT_FIRESTORE_PROJECT_ID = "saibhajanverse"
DEFAULT_MAX_WRITES = 800
AUTO_REVIEWER_EMAIL = "auto-resolver@bhajami"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import check_duplicates as cd  # noqa: E402
import crawl_sairhythms as crawler  # noqa: E402
import phonetics  # noqa: E402
import sync_sssmediacentre as sssmc  # noqa: E402
import sync_youtube as yt_sync  # noqa: E402

_SPECIAL_RECORDING_RE = re.compile(
    r"(?:^|[\s_\-/|])(?:karaoke|gents_karaoke|ladies_karaoke|instrumental|nadasudha|nada_sudha|on_veena|on\s+veena|violin\s+instrumental)(?:$|[\s_\-./|])",
    re.I,
)

ACTION_AUTO_MERGE = "AUTO_MERGE"
ACTION_AUTO_KEEP_DISTINCT = "AUTO_KEEP_DISTINCT"
ACTION_KEEP_DISTINCT_SPECIAL = "KEEP_DISTINCT_SPECIAL"
ACTION_LINK_LANGUAGE_VERSIONS = "LINK_LANGUAGE_VERSIONS"
ACTION_CLEAR_STALE = "CLEAR_STALE"
ACTION_MANUAL_REVIEW = "MANUAL_REVIEW"


def is_karaoke_or_instrumental_recording(rec: Mapping[str, Any] | None) -> bool:
    """Return True when an individual recording entry is karaoke or instrumental."""
    if not isinstance(rec, Mapping):
        return False
    text = f"{rec.get('label') or ''} {rec.get('externalUrl') or ''} {rec.get('localPath') or ''}"
    return bool(_SPECIAL_RECORDING_RE.search(text))


def _recording_tier(rec: Mapping[str, Any]) -> tuple[int, str]:
    col = str(rec.get("collection") or "").strip()
    has_yt = bool(str(rec.get("youtubeVideoId") or "").strip()) and rec.get("embeddable") is not False
    has_ext = bool(str(rec.get("externalUrl") or rec.get("localPath") or "").strip())

    if col == "sssmediacentre_bhajan_a_day" and has_ext:
        return 1, "sss_audio"
    if col == "youtube_sss_bhajans" and has_yt:
        return 2, "sss_video"
    if col == "youtube_prasanthi_mandir_live" and has_yt:
        return 3, "mandir_video"
    if col == "sairhythms_ref":
        if not has_yt and has_ext:
            return 4, "sairhythms_audio"
        return 5, "sairhythms_video"
    return 6, "other_vocal"


def pick_default_recording(recordings: Sequence[Mapping[str, Any]]) -> tuple[str | None, str]:
    """Select default recording ID & tier label strictly following the 5-tier preference."""
    recs = [dict(r) for r in recordings if isinstance(r, Mapping) and str(r.get("id") or "").strip()]
    if not recs:
        return None, "none"

    vocal_recs = [r for r in recs if not is_karaoke_or_instrumental_recording(r)]
    pool = vocal_recs if vocal_recs else recs

    best_idx = 0
    best_rank = (99, 99)
    best_tier = "other_vocal"
    for idx, rec in enumerate(pool):
        tier_num, tier_name = _recording_tier(rec)
        rank = (tier_num, idx)
        if rank < best_rank:
            best_rank = rank
            best_idx = idx
            best_tier = tier_name if vocal_recs else f"{tier_name}_fallback_nonvocal"

    return str(pool[best_idx]["id"]), best_tier


def _recording_dedupe_key(rec: Mapping[str, Any]) -> list[str]:
    keys: list[str] = []
    vid = str(rec.get("youtubeVideoId") or "").strip()
    if vid:
        keys.append(f"yt:{vid}")
    ext = str(rec.get("externalUrl") or "").strip().lower()
    if ext and not vid:
        keys.append(f"url:{ext}")
    rid = str(rec.get("id") or "").strip()
    if rid:
        keys.append(f"id:{rid}")
    return keys


def _rec_priority_rank(rec: Mapping[str, Any]) -> tuple[int, int]:
    return (1 if is_karaoke_or_instrumental_recording(rec) else 0, _recording_tier(rec)[0])


def dedupe_and_order_recordings(
    target_recs: Sequence[Mapping[str, Any]],
    source_recs: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], str | None, str]:
    """Merge recordings uniquely, promoting higher-tier collections on identical video/URL collisions."""
    combined: list[dict[str, Any]] = []
    key_to_idx: dict[str, int] = {}
    for raw in list(target_recs) + list(source_recs):
        if not isinstance(raw, Mapping):
            continue
        rec = dict(raw)
        rid = str(rec.get("id") or "").strip()
        if not rid:
            continue
        keys = _recording_dedupe_key(rec)
        colliding_idxs = {key_to_idx[k] for k in keys if k in key_to_idx}
        if colliding_idxs:
            if len(colliding_idxs) == 1:
                idx = next(iter(colliding_idxs))
                if _rec_priority_rank(rec) < _rec_priority_rank(combined[idx]):
                    combined[idx] = rec
                    for k in keys:
                        key_to_idx[k] = idx
            continue
        idx = len(combined)
        combined.append(rec)
        for k in keys:
            key_to_idx[k] = idx

    if not combined:
        return [], None, "none"

    default_id, tier_label = pick_default_recording(combined)
    ordered: list[dict[str, Any]] = []
    chosen_rec: dict[str, Any] | None = None
    for rec in combined:
        clean_rec = {k: v for k, v in rec.items() if k != "isDefault"}
        if default_id and str(clean_rec.get("id") or "") == default_id and chosen_rec is None:
            clean_rec["isDefault"] = True
            chosen_rec = clean_rec
        else:
            ordered.append(clean_rec)

    final_list = ([chosen_rec] + ordered) if chosen_rec is not None else ordered
    return final_list, default_id, tier_label


def _resolve_track_type(doc: Mapping[str, Any]) -> str:
    explicit = str(doc.get("trackType") or "").strip().lower()
    if explicit in ("instrumental", "karaoke", "special"):
        return explicit
    raw_title = str(doc.get("title") or "").strip()
    recs = list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or [])
    rec_labels = " ".join(str(r.get("label") or "") for r in recs if isinstance(r, Mapping))
    inferred = yt_sync.classify_track_type(raw_title, "", rec_labels)
    if inferred != "bhajan":
        return inferred
    if sssmc._is_instrumental_text(f"{raw_title} {rec_labels}"):  # noqa: SLF001
        return "instrumental"
    return "bhajan"


_NEUTRAL_LYRICS_SET_LABELS = frozenset({"", "roman", "transliteration", "original", "variation"})


def _extract_roman_lyric_sets(doc: Mapping[str, Any] | None) -> list[tuple[str, list[str]]]:
    """Return each Roman/transliteration lyricsSet separately as `(language_label, non_empty_lines)`."""
    if not isinstance(doc, Mapping):
        return []
    out: list[tuple[str, list[str]]] = []
    for lset in doc.get("lyricsSets") or []:
        if not isinstance(lset, Mapping):
            continue
        lines = [str(ln).strip() for ln in (lset.get("lines") or []) if str(ln).strip()]
        lines = yt_sync.strip_youtube_lyrics_footer(lines)
        if not lines:
            continue
        script = str(lset.get("script") or "").strip().lower()
        lang = str(lset.get("language") or "").strip()
        if script == "roman" or lang.lower() == "roman":
            out.append((lang or "Roman", lines))
    return out


def _are_lyrics_set_labels_compatible(label_a: str, label_b: str) -> bool:
    la = (label_a or "").strip().lower()
    lb = (label_b or "").strip().lower()
    if la in _NEUTRAL_LYRICS_SET_LABELS or lb in _NEUTRAL_LYRICS_SET_LABELS:
        return True
    return _are_languages_compatible(la, lb)


def _compute_lyrics_and_title_metrics(
    prep_src: cd.PreparedBhajan,
    prep_tgt: cd.PreparedBhajan,
    *,
    source_doc: Mapping[str, Any] | None = None,
    target_doc: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    shared_recording = bool(prep_src.recording_keys & prep_tgt.recording_keys)
    edit_prox, char_dist = cd.edit_proximity(prep_src.canonical, prep_tgt.canonical)
    phonetic_sim = phonetics.compute_title_similarity(prep_src.cleaned_title, prep_tgt.cleaned_title)
    title_prox = 0.55 * phonetic_sim + 0.45 * edit_prox

    first_line_prox = 0.0
    if prep_src.first_line_canon and prep_tgt.canonical and prep_src.first_line_canon != prep_src.canonical:
        fl_ep, _ = cd.edit_proximity(prep_src.first_line_canon, prep_tgt.canonical)
        if fl_ep >= 0.50 or prep_src.first_line_canon == prep_tgt.canonical:
            fl_ph = phonetics.compute_title_similarity(prep_src.roman_lines[0], prep_tgt.cleaned_title)
            first_line_prox = 0.55 * fl_ph + 0.45 * fl_ep
    if prep_tgt.first_line_canon and prep_src.canonical and prep_tgt.first_line_canon != prep_tgt.canonical:
        fl_ep2, _ = cd.edit_proximity(prep_tgt.first_line_canon, prep_src.canonical)
        if fl_ep2 >= 0.50 or prep_tgt.first_line_canon == prep_src.canonical:
            fl_ph2 = phonetics.compute_title_similarity(prep_tgt.roman_lines[0], prep_src.cleaned_title)
            first_line_prox = max(first_line_prox, 0.55 * fl_ph2 + 0.45 * fl_ep2)

    best_title_prox = max(
        title_prox,
        first_line_prox,
        phonetics.compute_indic_title_similarity(prep_src.cleaned_title, prep_tgt.cleaned_title),
    )
    if prep_src.roman_lines and prep_tgt.cleaned_title:
        best_title_prox = max(
            best_title_prox,
            phonetics.compute_indic_title_similarity(prep_src.roman_lines[0], prep_tgt.cleaned_title),
        )
    if prep_tgt.roman_lines and prep_src.cleaned_title:
        best_title_prox = max(
            best_title_prox,
            phonetics.compute_indic_title_similarity(prep_tgt.roman_lines[0], prep_src.cleaned_title),
        )

    src_lines_count = len(prep_src.roman_lines)
    tgt_lines_count = len(prep_tgt.roman_lines)
    tok_jaccard = cd._fast_jaccard(prep_src.lyrics_tokens, prep_tgt.lyrics_tokens)  # noqa: SLF001
    src_skel_all = frozenset(
        tok for ln in prep_src.roman_lines[:24] for tok in phonetics.indic_phrase_skeleton_tokens(ln)
    )
    tgt_skel_all = frozenset(
        tok for ln in prep_tgt.roman_lines[:24] for tok in phonetics.indic_phrase_skeleton_tokens(ln)
    )
    indic_tok_jaccard = cd._fast_jaccard(src_skel_all, tgt_skel_all)  # noqa: SLF001
    effective_tok_jaccard = max(tok_jaccard, indic_tok_jaccard)

    lyrics_sim: float | None = None
    body_sim: float | None = None
    one_line_repeat_match = False

    if src_lines_count >= 2 and tgt_lines_count >= 2:
        flat_4g = cd._fast_jaccard(prep_src.lyrics_full_4grams, prep_tgt.lyrics_full_4grams)  # noqa: SLF001
        fast_flat_sim = 0.55 * flat_4g + 0.45 * tok_jaccard
        indic_lyrics_sim = phonetics.compute_indic_lyrics_similarity(
            prep_src.roman_lines[:24], prep_tgt.roman_lines[:24]
        )
        base_sim = max(fast_flat_sim, indic_lyrics_sim)
        if base_sim < 0.65:
            line_sim = phonetics.compute_lyrics_overlap(
                prep_src.roman_lines[:24], prep_tgt.roman_lines[:24]
            )
            lyrics_sim = max(base_sim, line_sim)
        else:
            lyrics_sim = base_sim

        title_skel_src = set(phonetics.indic_phrase_skeleton_tokens(prep_src.cleaned_title))
        title_skel_tgt = set(phonetics.indic_phrase_skeleton_tokens(prep_tgt.cleaned_title))
        body_skel_a = src_skel_all - title_skel_tgt - title_skel_src
        body_skel_b = tgt_skel_all - title_skel_src - title_skel_tgt
        if len(body_skel_a) >= 3 and len(body_skel_b) >= 3:
            body_sim = len(body_skel_a & body_skel_b) / max(1, len(body_skel_a | body_skel_b))
        else:
            body_a = prep_src.body_tokens - set(prep_tgt.tokens)
            body_b = prep_tgt.body_tokens - set(prep_src.tokens)
            if len(body_a) >= 3 and len(body_b) >= 3:
                body_sim = len(body_a & body_b) / max(1, len(body_a | body_b))
    elif (src_lines_count == 1 and tgt_lines_count >= 2) or (tgt_lines_count == 1 and src_lines_count >= 2):
        # Match repeated 1-line chants like "Rama Lakshmana Janaki Jai Bolo Hanuman Ki (4)"
        # against multi-line wrapped repeats when tokens match nearly 100%.
        if effective_tok_jaccard >= 0.85:
            lyrics_sim = effective_tok_jaccard
            one_line_repeat_match = True

    # Per-lyricsSet Roman comparison: avoid diluting similarity when Sai Rhythms stores
    # multiple Roman sets (e.g. Sanskrit/Hindi + Japanese, or Original + Variation) on one doc.
    src_roman_sets = _extract_roman_lyric_sets(source_doc)
    tgt_roman_sets = _extract_roman_lyric_sets(target_doc)
    if len(src_roman_sets) >= 2 or len(tgt_roman_sets) >= 2:
        if not src_roman_sets and prep_src.roman_lines:
            src_roman_sets = [("Roman", list(prep_src.roman_lines))]
        if not tgt_roman_sets and prep_tgt.roman_lines:
            tgt_roman_sets = [("Roman", list(prep_tgt.roman_lines))]
        title_skel_src = set(phonetics.indic_phrase_skeleton_tokens(prep_src.cleaned_title))
        title_skel_tgt = set(phonetics.indic_phrase_skeleton_tokens(prep_tgt.cleaned_title))
        for sl_label, s_lines in src_roman_sets:
            if len(s_lines) < 2:
                continue
            for tl_label, t_lines in tgt_roman_sets:
                if len(t_lines) < 2:
                    continue
                if not _are_lyrics_set_labels_compatible(sl_label, tl_label):
                    continue
                set_indic = phonetics.compute_indic_lyrics_similarity(s_lines[:24], t_lines[:24])
                set_sim = (
                    max(set_indic, phonetics.compute_lyrics_overlap(s_lines[:24], t_lines[:24]))
                    if set_indic < 0.75
                    else set_indic
                )
                if lyrics_sim is None or set_sim > lyrics_sim:
                    lyrics_sim = set_sim
                    src_lines_count = len(s_lines)
                    tgt_lines_count = len(t_lines)
                    s_set_skel = frozenset(
                        tok for ln in s_lines[:24] for tok in phonetics.indic_phrase_skeleton_tokens(ln)
                    )
                    t_set_skel = frozenset(
                        tok for ln in t_lines[:24] for tok in phonetics.indic_phrase_skeleton_tokens(ln)
                    )
                    b_a = s_set_skel - title_skel_tgt - title_skel_src
                    b_b = t_set_skel - title_skel_src - title_skel_tgt
                    if len(b_a) >= 3 and len(b_b) >= 3:
                        body_sim = len(b_a & b_b) / max(1, len(b_a | b_b))
                    else:
                        body_sim = None
                    if s_lines and prep_tgt.cleaned_title:
                        best_title_prox = max(
                            best_title_prox,
                            phonetics.compute_indic_title_similarity(s_lines[0], prep_tgt.cleaned_title),
                        )
                    if t_lines and prep_src.cleaned_title:
                        best_title_prox = max(
                            best_title_prox,
                            phonetics.compute_indic_title_similarity(t_lines[0], prep_src.cleaned_title),
                        )

    return {
        "sharedRecording": shared_recording,
        "charDist": int(char_dist),
        "titleProx": round(float(best_title_prox), 4),
        "lyricsSim": round(float(lyrics_sim), 4) if lyrics_sim is not None else None,
        "bodyLyricsSim": round(float(body_sim), 4) if body_sim is not None else None,
        "srcLinesCount": src_lines_count,
        "tgtLinesCount": tgt_lines_count,
        "oneLineRepeatMatch": one_line_repeat_match,
    }


def _pick_str(*vals: Any) -> str | None:
    for v in vals:
        s = str(v or "").strip()
        if s:
            return s
    return None


def _build_merged_target_patch(
    source_doc: Mapping[str, Any],
    target_doc: Mapping[str, Any],
    *,
    now_iso: str,
) -> tuple[dict[str, Any], str | None, str, dict[str, Any] | None]:
    source_recs = list(source_doc.get("recordings") or []) + list(source_doc.get("addedRecordings") or [])
    target_recs = list(target_doc.get("recordings") or []) + list(target_doc.get("addedRecordings") or [])
    ordered_recs, default_rec_id, rec_tier = dedupe_and_order_recordings(target_recs, source_recs)

    src_id = str(source_doc.get("id") or source_doc.get("slug") or "")
    src_slug = str(source_doc.get("slug") or src_id)
    tgt_id = str(target_doc.get("id") or target_doc.get("slug") or "")
    tgt_slug = str(target_doc.get("slug") or tgt_id)

    alias_slugs: list[str] = []
    seen_slug: set[str] = set()
    for s in (
        list(target_doc.get("slugAliases") or [])
        + [src_id, src_slug]
        + list(source_doc.get("slugAliases") or [])
    ):
        clean_s = str(s or "").strip()
        if clean_s and clean_s not in (tgt_id, tgt_slug) and clean_s not in seen_slug:
            seen_slug.add(clean_s)
            alias_slugs.append(clean_s)

    target_cands = [
        c
        for c in (target_doc.get("matchCandidates") or [])
        if isinstance(c, Mapping) and str(c.get("targetBhajanId") or "") != src_id
    ]

    tgt_lsets = list(target_doc.get("lyricsSets") or [])
    src_lsets = list(source_doc.get("lyricsSets") or [])
    primary_lang = _pick_str(target_doc.get("language"), source_doc.get("language")) or ""
    raw_lsets = tgt_lsets if tgt_lsets else src_lsets
    # Keep distinct-language Roman lyrics separate (linked via relatedLanguageVersions)
    # rather than mixing foreign-language Roman sets into the main entry.
    if primary_lang and len(raw_lsets) > 1:
        filtered_lsets = [
            ls
            for ls in raw_lsets
            if not isinstance(ls, Mapping)
            or str(ls.get("script") or "").strip().lower() != "roman"
            or _are_lyrics_set_labels_compatible(str(ls.get("language") or ""), primary_lang)
        ]
        next_lsets = filtered_lsets if filtered_lsets else raw_lsets
    else:
        next_lsets = raw_lsets

    # Merge relatedLanguageVersions from both target and source (excluding self-links)
    merged_rel_by_id: dict[str, dict[str, str]] = {}
    merged_rel_order: list[str] = []
    for raw_rel_list in (
        target_doc.get("relatedLanguageVersions") or [],
        source_doc.get("relatedLanguageVersions") or [],
    ):
        if not isinstance(raw_rel_list, Sequence) or isinstance(raw_rel_list, (str, bytes)):
            continue
        for item in raw_rel_list:
            if not isinstance(item, Mapping):
                continue
            bid = str(item.get("bhajanId") or "").strip()
            if not bid or bid in (src_id, tgt_id):
                continue
            if bid not in merged_rel_by_id:
                merged_rel_by_id[bid] = {
                    "bhajanId": bid,
                    "title": str(item.get("title") or bid).strip() or bid,
                    "language": str(item.get("language") or "Alternate").strip() or "Alternate",
                }
                merged_rel_order.append(bid)
    merged_related_versions = [merged_rel_by_id[bid] for bid in merged_rel_order]

    tgt_raga = target_doc.get("raga") if isinstance(target_doc.get("raga"), Mapping) else {}
    src_raga = source_doc.get("raga") if isinstance(source_doc.get("raga"), Mapping) else {}
    raga_name = _pick_str(tgt_raga.get("name"), src_raga.get("name"))
    arohanam = _pick_str(tgt_raga.get("arohanam"), src_raga.get("arohanam"))
    avarohanam = _pick_str(tgt_raga.get("avarohanam"), src_raga.get("avarohanam"))
    western_c = _pick_str(tgt_raga.get("westernInC"), src_raga.get("westernInC"))
    next_raga: dict[str, Any] | None = None
    if raga_name or arohanam or avarohanam or western_c:
        next_raga = {"name": raga_name or "Unspecified"}
        if arohanam:
            next_raga["arohanam"] = arohanam
        if avarohanam:
            next_raga["avarohanam"] = avarohanam
        if western_c:
            next_raga["westernInC"] = western_c

    tgt_fln = target_doc.get("firstLineNotes") if isinstance(target_doc.get("firstLineNotes"), Mapping) else {}
    src_fln = source_doc.get("firstLineNotes") if isinstance(source_doc.get("firstLineNotes"), Mapping) else {}
    sargam = _pick_str(tgt_fln.get("sargam"), src_fln.get("sargam"))
    western_fln = _pick_str(tgt_fln.get("westernInC"), src_fln.get("westernInC"))
    next_fln: dict[str, Any] | None = None
    if sargam or western_fln:
        next_fln = {}
        if sargam:
            next_fln["sargam"] = sargam
        if western_fln:
            next_fln["westernInC"] = western_fln

    raw_deity = _pick_str(target_doc.get("deity"), source_doc.get("deity"))
    norm_deity = crawler.normalize_deity(raw_deity) if raw_deity else ""

    gents_raw = _pick_str(
        target_doc.get("gentsPitchRaw"),
        (target_doc.get("gentsPitch") or {}).get("raw") if isinstance(target_doc.get("gentsPitch"), Mapping) else None,
        source_doc.get("gentsPitchRaw"),
        (source_doc.get("gentsPitch") or {}).get("raw") if isinstance(source_doc.get("gentsPitch"), Mapping) else None,
    )
    ladies_raw = _pick_str(
        target_doc.get("ladiesPitchRaw"),
        (target_doc.get("ladiesPitch") or {}).get("raw") if isinstance(target_doc.get("ladiesPitch"), Mapping) else None,
        source_doc.get("ladiesPitchRaw"),
        (source_doc.get("ladiesPitch") or {}).get("raw") if isinstance(source_doc.get("ladiesPitch"), Mapping) else None,
    )

    patch: dict[str, Any] = {
        "title": _pick_str(target_doc.get("title"), source_doc.get("title")) or tgt_id,
        "recordings": ordered_recs,
        "addedRecordings": [],
        "slugAliases": alias_slugs,
        "lyricsSets": next_lsets,
        "lyricsMissing": len(next_lsets) == 0,
        "isEstimated": False,
        "bhajamiOverride": True,
        "matchStatus": "verified",
        "trackType": "bhajan",
        "updatedAt": now_iso,
    }
    if default_rec_id:
        patch["defaultRecordingId"] = default_rec_id
    if merged_related_versions:
        patch["relatedLanguageVersions"] = merged_related_versions
    if target_doc.get("matchCandidates") is not None:
        patch["matchCandidates"] = target_cands
    if norm_deity:
        patch["deity"] = norm_deity
    for k in ("language", "beat", "tala", "tempo", "meaning", "notesRange", "sheetMusicUrl"):
        val = _pick_str(target_doc.get(k), source_doc.get(k))
        if val:
            patch[k] = val
    if next_raga:
        patch["raga"] = next_raga
    if next_fln:
        patch["firstLineNotes"] = next_fln
    if gents_raw:
        patch["gentsPitchRaw"] = gents_raw
        parsed_gp = crawler.parse_pitch_info_optional(gents_raw)
        if parsed_gp:
            patch["gentsPitch"] = parsed_gp
    if ladies_raw:
        patch["ladiesPitchRaw"] = ladies_raw
        parsed_lp = crawler.parse_pitch_info_optional(ladies_raw)
        if parsed_lp:
            patch["ladiesPitch"] = parsed_lp

    preview_target = {**target_doc, **patch}
    patch["missingFields"] = crawler.compute_missing_bhajan_fields(preview_target)

    alias_doc: dict[str, Any] | None = None
    src_title = str(source_doc.get("title") or "").strip()
    canon_alias = phonetics.canonicalize_phrase(src_title) if src_title else ""
    if src_title and canon_alias:
        alias_id = hashlib.sha1(canon_alias.encode("utf-8")).hexdigest()[:16]
        alias_doc = {
            "id": alias_id,
            "variantTitle": src_title,
            "canonicalPhrase": canon_alias,
            "targetBhajanId": tgt_id,
            "source": "admin_merge",
            "createdAt": now_iso,
            "approvedBy": AUTO_REVIEWER_EMAIL,
        }

    return patch, default_rec_id, rec_tier, alias_doc


def _summarize_sources(doc: Mapping[str, Any]) -> str:
    parts: list[str] = []
    seen_cols: set[str] = set()
    recs = list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or [])
    for rec in recs:
        if not isinstance(rec, Mapping):
            continue
        col = str(rec.get("collection") or "other")
        prefix = (
            "SSS Audio"
            if col == "sssmediacentre_bhajan_a_day"
            else "SSS Video"
            if col == "youtube_sss_bhajans"
            else "Mandir Video"
            if col == "youtube_prasanthi_mandir_live"
            else "SaiRhythms"
            if col == "sairhythms_ref"
            else col
        )
        if is_karaoke_or_instrumental_recording(rec):
            prefix += " (Karaoke/Inst)"
        if prefix not in seen_cols:
            seen_cols.add(prefix)
            parts.append(prefix)
    return ", ".join(parts) if parts else "None"


def _are_languages_compatible(lang_a: str, lang_b: str) -> bool:
    """Return False when both bhajans explicitly specify disjoint languages (e.g. Spanish vs Sanskrit / Hindi)."""
    toks_a = {t.strip().lower() for t in re.split(r"[,;/]+", lang_a or "") if t.strip()}
    toks_b = {t.strip().lower() for t in re.split(r"[,;/]+", lang_b or "") if t.strip()}
    if not toks_a or not toks_b:
        return True
    return bool(toks_a & toks_b)


def _infer_doc_language(doc: Mapping[str, Any] | None) -> str:
    """Return canonical language string for a bhajan doc if present in metadata or lyricsSets."""
    if not isinstance(doc, Mapping):
        return ""
    lang = str(doc.get("language") or "").strip()
    if lang:
        return lang
    for ls in doc.get("lyricsSets") or []:
        if isinstance(ls, Mapping):
            ls_lang = str(ls.get("language") or "").strip()
            if ls_lang and ls_lang.lower() not in ("roman", "transliteration"):
                return ls_lang
    return ""


def _infer_missing_lang_from_note(admin_note: str, known_other_lang: str) -> str:
    """Extract the complementary language named in an admin cross-language clearance note."""
    note_l = (admin_note or "").lower()
    candidates: list[str] = []
    if "sanskrit" in note_l or "sanksrit" in note_l or "hindi" in note_l:
        candidates.append("Sanskrit / Hindi")
    if "english" in note_l:
        candidates.append("English")
    if "japanese" in note_l:
        candidates.append("Japanese")
    if "spanish" in note_l:
        candidates.append("Spanish")
    other_low = (known_other_lang or "").lower()
    for cand in candidates:
        cand_toks = {t.strip().lower() for t in re.split(r"[,;/]+", cand) if t.strip()}
        other_toks = {t.strip().lower() for t in re.split(r"[,;/]+", other_low) if t.strip()}
        if not (cand_toks & other_toks):
            return cand
    return ""


def _build_related_lang_entries(
    existing: Any,
    additions: Mapping[str, Mapping[str, str]],
) -> tuple[list[dict[str, str]], bool]:
    """Merge new relatedLanguageVersions entries into existing list, preserving order & deduping."""
    by_id: dict[str, dict[str, str]] = {}
    order: list[str] = []
    changed = False
    if isinstance(existing, Sequence) and not isinstance(existing, (str, bytes)):
        for item in existing:
            if not isinstance(item, Mapping):
                continue
            bid = str(item.get("bhajanId") or "").strip()
            if not bid or bid in by_id:
                continue
            by_id[bid] = {
                "bhajanId": bid,
                "title": str(item.get("title") or bid).strip() or bid,
                "language": str(item.get("language") or "Alternate").strip() or "Alternate",
            }
            order.append(bid)

    for bid in sorted(additions):
        add = additions[bid]
        title = str(add.get("title") or bid).strip() or bid
        lang = str(add.get("language") or "Alternate").strip() or "Alternate"
        if bid not in by_id:
            by_id[bid] = {"bhajanId": bid, "title": title, "language": lang}
            order.append(bid)
            changed = True
        else:
            cur = by_id[bid]
            if (cur["language"] in ("", "Alternate") and lang not in ("", "Alternate")) or (
                not cur["title"] and title
            ):
                by_id[bid] = {"bhajanId": bid, "title": title or cur["title"], "language": lang}
                changed = True

    return [by_id[bid] for bid in order], changed


def evaluate_queue_item(
    source_doc: Mapping[str, Any],
    docs_by_id: Mapping[str, Mapping[str, Any]],
    do_not_merge_set: set[str] | frozenset[str] = frozenset(),
    *,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Evaluate one `needs_verification` document and determine its safe resolution."""
    ts_now = now_iso or crawler.utc_now_iso()
    src_id = str(source_doc.get("id") or source_doc.get("slug") or "").strip()
    src_title = str(source_doc.get("title") or src_id).strip()
    src_track_type = _resolve_track_type(source_doc)
    src_lines = sssmc._extract_roman_lines(source_doc)  # noqa: SLF001

    raw_cands = [c for c in (source_doc.get("matchCandidates") or []) if isinstance(c, Mapping)]
    active_cands: list[tuple[Mapping[str, Any], Mapping[str, Any]]] = []
    for c in raw_cands:
        tid = str(c.get("targetBhajanId") or "").strip()
        if not tid or tid == src_id or tid not in docs_by_id:
            continue
        if phonetics.make_do_not_merge_key(src_id, tid) in do_not_merge_set:
            continue
        active_cands.append((c, docs_by_id[tid]))

    # Track-type protection: never leave or merge instrumental/karaoke/special tracks with vocal bhajans
    if src_track_type != "bhajan":
        src_patch: dict[str, Any] = {
            "trackType": src_track_type,
            "matchStatus": "verified",
            "matchCandidates": [],
            "updatedAt": ts_now,
        }
        if src_track_type in ("instrumental", "karaoke"):
            src_patch["lyricsMissing"] = False
        src_patch["missingFields"] = crawler.compute_missing_bhajan_fields({**source_doc, **src_patch})
        dnm_docs = []
        for _, tgt_doc in active_cands:
            tid = str(tgt_doc.get("id") or tgt_doc.get("slug") or "")
            dnm_key = phonetics.make_do_not_merge_key(src_id, tid)
            a, b = (src_id, tid) if src_id <= tid else (tid, src_id)
            dnm_docs.append(
                {
                    "id": dnm_key,
                    "entityA": a,
                    "entityB": b,
                    "createdBy": AUTO_REVIEWER_EMAIL,
                    "createdAt": ts_now,
                    "note": f"Auto-kept distinct: source classified as {src_track_type} (excluded from random bhajan stream)",
                }
            )
        return {
            "action": ACTION_KEEP_DISTINCT_SPECIAL,
            "reason": f"source_track_type_{src_track_type}",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": active_cands[0][1].get("id") if active_cands else "",
            "targetTitle": str(active_cands[0][1].get("title") or "") if active_cands else "",
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(active_cands[0][1]) if active_cands else "None",
            "lyricsCheck": f"src={len(src_lines)} lines ({src_track_type})",
            "ragaCheck": "-",
            "resolutionSummary": f"Keep Distinct & Tag `{src_track_type}` (off Random Stream)",
            "sourcePatch": src_patch,
            "doNotMergeDocs": dnm_docs,
        }

    if not active_cands:
        reset_status = "verified" if src_lines and not bool(source_doc.get("lyricsMissing")) else "unmatched"
        return {
            "action": ACTION_CLEAR_STALE,
            "reason": "no_active_candidates",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": "",
            "targetTitle": "",
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": "None",
            "lyricsCheck": f"src={len(src_lines)} lines",
            "ragaCheck": "-",
            "resolutionSummary": f"Clear stale queue flag -> `{reset_status}`",
            "sourcePatch": {
                "matchStatus": reset_status,
                "matchCandidates": [],
                "updatedAt": ts_now,
            },
        }

    # Check if any candidate target is non-bhajan
    non_bhajan_targets = [
        (c, t, _resolve_track_type(t))
        for c, t in active_cands
        if _resolve_track_type(t) != "bhajan"
    ]
    if non_bhajan_targets and len(active_cands) == 1:
        _, tgt_doc, tgt_type = non_bhajan_targets[0]
        tid = str(tgt_doc.get("id") or tgt_doc.get("slug") or "")
        reset_status = "verified" if src_lines and not bool(source_doc.get("lyricsMissing")) else "unmatched"
        dnm_key = phonetics.make_do_not_merge_key(src_id, tid)
        a, b = (src_id, tid) if src_id <= tid else (tid, src_id)
        tgt_patch: dict[str, Any] = {
            "trackType": tgt_type,
            "matchStatus": "verified",
            "matchCandidates": [],
            "updatedAt": ts_now,
        }
        if tgt_type in ("instrumental", "karaoke"):
            tgt_patch["lyricsMissing"] = False
        return {
            "action": ACTION_KEEP_DISTINCT_SPECIAL,
            "reason": f"target_track_type_{tgt_type}",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tid,
            "targetTitle": str(tgt_doc.get("title") or tid),
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(tgt_doc),
            "lyricsCheck": f"tgt is {tgt_type}",
            "ragaCheck": "-",
            "resolutionSummary": f"Keep Distinct: target is `{tgt_type}` (off Random Stream)",
            "sourcePatch": {
                "matchStatus": reset_status,
                "matchCandidates": [],
                "updatedAt": ts_now,
            },
            "targetIdToPatch": tid,
            "targetPatch": tgt_patch,
            "doNotMergeDocs": [
                {
                    "id": dnm_key,
                    "entityA": a,
                    "entityB": b,
                    "createdBy": AUTO_REVIEWER_EMAIL,
                    "createdAt": ts_now,
                    "note": f"Auto-kept distinct: target classified as {tgt_type}",
                }
            ],
        }

    if len(active_cands) > 1:
        # Check if ALL active competing targets are distinct-language editions of the same bhajan
        # (e.g. Japanese <-> English <-> Sanskrit / Hindi) -> N-way bidirectional cross-link!
        src_lang_multi = _infer_doc_language(source_doc)
        cand_lang_infos: list[tuple[str, str, str]] = []
        all_distinct_langs = bool(src_lang_multi)
        if all_distinct_langs:
            for _, tdoc in active_cands:
                tid_m = str(tdoc.get("id") or tdoc.get("slug") or "").strip()
                tlang_m = _infer_doc_language(tdoc)
                ttitle_m = str(tdoc.get("title") or tid_m).strip() or tid_m
                if not tid_m or not tlang_m or _are_languages_compatible(src_lang_multi, tlang_m):
                    all_distinct_langs = False
                    break
                cand_lang_infos.append((tid_m, ttitle_m, tlang_m))
        if all_distinct_langs and cand_lang_infos:
            src_title_clean = src_title or src_id
            lang_links: list[dict[str, Any]] = []
            dnm_docs_multi: list[dict[str, Any]] = []
            for tid_m, ttitle_m, tlang_m in cand_lang_infos:
                lang_links.append(
                    {
                        "docId": src_id,
                        "link": {"bhajanId": tid_m, "title": ttitle_m, "language": tlang_m},
                    }
                )
                lang_links.append(
                    {
                        "docId": tid_m,
                        "link": {"bhajanId": src_id, "title": src_title_clean, "language": src_lang_multi},
                    }
                )
                dnm_key_m = phonetics.make_do_not_merge_key(src_id, tid_m)
                dnm_docs_multi.append(
                    {
                        "id": hashlib.sha1(dnm_key_m.encode("utf-8")).hexdigest()[:16],
                        "entityA": src_id,
                        "entityB": tid_m,
                        "reason": "different_language_edition",
                        "createdAt": ts_now,
                        "createdBy": AUTO_REVIEWER_EMAIL,
                    }
                )
            for idx_a in range(len(cand_lang_infos)):
                id_a, title_a, lang_a = cand_lang_infos[idx_a]
                for idx_b in range(idx_a + 1, len(cand_lang_infos)):
                    id_b, title_b, lang_b = cand_lang_infos[idx_b]
                    if not _are_languages_compatible(lang_a, lang_b):
                        lang_links.append(
                            {"docId": id_a, "link": {"bhajanId": id_b, "title": title_b, "language": lang_b}}
                        )
                        lang_links.append(
                            {"docId": id_b, "link": {"bhajanId": id_a, "title": title_a, "language": lang_a}}
                        )
            lang_summary = ", ".join(tl for _, _, tl in cand_lang_infos)
            cand_names = ", ".join(tt for _, tt, _ in cand_lang_infos[:3])
            return {
                "action": ACTION_LINK_LANGUAGE_VERSIONS,
                "reason": "different_language_edition_multi",
                "sourceId": src_id,
                "sourceTitle": src_title_clean,
                "targetId": cand_lang_infos[0][0],
                "targetTitle": cand_names,
                "sourceLanguage": src_lang_multi,
                "targetLanguage": lang_summary,
                "sourceSources": _summarize_sources(source_doc),
                "targetSources": " | ".join(_summarize_sources(t) for _, t in active_cands[:2]),
                "lyricsCheck": f"{len(cand_lang_infos)} distinct-language editions",
                "ragaCheck": "-",
                "resolutionSummary": f"Keep Distinct & N-Way Cross-Link ({src_lang_multi} <-> {lang_summary})",
                "sourcePatch": {
                    "matchStatus": "verified",
                    "matchCandidates": None,
                    "updatedAt": ts_now,
                },
                "languagePatches": (
                    {src_id: src_lang_multi} if not str(source_doc.get("language") or "").strip() else {}
                ),
                "languageLinks": lang_links,
                "doNotMergeDocs": dnm_docs_multi,
                "logEntry": {
                    "id": f"auto_lang_link_multi_{src_id}",
                    "decision": "kept_distinct",
                    "sourceBhajanId": src_id,
                    "sourceTitle": src_title_clean,
                    "targetBhajanId": cand_lang_infos[0][0],
                    "targetTitle": cand_names,
                    "adminNote": f"Auto kept distinct & N-way cross-linked ({src_lang_multi} <-> {lang_summary})",
                    "reviewerEmail": AUTO_REVIEWER_EMAIL,
                    "decidedAt": ts_now,
                    "storageSource": "auto_resolver",
                },
            }

        cand_names = ", ".join(str(t.get("title") or c.get("targetBhajanId")) for c, t in active_cands[:3])
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": "multiple_competing_targets",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": str(active_cands[0][1].get("id") or ""),
            "targetTitle": cand_names,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": " | ".join(_summarize_sources(t) for _, t in active_cands[:2]),
            "lyricsCheck": f"{len(active_cands)} targets; src={len(src_lines)} lines",
            "ragaCheck": "-",
            "resolutionSummary": f"Manual Review ({len(active_cands)} competing targets)",
        }

    cand_meta, target_doc = active_cands[0]
    tgt_id = str(target_doc.get("id") or target_doc.get("slug") or "")
    tgt_title = str(target_doc.get("title") or tgt_id).strip()
    cand_score = float(cand_meta.get("score") or 0.0)
    cand_reason = str(cand_meta.get("reason") or "")

    prep_src = cd.prepare_bhajan(source_doc)
    prep_tgt = cd.prepare_bhajan(target_doc)
    assert prep_src is not None and prep_tgt is not None

    metrics = _compute_lyrics_and_title_metrics(
        prep_src, prep_tgt, source_doc=source_doc, target_doc=target_doc
    )
    lyr_sim = metrics["lyricsSim"]
    body_sim = metrics["bodyLyricsSim"]
    title_prox = metrics["titleProx"]
    shared_rec = metrics["sharedRecording"]
    src_cnt = metrics["srcLinesCount"]
    tgt_cnt = metrics["tgtLinesCount"]

    src_raga_raw = str((source_doc.get("raga") or {}).get("name") or "").strip() if isinstance(source_doc.get("raga"), Mapping) else ""
    tgt_raga_raw = str((target_doc.get("raga") or {}).get("name") or "").strip() if isinstance(target_doc.get("raga"), Mapping) else ""
    raga_ok = cd._are_ragas_compatible(prep_src.raga_key, prep_tgt.raga_key)  # noqa: SLF001
    raga_label = (
        f"OK ({tgt_raga_raw or src_raga_raw or 'Unspecified'})"
        if raga_ok
        else f"DIFF: {src_raga_raw} vs {tgt_raga_raw}"
    )

    lyr_label = (
        f"lyrics={lyr_sim:.2f} ({src_cnt}L/{tgt_cnt}L), title={title_prox:.2f}"
        if lyr_sim is not None
        else f"src={src_cnt}L / tgt={tgt_cnt}L, title={title_prox:.2f}"
    )
    both_sources = f"Src:[{_summarize_sources(source_doc)}] + Tgt:[{_summarize_sources(target_doc)}]"

    # Auto-Keep-Distinct false positives learned from clearance log
    is_shared_diff_bhajan = (
        shared_rec
        and lyr_sim is not None
        and lyr_sim < 0.40
        and title_prox < 0.70
    )
    is_namavali_vs_stanza = (
        not metrics.get("oneLineRepeatMatch")
        and ((src_cnt == 1 and tgt_cnt >= 3) or (tgt_cnt == 1 and src_cnt >= 3))
    )
    if is_shared_diff_bhajan or is_namavali_vs_stanza:
        dnm_reason = (
            "shared_recording_different_bhajans"
            if is_shared_diff_bhajan
            else "namavali_vs_multi_stanza"
        )
        reset_status = "verified" if src_lines and not bool(source_doc.get("lyricsMissing")) else "unmatched"
        dnm_key = phonetics.make_do_not_merge_key(src_id, tgt_id)
        a, b = (src_id, tgt_id) if src_id <= tgt_id else (tgt_id, src_id)
        return {
            "action": ACTION_AUTO_KEEP_DISTINCT,
            "reason": dnm_reason,
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": f"Auto Keep Distinct (`{dnm_reason}`)",
            "sourcePatch": {
                "matchStatus": reset_status,
                "matchCandidates": [],
                "updatedAt": ts_now,
            },
            "doNotMergeDocs": [
                {
                    "id": dnm_key,
                    "entityA": a,
                    "entityB": b,
                    "createdBy": AUTO_REVIEWER_EMAIL,
                    "createdAt": ts_now,
                    "note": f"Auto-kept distinct ({dnm_reason})",
                }
            ],
            "logEntry": {
                "id": f"auto_distinct_{src_id}_{tgt_id}",
                "decision": "kept_distinct",
                "sourceBhajanId": src_id,
                "sourceTitle": src_title,
                "targetBhajanId": tgt_id,
                "targetTitle": tgt_title,
                "candidateScore": cand_score,
                "candidateReason": cand_reason,
                "adminNote": f"Auto-kept distinct ({dnm_reason})",
                "reviewerEmail": AUTO_REVIEWER_EMAIL,
                "decidedAt": ts_now,
                "storageSource": "auto_resolver",
            },
        }

    # Manual review safety gates
    if src_cnt == 0:
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": "source_missing_lyrics",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": "Manual Review (source missing lyrics)",
        }

    if lyr_sim is None or ((src_cnt < 2 or tgt_cnt < 2) and not metrics.get("oneLineRepeatMatch")):
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": "too_few_lyric_lines",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": "Manual Review (too few lyric lines to confirm)",
        }

    if not raga_ok:
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": "different_raga",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": f"Manual Review (different raga: {src_raga_raw} vs {tgt_raga_raw})",
        }

    src_lang = _infer_doc_language(source_doc)
    tgt_lang = _infer_doc_language(target_doc)
    if not _are_languages_compatible(src_lang, tgt_lang):
        src_title_clean = src_title or src_id
        tgt_title_clean = tgt_title or tgt_id
        dnm_key = phonetics.make_do_not_merge_key(src_id, tgt_id)
        dnm_doc_id = hashlib.sha1(dnm_key.encode("utf-8")).hexdigest()[:16]
        src_patch: dict[str, Any] = {
            "matchStatus": "verified",
            "matchCandidates": None,
            "updatedAt": ts_now,
        }
        lang_patches: dict[str, str] = {}
        if src_lang and not str(source_doc.get("language") or "").strip():
            lang_patches[src_id] = src_lang
        if tgt_lang and not str(target_doc.get("language") or "").strip():
            lang_patches[tgt_id] = tgt_lang
        return {
            "action": ACTION_LINK_LANGUAGE_VERSIONS,
            "reason": "different_language_edition",
            "sourceId": src_id,
            "sourceTitle": src_title_clean,
            "targetId": tgt_id,
            "targetTitle": tgt_title_clean,
            "sourceLanguage": src_lang,
            "targetLanguage": tgt_lang,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": f"Keep Distinct & Cross-Link ({src_lang} <-> {tgt_lang})",
            "sourcePatch": src_patch,
            "languagePatches": lang_patches,
            "languageLinks": [
                {
                    "docId": src_id,
                    "link": {"bhajanId": tgt_id, "title": tgt_title_clean, "language": tgt_lang},
                },
                {
                    "docId": tgt_id,
                    "link": {"bhajanId": src_id, "title": src_title_clean, "language": src_lang},
                },
            ],
            "doNotMergeDocs": [
                {
                    "id": dnm_doc_id,
                    "entityA": src_id,
                    "entityB": tgt_id,
                    "reason": "different_language_edition",
                    "createdAt": ts_now,
                    "createdBy": AUTO_REVIEWER_EMAIL,
                }
            ],
            "logEntry": {
                "id": f"auto_lang_link_{src_id}_{tgt_id}",
                "decision": "kept_distinct",
                "sourceBhajanId": src_id,
                "sourceTitle": src_title_clean,
                "targetBhajanId": tgt_id,
                "targetTitle": tgt_title_clean,
                "candidateScore": cand_score,
                "candidateReason": cand_reason,
                "adminNote": (
                    f"Auto kept distinct & cross-linked language editions "
                    f"({src_lang} <-> {tgt_lang}; {lyr_label})"
                ),
                "reviewerEmail": AUTO_REVIEWER_EMAIL,
                "decidedAt": ts_now,
                "storageSource": "auto_resolver",
            },
        }

    body_ok = (body_sim is None) or (body_sim >= 0.45)
    tier1_ok = lyr_sim >= 0.75 and (title_prox >= 0.90 or (shared_rec and title_prox >= 0.85))
    pass2_high_lyrics_ok = lyr_sim >= 0.85 and title_prox >= 0.50 and body_ok
    pass2_exact_title_ok = lyr_sim >= 0.70 and title_prox >= 0.96 and body_ok

    if not (tier1_ok or pass2_high_lyrics_ok or pass2_exact_title_ok):
        if lyr_sim < 0.75:
            reason_code = "moderate_or_low_lyrics"
            summary = f"Manual Review (lyrics overlap {lyr_sim:.2f} < 0.75)"
        else:
            reason_code = "low_title_proximity"
            summary = f"Manual Review (title proximity {title_prox:.2f} < 0.90)"
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": reason_code,
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": summary,
        }

    canon_doc, _ = cd.choose_canonical_target(source_doc, target_doc)
    canon_id = str(canon_doc.get("id") or canon_doc.get("slug") or "")
    if canon_id != tgt_id:
        return {
            "action": ACTION_MANUAL_REVIEW,
            "reason": "reversed_canonical_priority",
            "sourceId": src_id,
            "sourceTitle": src_title,
            "targetId": tgt_id,
            "targetTitle": tgt_title,
            "sourceSources": _summarize_sources(source_doc),
            "targetSources": _summarize_sources(target_doc),
            "lyricsCheck": lyr_label,
            "ragaCheck": raga_label,
            "resolutionSummary": "Manual Review (source outranks target priority)",
        }

    target_patch, default_rec_id, rec_tier, alias_doc = _build_merged_target_patch(
        source_doc, target_doc, now_iso=ts_now
    )
    tier_human = {
        "sss_audio": "SSS Audio MP3",
        "sss_video": "SSS Bhajans Video",
        "mandir_video": "Prasanthi Mandir Video",
        "sairhythms_audio": "Sai Rhythms Audio",
        "sairhythms_video": "Sai Rhythms Video",
        "other_vocal": "Other Vocal Recording",
        "none": "No Recording",
    }.get(rec_tier, rec_tier)

    merged_title = str(target_patch.get("title") or tgt_title)
    merged_lang = str(target_patch.get("language") or _infer_doc_language(target_doc) or _infer_doc_language(source_doc) or "Alternate")
    repoint_peer_links: list[dict[str, Any]] = []
    for item in source_doc.get("relatedLanguageVersions") or []:
        if not isinstance(item, Mapping):
            continue
        peer_id = str(item.get("bhajanId") or "").strip()
        if not peer_id or peer_id in (src_id, tgt_id):
            continue
        repoint_peer_links.append(
            {
                "peerId": peer_id,
                "oldId": src_id,
                "newLink": {
                    "bhajanId": tgt_id,
                    "title": merged_title,
                    "language": merged_lang,
                },
            }
        )

    return {
        "action": ACTION_AUTO_MERGE,
        "reason": "high_confidence_vocal_match",
        "sourceId": src_id,
        "sourceTitle": src_title,
        "targetId": tgt_id,
        "targetTitle": merged_title,
        "sourceSources": both_sources,
        "targetSources": _summarize_sources(target_doc),
        "lyricsCheck": lyr_label,
        "ragaCheck": raga_label,
        "defaultRecordingId": default_rec_id,
        "defaultRecordingTier": rec_tier,
        "resolutionSummary": f"Auto-Merge -> `{tgt_id}` | Default: {tier_human} (`{default_rec_id}`)",
        "targetPatch": target_patch,
        "aliasDoc": alias_doc,
        "repointPeerLinks": repoint_peer_links,
        "logEntry": {
            "id": f"auto_merge_{src_id}_{tgt_id}",
            "decision": "merged",
            "sourceBhajanId": src_id,
            "sourceTitle": src_title,
            "targetBhajanId": tgt_id,
            "targetTitle": merged_title,
            "candidateScore": cand_score,
            "candidateReason": cand_reason,
            "defaultRecordingId": default_rec_id,
            "combinedRecordingCount": len(target_patch.get("recordings") or []),
            "adminNote": f"Auto-merged ({lyr_label}; default={rec_tier})",
            "reviewerEmail": AUTO_REVIEWER_EMAIL,
            "decidedAt": ts_now,
            "storageSource": "auto_resolver",
        },
    }


def _fetch_do_not_merge_pairs_rest(project_id: str) -> set[str]:
    base = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
    keys: set[str] = set()
    page_token = ""
    while True:
        q = f"{base}/doNotMergePairs?pageSize=300" + (
            f"&pageToken={urllib.parse.quote(page_token)}" if page_token else ""
        )
        try:
            req = urllib.request.Request(q, headers={"User-Agent": sssmc.USER_AGENT})
            with urllib.request.urlopen(req, timeout=15) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except Exception:
            break
        for raw_doc in payload.get("documents") or []:
            f = raw_doc.get("fields") or {}
            a = str((f.get("entityA") or {}).get("stringValue") or "").strip()
            b = str((f.get("entityB") or {}).get("stringValue") or "").strip()
            if a and b:
                keys.add(phonetics.make_do_not_merge_key(a, b))
        page_token = str(payload.get("nextPageToken") or "")
        if not page_token:
            break
    return keys


def select_review_sample(
    decisions: Sequence[Mapping[str, Any]],
    *,
    sample_size: int = 20,
    mode: str = "stratified",
) -> list[Mapping[str, Any]]:
    """Select either the first `N` items or a representative stratified sample covering all tiers/rules."""
    if sample_size <= 0 or sample_size >= len(decisions):
        return list(decisions)
    if mode == "head":
        return list(decisions[:sample_size])

    rng = random.Random(42)
    buckets: dict[str, list[Mapping[str, Any]]] = {}
    for item in decisions:
        act = str(item.get("action") or "")
        if act == ACTION_AUTO_MERGE:
            key = f"MERGE:{item.get('defaultRecordingTier') or 'other'}"
        elif act == ACTION_MANUAL_REVIEW:
            key = f"MANUAL:{item.get('reason') or 'other'}"
        else:
            key = f"{act}:{item.get('reason') or 'other'}"
        buckets.setdefault(key, []).append(item)

    desired_order = [
        ("MERGE:sss_audio", 4),
        ("MERGE:sss_video", 3),
        ("MERGE:mandir_video", 2),
        ("MERGE:sairhythms_audio", 1),
        ("MERGE:sairhythms_video", 1),
        ("AUTO_KEEP_DISTINCT:shared_recording_different_bhajans", 2),
        ("AUTO_KEEP_DISTINCT:namavali_vs_multi_stanza", 1),
        ("LINK_LANGUAGE_VERSIONS:different_language_edition", 3),
        ("MANUAL:different_raga", 2),
        ("MANUAL:multiple_competing_targets", 2),
        ("MANUAL:source_missing_lyrics", 2),
        ("MANUAL:moderate_or_low_lyrics", 2),
    ]

    chosen: list[Mapping[str, Any]] = []
    chosen_ids: set[str] = set()

    def _take(pool: Sequence[Mapping[str, Any]], count: int) -> None:
        shuffled = list(pool)
        rng.shuffle(shuffled)
        for cand in shuffled:
            if len(chosen) >= sample_size or count <= 0:
                break
            sid = str(cand.get("sourceId") or "")
            if sid and sid not in chosen_ids:
                chosen_ids.add(sid)
                chosen.append(cand)
                count -= 1

    for bkey, quota in desired_order:
        if len(chosen) >= sample_size:
            break
        if bkey in buckets:
            _take(buckets[bkey], quota)

    # Fill any remaining slots across any leftover buckets in round-robin
    if len(chosen) < sample_size:
        for bkey, pool in sorted(buckets.items()):
            if len(chosen) >= sample_size:
                break
            _take(pool, 1)

    if len(chosen) < sample_size:
        _take(decisions, sample_size - len(chosen))

    return chosen


def format_markdown_table(items: Sequence[Mapping[str, Any]]) -> str:
    lines = [
        "| # | Source Bhajan | Target Bhajan | Lyrics & Raga Check | Available Audio/Video | Resolution |",
        "| :---: | :--- | :--- | :--- | :--- | :--- |",
    ]

    def _esc(val: Any, max_len: int = 90) -> str:
        s = re.sub(r"\s+", " ", str(val or "").replace("|", "/")).strip()
        if len(s) > max_len:
            s = s[: max_len - 1] + "…"
        return s

    for idx, item in enumerate(items, start=1):
        src_disp = f"**{_esc(item.get('sourceTitle'), 42)}**<br>`{_esc(item.get('sourceId'), 28)}`"
        tgt_title = _esc(item.get("targetTitle") or "-", 42)
        tgt_id = _esc(item.get("targetId") or "", 28)
        tgt_disp = f"**{tgt_title}**<br>`{tgt_id}`" if tgt_id else tgt_title
        check_disp = f"{_esc(item.get('lyricsCheck'), 48)}<br>Raga: {_esc(item.get('ragaCheck'), 42)}"
        src_avail = _esc(item.get("sourceSources"), 70)
        res_disp = _esc(item.get("resolutionSummary"), 110)
        lines.append(f"| {idx} | {src_disp} | {tgt_disp} | {check_disp} | {src_avail} | {res_disp} |")

    return "\n".join(lines)


def _load_do_not_merge_docs(fs_client: Any) -> list[dict[str, Any]]:
    """Load raw `doNotMergePairs` documents so cloud runs can inspect admin notes & reasons."""
    if fs_client is None:
        return []
    docs: list[dict[str, Any]] = []
    for snap in fs_client.collection("doNotMergePairs").stream():
        data = snap.to_dict() or {}
        if data:
            docs.append(dict(data))
    return docs


def collect_logged_language_link_patches(
    docs_by_id: Mapping[str, Mapping[str, Any]],
    clearance_log_path: Path = DEFAULT_CLEARANCE_LOG_PATH,
    *,
    dnm_docs: Sequence[Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Backfill bidirectional language links for user-cleared different-language pairs from JSONL & Firestore."""
    out: list[dict[str, Any]] = []
    seen_pairs: set[tuple[str, str]] = set()

    def _maybe_append_pair(
        src_id: str,
        tgt_id: str,
        note: str,
        src_title_hint: str = "",
        tgt_title_hint: str = "",
    ) -> None:
        if not src_id or not tgt_id or src_id == tgt_id:
            return
        note_l = (note or "").lower()
        if (
            "different languages" not in note_l
            and "version of the bhajan" not in note_l
            and note_l.strip() != "different_language_edition"
        ):
            return
        pair_key = (min(src_id, tgt_id), max(src_id, tgt_id))
        if pair_key in seen_pairs:
            return
        src_doc = docs_by_id.get(src_id)
        tgt_doc = docs_by_id.get(tgt_id)
        if not src_doc or not tgt_doc:
            return
        seen_pairs.add(pair_key)

        src_lang = _infer_doc_language(src_doc)
        tgt_lang = _infer_doc_language(tgt_doc)
        if not src_lang and tgt_lang:
            src_lang = _infer_missing_lang_from_note(note, tgt_lang)
        if not tgt_lang and src_lang:
            tgt_lang = _infer_missing_lang_from_note(note, src_lang)

        src_title = str(src_doc.get("title") or src_title_hint or src_id).strip()
        tgt_title = str(tgt_doc.get("title") or tgt_title_hint or tgt_id).strip()
        lang_patches: dict[str, str] = {}
        if src_lang and not str(src_doc.get("language") or "").strip():
            lang_patches[src_id] = src_lang
        if tgt_lang and not str(tgt_doc.get("language") or "").strip():
            lang_patches[tgt_id] = tgt_lang

        out.append(
            {
                "sourceId": src_id,
                "targetId": tgt_id,
                "languagePatches": lang_patches,
                "languageLinks": [
                    {
                        "docId": src_id,
                        "link": {
                            "bhajanId": tgt_id,
                            "title": tgt_title,
                            "language": tgt_lang or "Alternate",
                        },
                    },
                    {
                        "docId": tgt_id,
                        "link": {
                            "bhajanId": src_id,
                            "title": src_title,
                            "language": src_lang or "Alternate",
                        },
                    },
                ],
            }
        )

    if clearance_log_path and clearance_log_path.exists():
        try:
            lines = clearance_log_path.read_text(encoding="utf-8").splitlines()
        except OSError:
            lines = []
        for raw in lines:
            line = raw.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if str(row.get("decision") or "") != "kept_distinct":
                continue
            _maybe_append_pair(
                str(row.get("sourceBhajanId") or "").strip(),
                str(row.get("targetBhajanId") or "").strip(),
                str(row.get("adminNote") or ""),
                str(row.get("sourceTitle") or ""),
                str(row.get("targetTitle") or ""),
            )

    for dnm in dnm_docs or []:
        if not isinstance(dnm, Mapping):
            continue
        _maybe_append_pair(
            str(dnm.get("entityA") or "").strip(),
            str(dnm.get("entityB") or "").strip(),
            str(dnm.get("note") or dnm.get("reason") or ""),
        )

    return out


def collect_curated_admin_patches(
    docs_by_id: Mapping[str, Mapping[str, Any]],
    do_not_merge_set: set[str] | frozenset[str] = frozenset(),
    curated_path: Path | None = DEFAULT_CURATED_RESOLUTIONS_PATH,
    *,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Load idempotent curated admin resolutions and emit only unapplied doc patches, restores, & doNotMergePairs."""
    empty_res: dict[str, Any] = {
        "bhajanPatches": {},
        "bhajanCreates": {},
        "doNotMergeDocs": [],
        "entityAliasDeletes": [],
        "youtubeVideoRestores": [],
    }
    if not curated_path or not curated_path.exists():
        return empty_res

    try:
        items = json.loads(curated_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return empty_res

    if not isinstance(items, Sequence) or isinstance(items, (str, bytes)):
        return empty_res

    ts_now = now_iso or crawler.utc_now_iso()
    bhajan_patches: dict[str, dict[str, Any]] = {}
    bhajan_creates: dict[str, dict[str, Any]] = {}
    dnm_docs: list[dict[str, Any]] = []
    entity_alias_deletes: list[dict[str, str]] = []
    youtube_video_restores: list[dict[str, str]] = []
    seen_dnm: set[str] = set()

    for raw in items:
        if not isinstance(raw, Mapping):
            continue

        if str(raw.get("kind") or "").strip() == "undo_merge":
            source_id = str(raw.get("sourceBhajanId") or "").strip()
            target_id = str(raw.get("targetBhajanId") or "").strip()
            target_doc = docs_by_id.get(target_id) if target_id else None

            # Zombie-proof guard: only undo if target still exists AND holds source's recording or alias
            has_merged_rec = False
            has_merged_alias = False
            if target_doc is not None and source_id:
                recs = list(target_doc.get("recordings") or []) + list(target_doc.get("addedRecordings") or [])
                has_merged_rec = any(
                    isinstance(r, Mapping) and str(r.get("id") or "").strip() == source_id
                    for r in recs
                )
                has_merged_alias = source_id in {
                    str(a).strip() for a in (target_doc.get("slugAliases") or []) if str(a).strip()
                }

            undo_needed = bool(target_doc is not None and (has_merged_rec or has_merged_alias))
            if undo_needed:
                restore_spec = raw.get("restoreSourceDoc")
                if source_id and source_id not in docs_by_id and isinstance(restore_spec, Mapping):
                    src_doc = dict(restore_spec)
                    src_doc["updatedAt"] = ts_now
                    src_doc["missingFields"] = crawler.compute_missing_bhajan_fields(src_doc)
                    bhajan_creates[source_id] = src_doc

                revert_spec = raw.get("revertTargetPatch")
                if isinstance(revert_spec, Mapping) and revert_spec:
                    tpatch = dict(revert_spec)
                    tpatch["updatedAt"] = ts_now
                    preview_tgt = {**target_doc, **tpatch}
                    tpatch["missingFields"] = crawler.compute_missing_bhajan_fields(preview_tgt)
                    bhajan_patches[target_id] = tpatch

                delete_alias_id = str(raw.get("deleteAliasId") or "").strip()
                if delete_alias_id:
                    entity_alias_deletes.append(
                        {"aliasId": delete_alias_id, "expectedTargetId": target_id}
                    )

                restore_vid = str(raw.get("restoreYoutubeVideoId") or "").strip()
                if restore_vid and source_id:
                    youtube_video_restores.append(
                        {
                            "videoId": restore_vid,
                            "fromBhajanId": target_id,
                            "toBhajanId": source_id,
                        }
                    )

            source_exists = bool(source_id and (source_id in docs_by_id or source_id in bhajan_creates))
            if source_id and target_id and source_id != target_id and source_exists and target_doc is not None:
                dnm_key = phonetics.make_do_not_merge_key(source_id, target_id)
                if dnm_key not in do_not_merge_set and dnm_key not in seen_dnm:
                    seen_dnm.add(dnm_key)
                    a, b = (source_id, target_id) if source_id <= target_id else (target_id, source_id)
                    dnm_note = str(raw.get("doNotMergeNote") or "Distinct bhajan per admin undo_merge").strip()
                    dnm_by = str(raw.get("doNotMergeCreatedBy") or "pschax@gmail.com").strip()
                    dnm_docs.append(
                        {
                            "id": dnm_key,
                            "entityA": a,
                            "entityB": b,
                            "createdBy": dnm_by,
                            "createdAt": ts_now,
                            "note": dnm_note,
                        }
                    )
            continue

        bid = str(raw.get("bhajanId") or "").strip()
        existing = docs_by_id.get(bid)
        if not bid or not existing:
            continue

        patch_spec = raw.get("patch") if isinstance(raw.get("patch"), Mapping) else {}
        patch = dict(patch_spec)
        needs_doc_patch = any(existing.get(k) != v for k, v in patch_spec.items())

        append_recs = raw.get("appendRecordings")
        if (
            isinstance(append_recs, Sequence)
            and not isinstance(append_recs, (str, bytes))
            and append_recs
        ):
            base_recs_raw = (
                patch.get("recordings") if "recordings" in patch else existing.get("recordings")
            )
            merged_recs = [dict(r) for r in (base_recs_raw or []) if isinstance(r, Mapping)]
            existing_ids = {
                str(r.get("id") or "").strip()
                for r in merged_recs
                if str(r.get("id") or "").strip()
            }
            existing_yt_ids = {
                str(r.get("youtubeVideoId") or "").strip()
                for r in merged_recs
                if str(r.get("youtubeVideoId") or "").strip()
            }
            needs_append = False
            for rec in append_recs:
                if not isinstance(rec, Mapping):
                    continue
                rec_id = str(rec.get("id") or "").strip()
                yt_id = str(rec.get("youtubeVideoId") or "").strip()
                if (rec_id and rec_id in existing_ids) or (yt_id and yt_id in existing_yt_ids):
                    continue
                merged_recs.append(dict(rec))
                if rec_id:
                    existing_ids.add(rec_id)
                if yt_id:
                    existing_yt_ids.add(yt_id)
                needs_append = True

            if needs_append:
                patch["recordings"] = merged_recs
                needs_doc_patch = True
                default_if_missing = str(raw.get("defaultRecordingIdIfMissing") or "").strip()
                if default_if_missing and not (
                    str(existing.get("defaultRecordingId") or "").strip()
                    or str(patch.get("defaultRecordingId") or "").strip()
                ):
                    patch["defaultRecordingId"] = default_if_missing

        if needs_doc_patch:
            patch["updatedAt"] = ts_now
            preview = {**existing, **patch}
            patch["missingFields"] = crawler.compute_missing_bhajan_fields(preview)
            bhajan_patches[bid] = patch

        note = str(raw.get("note") or "Distinct bhajan per curated admin resolution").strip()
        for other_raw in raw.get("doNotMergeWith") or []:
            other_id = str(other_raw or "").strip()
            if not other_id or other_id == bid or other_id not in docs_by_id:
                continue
            dnm_key = phonetics.make_do_not_merge_key(bid, other_id)
            if dnm_key in do_not_merge_set or dnm_key in seen_dnm:
                continue
            seen_dnm.add(dnm_key)
            a, b = (bid, other_id) if bid <= other_id else (other_id, bid)
            dnm_docs.append(
                {
                    "id": dnm_key,
                    "entityA": a,
                    "entityB": b,
                    "createdBy": "admin@bhajami",
                    "createdAt": ts_now,
                    "note": note,
                }
            )

    return {
        "bhajanPatches": bhajan_patches,
        "bhajanCreates": bhajan_creates,
        "doNotMergeDocs": dnm_docs,
        "entityAliasDeletes": entity_alias_deletes,
        "youtubeVideoRestores": youtube_video_restores,
    }


def apply_resolutions_to_firestore(
    fs_client: Any,
    decisions: Sequence[Mapping[str, Any]],
    *,
    docs_by_id: Mapping[str, Mapping[str, Any]] | None = None,
    logged_links: Sequence[Mapping[str, Any]] | None = None,
    curated_resolutions: Mapping[str, Any] | None = None,
    max_writes: int = DEFAULT_MAX_WRITES,
    clearance_log_path: Path = DEFAULT_CLEARANCE_LOG_PATH,
    now_iso: str | None = None,
) -> dict[str, int]:
    """Execute AUTO_MERGE, AUTO_KEEP_DISTINCT, KEEP_DISTINCT_SPECIAL, LINK_LANGUAGE_VERSIONS, and CLEAR_STALE live."""
    ts_now = now_iso or crawler.utc_now_iso()
    writes = 0
    merged = 0
    kept_distinct = 0
    special_tagged = 0
    language_linked = 0
    cleared_stale = 0
    curated_applied = 0
    log_entries: list[dict[str, Any]] = []
    pending_bhajan_patches: dict[str, dict[str, Any]] = {}
    pending_lang_links: dict[str, dict[str, dict[str, str]]] = {}
    pending_lang_removals: dict[str, set[str]] = {}

    curated_patches = (
        dict(curated_resolutions.get("bhajanPatches") or {})
        if isinstance(curated_resolutions, Mapping)
        else {}
    )
    curated_creates = (
        dict(curated_resolutions.get("bhajanCreates") or {})
        if isinstance(curated_resolutions, Mapping)
        else {}
    )
    curated_dnm_docs = (
        list(curated_resolutions.get("doNotMergeDocs") or [])
        if isinstance(curated_resolutions, Mapping)
        else []
    )
    curated_alias_deletes = (
        list(curated_resolutions.get("entityAliasDeletes") or [])
        if isinstance(curated_resolutions, Mapping)
        else []
    )
    curated_yt_restores = (
        list(curated_resolutions.get("youtubeVideoRestores") or [])
        if isinstance(curated_resolutions, Mapping)
        else []
    )

    # Avoid double-merging if a source appears as another merge's target in edge cases
    merged_source_ids = {
        str(d["sourceId"]) for d in decisions if d.get("action") == ACTION_AUTO_MERGE
    }

    batch = fs_client.batch()
    batch_ops = 0

    def _commit_if_needed(force: bool = False) -> None:
        nonlocal batch, batch_ops
        if batch_ops >= 350 or (force and batch_ops > 0):
            batch.commit()
            batch = fs_client.batch()
            batch_ops = 0

    def _queue_lang_item(entry: Mapping[str, Any]) -> None:
        lang_patches = entry.get("languagePatches") or {}
        if isinstance(lang_patches, Mapping):
            for doc_id, lang_val in lang_patches.items():
                if doc_id and lang_val:
                    pending_bhajan_patches.setdefault(str(doc_id), {})["language"] = str(lang_val)
                    pending_bhajan_patches[str(doc_id)]["updatedAt"] = ts_now
        for link_op in entry.get("languageLinks") or []:
            if not isinstance(link_op, Mapping):
                continue
            doc_id = str(link_op.get("docId") or "").strip()
            link = link_op.get("link")
            if not doc_id or not isinstance(link, Mapping):
                continue
            target_bid = str(link.get("bhajanId") or "").strip()
            if not target_bid:
                continue
            pending_lang_links.setdefault(doc_id, {})[target_bid] = {
                "bhajanId": target_bid,
                "title": str(link.get("title") or target_bid).strip() or target_bid,
                "language": str(link.get("language") or "Alternate").strip() or "Alternate",
            }

    for item in decisions:
        if writes >= max_writes:
            break
        action = str(item.get("action") or "")
        src_id = str(item.get("sourceId") or "")
        if action == ACTION_AUTO_MERGE:
            tgt_id = str(item.get("targetId") or "")
            if not tgt_id or tgt_id in merged_source_ids:
                continue
            batch.set(
                fs_client.collection("bhajans").document(tgt_id),
                dict(item["targetPatch"]),
                merge=True,
            )
            batch_ops += 1
            writes += 1
            alias_doc = item.get("aliasDoc")
            if isinstance(alias_doc, Mapping) and alias_doc.get("id"):
                batch.set(
                    fs_client.collection("entityAliases").document(str(alias_doc["id"])),
                    dict(alias_doc),
                    merge=True,
                )
                batch_ops += 1
                writes += 1
            batch.delete(fs_client.collection("bhajans").document(src_id))
            batch_ops += 1
            writes += 1
            merged += 1
            for rp in item.get("repointPeerLinks") or []:
                if not isinstance(rp, Mapping):
                    continue
                peer_id = str(rp.get("peerId") or "").strip()
                old_id = str(rp.get("oldId") or "").strip()
                new_link = rp.get("newLink")
                if not peer_id or peer_id in merged_source_ids or not isinstance(new_link, Mapping):
                    continue
                if old_id:
                    pending_lang_removals.setdefault(peer_id, set()).add(old_id)
                new_bid = str(new_link.get("bhajanId") or "").strip()
                if new_bid:
                    pending_lang_links.setdefault(peer_id, {})[new_bid] = {
                        "bhajanId": new_bid,
                        "title": str(new_link.get("title") or new_bid).strip() or new_bid,
                        "language": str(new_link.get("language") or "Alternate").strip() or "Alternate",
                    }
            if isinstance(item.get("logEntry"), Mapping):
                log_entries.append(dict(item["logEntry"]))
        elif action in (ACTION_AUTO_KEEP_DISTINCT, ACTION_KEEP_DISTINCT_SPECIAL):
            if isinstance(item.get("sourcePatch"), Mapping):
                batch.set(
                    fs_client.collection("bhajans").document(src_id),
                    dict(item["sourcePatch"]),
                    merge=True,
                )
                batch_ops += 1
                writes += 1
            if item.get("targetIdToPatch") and isinstance(item.get("targetPatch"), Mapping):
                batch.set(
                    fs_client.collection("bhajans").document(str(item["targetIdToPatch"])),
                    dict(item["targetPatch"]),
                    merge=True,
                )
                batch_ops += 1
                writes += 1
            for dnm in item.get("doNotMergeDocs") or []:
                if isinstance(dnm, Mapping) and dnm.get("id"):
                    batch.set(
                        fs_client.collection("doNotMergePairs").document(str(dnm["id"])),
                        dict(dnm),
                        merge=True,
                    )
                    batch_ops += 1
                    writes += 1
            if action == ACTION_KEEP_DISTINCT_SPECIAL:
                special_tagged += 1
            else:
                kept_distinct += 1
                if isinstance(item.get("logEntry"), Mapping):
                    log_entries.append(dict(item["logEntry"]))
        elif action == ACTION_LINK_LANGUAGE_VERSIONS:
            if isinstance(item.get("sourcePatch"), Mapping):
                pending_bhajan_patches.setdefault(src_id, {}).update(dict(item["sourcePatch"]))
            _queue_lang_item(item)
            for dnm in item.get("doNotMergeDocs") or []:
                if writes >= max_writes:
                    break
                if isinstance(dnm, Mapping) and dnm.get("id"):
                    batch.set(
                        fs_client.collection("doNotMergePairs").document(str(dnm["id"])),
                        dict(dnm),
                        merge=True,
                    )
                    batch_ops += 1
                    writes += 1
            language_linked += 1
            if isinstance(item.get("logEntry"), Mapping):
                log_entries.append(dict(item["logEntry"]))
        elif action == ACTION_CLEAR_STALE and isinstance(item.get("sourcePatch"), Mapping):
            batch.set(
                fs_client.collection("bhajans").document(src_id),
                dict(item["sourcePatch"]),
                merge=True,
            )
            batch_ops += 1
            writes += 1
            cleared_stale += 1

        _commit_if_needed(False)

    def _needs_logged_patch(entry: Mapping[str, Any]) -> bool:
        if entry.get("languagePatches"):
            return True
        for link_op in entry.get("languageLinks") or []:
            if not isinstance(link_op, Mapping):
                continue
            doc_id = str(link_op.get("docId") or "").strip()
            link = link_op.get("link") or {}
            target_bid = str((link if isinstance(link, Mapping) else {}).get("bhajanId") or "").strip()
            if not doc_id or not target_bid:
                continue
            existing_doc = (docs_by_id or {}).get(doc_id) or {}
            existing_ids = {
                str(x.get("bhajanId") or "").strip()
                for x in (existing_doc.get("relatedLanguageVersions") or [])
                if isinstance(x, Mapping)
            }
            if target_bid not in existing_ids:
                return True
        return False

    for logged in logged_links or []:
        if _needs_logged_patch(logged):
            _queue_lang_item(logged)
            language_linked += 1

    for doc_id in sorted(set(pending_lang_links) | set(pending_lang_removals)):
        if doc_id in merged_source_ids:
            continue
        existing_doc = (docs_by_id or {}).get(doc_id) or {}
        raw_existing = existing_doc.get("relatedLanguageVersions") or []
        removals = pending_lang_removals.get(doc_id) or set()
        filtered_existing = [
            x
            for x in raw_existing
            if not (isinstance(x, Mapping) and str(x.get("bhajanId") or "").strip() in removals)
        ]
        removed_any = len(filtered_existing) != len(raw_existing)
        merged_links, links_changed = _build_related_lang_entries(
            filtered_existing,
            pending_lang_links.get(doc_id) or {},
        )
        if links_changed or removed_any:
            patch = pending_bhajan_patches.setdefault(doc_id, {})
            patch["relatedLanguageVersions"] = merged_links
            patch.setdefault("updatedAt", ts_now)

    for doc_id in sorted(curated_creates):
        if writes >= max_writes:
            break
        batch.set(
            fs_client.collection("bhajans").document(doc_id),
            dict(curated_creates[doc_id]),
            merge=False,
        )
        batch_ops += 1
        writes += 1
        curated_applied += 1
        _commit_if_needed(False)

    for del_spec in curated_alias_deletes:
        if writes >= max_writes:
            break
        if not isinstance(del_spec, Mapping):
            continue
        alias_id = str(del_spec.get("aliasId") or "").strip()
        expected_target_id = str(del_spec.get("expectedTargetId") or "").strip()
        if not alias_id or not expected_target_id:
            continue
        alias_ref = fs_client.collection("entityAliases").document(alias_id)
        if not hasattr(alias_ref, "get"):
            continue
        snap = alias_ref.get()
        if snap.exists:
            alias_data = snap.to_dict() or {}
            if str(alias_data.get("targetBhajanId") or "").strip() == expected_target_id:
                batch.delete(alias_ref)
                batch_ops += 1
                writes += 1
                _commit_if_needed(False)

    for yt_spec in curated_yt_restores:
        if writes >= max_writes:
            break
        if not isinstance(yt_spec, Mapping):
            continue
        vid = str(yt_spec.get("videoId") or "").strip()
        from_id = str(yt_spec.get("fromBhajanId") or "").strip()
        to_id = str(yt_spec.get("toBhajanId") or "").strip()
        if not vid or not to_id:
            continue
        y_ref = fs_client.collection("youtubeVideos").document(vid)
        if not hasattr(y_ref, "get"):
            continue
        snap = y_ref.get()
        if snap.exists:
            y_data = snap.to_dict() or {}
            linked = [str(x).strip() for x in (y_data.get("linkedBhajanIds") or []) if str(x).strip()]
            updated_linked: list[str] = []
            seen_linked: set[str] = set()
            for bid in linked:
                if bid == from_id:
                    continue
                if bid not in seen_linked:
                    seen_linked.add(bid)
                    updated_linked.append(bid)
            if to_id not in seen_linked:
                updated_linked.append(to_id)
            if updated_linked != linked:
                batch.set(
                    y_ref,
                    {"linkedBhajanIds": updated_linked, "lastVerifiedAt": ts_now},
                    merge=True,
                )
                batch_ops += 1
                writes += 1
                _commit_if_needed(False)

    for doc_id, patch_data in curated_patches.items():
        if doc_id in merged_source_ids:
            continue
        pending_bhajan_patches.setdefault(doc_id, {}).update(dict(patch_data))
        curated_applied += 1

    for dnm in curated_dnm_docs:
        if writes >= max_writes:
            break
        if isinstance(dnm, Mapping) and dnm.get("id"):
            batch.set(
                fs_client.collection("doNotMergePairs").document(str(dnm["id"])),
                dict(dnm),
                merge=True,
            )
            batch_ops += 1
            writes += 1
            _commit_if_needed(False)

    for doc_id in sorted(pending_bhajan_patches):
        if writes >= max_writes:
            break
        batch.set(
            fs_client.collection("bhajans").document(doc_id),
            dict(pending_bhajan_patches[doc_id]),
            merge=True,
        )
        batch_ops += 1
        writes += 1
        _commit_if_needed(False)

    _commit_if_needed(True)

    if log_entries and clearance_log_path is not None:
        clearance_log_path.parent.mkdir(parents=True, exist_ok=True)
        with clearance_log_path.open("a", encoding="utf-8") as fh:
            for row in log_entries:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    return {
        "firestoreWrites": writes,
        "merged": merged,
        "keptDistinct": kept_distinct,
        "specialTagged": special_tagged,
        "languageLinked": language_linked,
        "clearedStale": cleared_stale,
        "curatedApplied": curated_applied,
    }


def resolve_queue(
    docs: Sequence[Mapping[str, Any]],
    do_not_merge_set: set[str] | frozenset[str] = frozenset(),
    *,
    now_iso: str | None = None,
) -> dict[str, Any]:
    docs_by_id = {
        str(d.get("id") or d.get("slug") or ""): d
        for d in docs
        if str(d.get("id") or d.get("slug") or "")
    }
    queue_docs = [
        d for d in docs if str(d.get("matchStatus") or "").strip() == "needs_verification"
    ]
    queue_docs.sort(key=lambda d: str(d.get("id") or d.get("slug") or ""))

    decisions = [
        evaluate_queue_item(d, docs_by_id, do_not_merge_set, now_iso=now_iso)
        for d in queue_docs
    ]

    action_counts = Counter(d["action"] for d in decisions)
    reason_counts = Counter(f"{d['action']}:{d['reason']}" for d in decisions)
    tier_counts = Counter(
        str(d.get("defaultRecordingTier") or "")
        for d in decisions
        if d["action"] == ACTION_AUTO_MERGE
    )

    return {
        "totalDocs": len(docs),
        "queueCount": len(queue_docs),
        "actionCounts": dict(action_counts),
        "reasonCounts": dict(reason_counts),
        "mergeDefaultTierCounts": dict(tier_counts),
        "decisions": decisions,
        "docsById": docs_by_id,
    }


def mine_doubtful_word_pairs(
    decisions: Sequence[Mapping[str, Any]],
    docs_by_id: Mapping[str, Mapping[str, Any]],
    *,
    min_sim: float = 0.65,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Surface recurring borderline Indic skeleton word mismatches for human lexicon learning."""
    pair_counts: Counter[tuple[str, str, str, str, float]] = Counter()
    for item in decisions:
        if item.get("action") != ACTION_MANUAL_REVIEW or item.get("reason") not in (
            "moderate_or_low_lyrics",
            "low_title_proximity",
        ):
            continue
        sd = docs_by_id.get(str(item.get("sourceId") or ""))
        td = docs_by_id.get(str(item.get("targetId") or ""))
        if not sd or not td:
            continue
        sl = sssmc._extract_roman_lines(sd)[:24]  # noqa: SLF001
        tl = sssmc._extract_roman_lines(td)[:24]  # noqa: SLF001
        if len(sl) < 2 or len(tl) < 2:
            continue
        s_map: dict[str, str] = {}
        t_map: dict[str, str] = {}
        for ln in sl:
            for w in phonetics._fold_diacritics_and_punct(phonetics.strip_refrain_cues(ln)).split():  # noqa: SLF001
                if len(w) >= 3:
                    sk = phonetics.indic_phonetic_skeleton(w)
                    if sk:
                        s_map.setdefault(sk, w)
        for ln in tl:
            for w in phonetics._fold_diacritics_and_punct(phonetics.strip_refrain_cues(ln)).split():  # noqa: SLF001
                if len(w) >= 3:
                    sk = phonetics.indic_phonetic_skeleton(w)
                    if sk:
                        t_map.setdefault(sk, w)
        for ks in set(s_map) - set(t_map):
            best: tuple[float, str] | None = None
            for kt in set(t_map) - set(s_map):
                sim = phonetics.normalized_word_sim(ks, kt)
                if min_sim <= sim < 0.99 and (best is None or sim > best[0]):
                    best = (sim, kt)
            if best is not None:
                kt = best[1]
                wa, wb = sorted([s_map[ks], t_map[kt]])
                pair_counts[(wa, wb, ks, kt, round(best[0], 2))] += 1

    return [
        {
            "wordA": wa,
            "wordB": wb,
            "skelA": ks,
            "skelB": kt,
            "sim": sim,
            "freq": freq,
        }
        for (wa, wb, ks, kt, sim), freq in pair_counts.most_common(limit)
    ]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Auto-resolve high-confidence duplicates using learned admin clearance rules"
    )
    parser.add_argument(
        "--source",
        choices=("firestore", "firestore-rest", "local"),
        default="firestore",
    )
    parser.add_argument("--project-id", default=DEFAULT_FIRESTORE_PROJECT_ID)
    parser.add_argument("--local-json", type=Path, default=SHARED_DATA_DIR / "catalog.json")
    parser.add_argument("--dry-run", action="store_true", help="Read-only preview (default if --apply not passed)")
    parser.add_argument("--apply", action="store_true", help="Apply safe auto-resolutions (requires --publish-firestore)")
    parser.add_argument("--publish-firestore", action="store_true")
    parser.add_argument("--max-writes", type=int, default=DEFAULT_MAX_WRITES)
    parser.add_argument("--sample", type=int, default=20, help="Number of preview rows to include (0 = all)")
    parser.add_argument("--sample-mode", choices=("stratified", "head"), default="stratified")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown")
    parser.add_argument(
        "--mine-word-pairs",
        action="store_true",
        help="Include recurring doubtful Indic word pairs from remaining MANUAL_REVIEW items",
    )
    args = parser.parse_args()

    is_dry_run = args.dry_run or not args.apply
    source = args.source
    if is_dry_run and source == "firestore" and not (
        os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
        or os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON")
    ):
        source = "firestore-rest"

    docs, _, fs_client = sssmc.load_catalog_docs(
        source,
        project_id=args.project_id,
        local_json_path=args.local_json,
    )
    dnm_docs: list[dict[str, Any]] = []
    if fs_client is not None:
        dnm_docs = _load_do_not_merge_docs(fs_client)
        dnm_set = {
            phonetics.make_do_not_merge_key(str(d.get("entityA") or ""), str(d.get("entityB") or ""))
            for d in dnm_docs
            if d.get("entityA") and d.get("entityB")
        }
    elif source == "firestore-rest":
        dnm_set = _fetch_do_not_merge_pairs_rest(args.project_id)
    else:
        dnm_set = set()

    report = resolve_queue(docs, dnm_set)
    sample_rows = select_review_sample(
        report["decisions"], sample_size=args.sample, mode=args.sample_mode
    )

    logged_links = collect_logged_language_link_patches(report["docsById"], dnm_docs=dnm_docs)
    curated_resolutions = collect_curated_admin_patches(report["docsById"], dnm_set)
    apply_stats: dict[str, int] | None = None
    if not is_dry_run:
        if not args.publish_firestore or fs_client is None:
            raise RuntimeError(
                "--apply requires --publish-firestore and --source firestore with Admin credentials."
            )
        apply_stats = apply_resolutions_to_firestore(
            fs_client,
            report["decisions"],
            docs_by_id=report["docsById"],
            logged_links=logged_links,
            curated_resolutions=curated_resolutions,
            max_writes=args.max_writes,
        )

    mined_pairs = (
        mine_doubtful_word_pairs(report["decisions"], report["docsById"])
        if args.mine_word_pairs
        else None
    )

    if args.format == "json":
        payload_out: dict[str, Any] = {
            "dryRun": is_dry_run,
            "totalDocs": report["totalDocs"],
            "queueCount": report["queueCount"],
            "actionCounts": report["actionCounts"],
            "reasonCounts": report["reasonCounts"],
            "mergeDefaultTierCounts": report["mergeDefaultTierCounts"],
            "applyStats": apply_stats,
            "sampleRows": [
                {k: v for k, v in row.items() if k not in ("targetPatch", "sourcePatch", "aliasDoc", "doNotMergeDocs")}
                for row in sample_rows
            ],
        }
        if mined_pairs is not None:
            payload_out["minedWordPairs"] = mined_pairs
        print(json.dumps(payload_out, indent=2, ensure_ascii=False))
        return

    print(f"Queue Summary: {report['queueCount']} `needs_verification` entries out of {report['totalDocs']} docs")
    print(f"Action Counts: {json.dumps(report['actionCounts'])}")
    print(f"Reason Breakdown: {json.dumps(report['reasonCounts'])}")
    print(f"Auto-Merge Default Recording Tiers: {json.dumps(report['mergeDefaultTierCounts'])}")
    if apply_stats is not None:
        print(f"Apply Stats: {json.dumps(apply_stats)}")
    print()
    print(format_markdown_table(sample_rows))
    if mined_pairs:
        print("\nTop Doubtful Word Pairs for Review:")
        for mp in mined_pairs:
            print(f"  {mp['freq']:3d}x  {mp['wordA']} <-> {mp['wordB']} (skel: {mp['skelA']} vs {mp['skelB']}, sim={mp['sim']})")


if __name__ == "__main__":
    main()
