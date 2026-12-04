#!/usr/bin/env python3
"""Devanagari Transliteration & Mislabeled-Script Normalization Pipeline for bhaJamISai.

Targets vocal Sanskrit/Hindi bhajans (and optionally untagged Indic-Roman bhajans)
that have authentic Roman lyrics but no authentic Unicode Devanagari `lyricsSets` entry,
transliterates them line-by-line to canonical Devanagari using Gemini (`gemini-4-hydrogen`
via `google-genai`), verifies line counts, Unicode ratio, and round-trip phonetic
similarity against `phonetics.py`, and writes verified Devanagari masters back to Cloud
Firestore (`bhajans/{id}`) so Web and Mobile clients derive all 8 regional Indic scripts
(`telugu`, `tamil`, `kannada`, `malayalam`, `gujarati`, `gurmukhi`, `bengali`, `assamese`)
instantly offline while preserving curated overrides.

Default mode is strictly read-only (`--source rest --dry-run --limit 25`).
Live Firestore writes require `--apply --publish-firestore`.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import sys
import urllib.parse
from typing import Any, Callable, Iterable, Mapping, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
DEFAULT_FIRESTORE_PROJECT_ID = "saibhajanverse"
DEFAULT_MODEL = "gemini-4-hydrogen"
DEFAULT_MIN_SIM = 0.80
DEFAULT_BATCH_SIZE = 20
DEFAULT_MAX_WRITES = 2600

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import enrich_missing_lyrics as enricher  # noqa: E402
import index_builder  # noqa: E402
import phonetics  # noqa: E402

_INDIC_UNICODE_RE = re.compile(r"[\u0900-\u0D7F]")
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_LATIN_ALPHA_RE = re.compile(r"[A-Za-z]")
_NON_LATIN_SCRIPT_RE = re.compile(r"[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF]")

_INDEPENDENT_VOWELS: dict[int, str] = {
    0x05: "a",
    0x06: "aa",
    0x07: "i",
    0x08: "ii",
    0x09: "u",
    0x0A: "uu",
    0x0B: "ri",
    0x0C: "l",
    0x0D: "e",
    0x0E: "e",
    0x0F: "e",
    0x10: "ai",
    0x11: "o",
    0x12: "o",
    0x13: "o",
    0x14: "au",
}

_CONSONANTS: dict[int, str] = {
    0x15: "k",
    0x16: "kh",
    0x17: "g",
    0x18: "gh",
    0x19: "ng",
    0x1A: "ch",
    0x1B: "chh",
    0x1C: "j",
    0x1D: "jh",
    0x1E: "ny",
    0x1F: "t",
    0x20: "th",
    0x21: "d",
    0x22: "dh",
    0x23: "n",
    0x24: "t",
    0x25: "th",
    0x26: "d",
    0x27: "dh",
    0x28: "n",
    0x29: "n",
    0x2A: "p",
    0x2B: "ph",
    0x2C: "b",
    0x2D: "bh",
    0x2E: "m",
    0x2F: "y",
    0x30: "r",
    0x31: "r",
    0x32: "l",
    0x33: "l",
    0x34: "l",
    0x35: "v",
    0x36: "sh",
    0x37: "sh",
    0x38: "s",
    0x39: "h",
    0x58: "k",
    0x59: "kh",
    0x5A: "g",
    0x5B: "j",
    0x5C: "r",
    0x5D: "r",
    0x5E: "f",
    0x5F: "y",
}

_MATRAS: dict[int, str] = {
    0x3E: "aa",
    0x3F: "i",
    0x40: "ii",
    0x41: "u",
    0x42: "uu",
    0x43: "ri",
    0x44: "ri",
    0x45: "e",
    0x46: "e",
    0x47: "e",
    0x48: "ai",
    0x49: "o",
    0x4A: "o",
    0x4B: "o",
    0x4C: "au",
}


def contains_indic_unicode(text: str) -> bool:
    return bool(_INDIC_UNICODE_RE.search(text or ""))


def contains_devanagari(text: str) -> bool:
    return bool(_DEVANAGARI_RE.search(text or ""))


def transliterate_devanagari_to_roman(text: str) -> str:
    """Mirror of `packages/shared/src/indic-translit.ts` for Devanagari round-trip checks."""
    if not text or not contains_indic_unicode(text):
        return text

    out: list[str] = []
    n = len(text)
    i = 0
    while i < n:
        code = ord(text[i])
        if code < 0x0900 or code > 0x0D7F:
            out.append(text[i])
            i += 1
            continue

        block = code & 0xFF80
        offset = code - block

        if offset == 0x50:
            out.append(" om ")
            i += 1
            continue
        if offset in (0x64, 0x65):
            out.append(" ")
            i += 1
            continue
        if 0x66 <= offset <= 0x6F:
            out.append(str(offset - 0x66))
            i += 1
            continue
        if offset == 0x01:
            out.append("n")
            i += 1
            continue
        if offset == 0x02:
            next_labial = False
            j = i + 1
            while j < n:
                nc = ord(text[j])
                if nc < 0x0900 or nc > 0x0D7F:
                    break
                no = nc - (nc & 0xFF80)
                if no == 0x3C:
                    j += 1
                    continue
                next_labial = 0x2A <= no <= 0x2E
                break
            out.append("m" if next_labial else "n")
            i += 1
            continue
        if offset == 0x03:
            out.append("h")
            i += 1
            continue
        if offset == 0x3D:
            out.append("a")
            i += 1
            continue
        if offset in (0x3C, 0x4D):
            i += 1
            continue

        vowel = _INDEPENDENT_VOWELS.get(offset)
        if vowel is not None:
            out.append(vowel)
            i += 1
            continue

        cons = _CONSONANTS.get(offset)
        if cons is not None:
            out.append(cons)
            look = i + 1
            if look < n:
                nc = ord(text[look])
                if 0x0900 <= nc <= 0x0D7F and (nc - (nc & 0xFF80)) == 0x3C:
                    i = look
                    look += 1
            if look < n:
                nc = ord(text[look])
                if 0x0900 <= nc <= 0x0D7F:
                    no = nc - (nc & 0xFF80)
                    if no == 0x4D:
                        i = look + 1
                        continue
                    matra = _MATRAS.get(no)
                    if matra is not None:
                        out.append(matra)
                        i = look + 1
                        continue
            out.append("a")
            i += 1
            continue

        standalone_matra = _MATRAS.get(offset)
        if standalone_matra is not None:
            out.append(standalone_matra)
        i += 1

    return "".join(out)


def _is_placeholder_set(lset: Mapping[str, Any]) -> bool:
    lines = lset.get("lines") or []
    lang = str(lset.get("language") or "")
    if not isinstance(lines, list) or not any(str(l or "").strip() for l in lines):
        return True
    if re.search(r"title seed", lang, re.IGNORECASE):
        return True
    if any(re.search(r"awaiting sai rhythms", str(l or ""), re.IGNORECASE) for l in lines):
        return True
    return False


def _detect_unicode_script(lines: Sequence[str]) -> str | None:
    joined = "\n".join(str(l or "") for l in lines)
    if not joined:
        return None
    if re.search(r"[\u0900-\u097F]", joined):
        return "devanagari"
    if re.search(r"[\u0C00-\u0C7F]", joined):
        return "telugu"
    if re.search(r"[\u0B80-\u0BFF]", joined):
        return "tamil"
    if re.search(r"[\u0C80-\u0CFF]", joined):
        return "kannada"
    if re.search(r"[\u0D00-\u0D7F]", joined):
        return "malayalam"
    if re.search(r"[\u09F0\u09F1]", joined):
        return "assamese"
    if re.search(r"[\u0980-\u09FF]", joined):
        return "bengali"
    if re.search(r"[\u0A80-\u0AFF]", joined):
        return "gujarati"
    if re.search(r"[\u0B00-\u0B7F]", joined):
        return "odia"
    if re.search(r"[\u0A00-\u0A7F]", joined):
        return "gurmukhi"
    if re.search(r"[\u0600-\u06FF]", joined):
        return "arabic"
    if re.search(r"[\u0400-\u04FF]", joined):
        return "cyrillic"
    if re.search(r"[\u3040-\u30FF\u4E00-\u9FFF]", joined):
        return "cjk"
    return None


def normalize_mislabeled_lyrics_sets(
    lyrics_sets: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], bool]:
    """Relabels non-Roman `lyricsSets` entries containing pure ASCII Latin text to `script='roman'`."""
    out: list[dict[str, Any]] = []
    changed = False

    for raw in lyrics_sets:
        item = dict(raw)
        lines = [str(l or "") for l in (item.get("lines") or [])]
        joined = "\n".join(lines)
        cur_script = str(item.get("script") or "roman").strip().lower() or "roman"
        detected = _detect_unicode_script(lines)

        if detected:
            if detected == "bengali" and cur_script == "assamese":
                out.append(item)
                continue
            if cur_script != detected:
                item["script"] = detected
                changed = True
        elif _LATIN_ALPHA_RE.search(joined) and cur_script != "roman":
            item["script"] = "roman"
            changed = True

        out.append(item)

    return out, changed


def extract_primary_roman_lyrics(bhajan: Mapping[str, Any]) -> list[str] | None:
    """Returns the best authentic Roman Sanskrit/Hindi `lines` array for transliteration."""
    raw_sets = bhajan.get("lyricsSets") or []
    normalized, _ = normalize_mislabeled_lyrics_sets(raw_sets)

    # Prefer Original / Sanskrit / Hindi Roman sets over Variation or English translations
    scored: list[tuple[int, list[str]]] = []
    for item in normalized:
        if _is_placeholder_set(item):
            continue
        script = str(item.get("script") or "roman").strip().lower()
        if script != "roman":
            continue
        lines = [str(l or "").rstrip() for l in (item.get("lines") or []) if str(l or "").strip()]
        if not lines:
            continue
        joined = "\n".join(lines)
        if contains_indic_unicode(joined) or _NON_LATIN_SCRIPT_RE.search(joined):
            continue
        lang = str(item.get("language") or "").strip().lower()
        priority = 2
        if lang in ("original", "roman", "sanskrit", "hindi", "sanskrit / hindi"):
            priority = 0
        elif "variation" in lang:
            priority = 1
        elif lang in ("english", "japanese", "spanish", "french", "german", "arabic"):
            priority = 5
        scored.append((priority, lines))

    if not scored:
        return None
    scored.sort(key=lambda pair: pair[0])
    return scored[0][1]


def _has_authentic_devanagari(bhajan: Mapping[str, Any]) -> bool:
    for item in bhajan.get("lyricsSets") or []:
        if _is_placeholder_set(item):
            continue
        lines = [str(l or "") for l in (item.get("lines") or [])]
        if contains_devanagari("\n".join(lines)):
            return True
    return False


_ENGLISH_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "you",
        "your",
        "with",
        "from",
        "this",
        "that",
        "our",
        "love",
        "lord",
        "light",
        "peace",
        "heart",
        "sing",
        "always",
        "every",
        "within",
        "shine",
        "flame",
        "guide",
        "grace",
        "mercy",
    }
)


def _looks_like_indic_roman(lines: Sequence[str]) -> bool:
    tokens = re.findall(r"[a-z]+", " ".join(lines).lower())
    if not tokens:
        return False
    eng_hits = sum(1 for tok in tokens if tok in _ENGLISH_STOPWORDS)
    return (eng_hits / len(tokens)) < 0.15


def is_eligible_for_devanagari_transliteration(
    bhajan: Mapping[str, Any],
    *,
    include_untagged: bool = False,
) -> bool:
    """Returns True when a vocal bhajan needs Devanagari transliteration."""
    track_type = str(bhajan.get("trackType") or "bhajan").strip().lower()
    if track_type != "bhajan":
        return False
    if bhajan.get("lyricsMissing") is True:
        return False
    if _has_authentic_devanagari(bhajan):
        return False

    roman_lines = extract_primary_roman_lyrics(bhajan)
    if not roman_lines:
        return False

    lang = str(bhajan.get("language") or "").strip().lower()
    if "sanskrit" in lang or "hindi" in lang:
        return True
    if include_untagged and not lang:
        return _looks_like_indic_roman(roman_lines)
    return False


def build_transliteration_prompt(batch_items: Sequence[Mapping[str, Any]]) -> str:
    payload = [
        {
            "id": str(item["id"]),
            "title": str(item.get("title") or ""),
            "language": str(item.get("language") or "Sanskrit / Hindi"),
            "lines": list(item["lines"]),
        }
        for item in batch_items
    ]
    return (
        "You are an expert Sanskrit and Hindi scholar specializing in Sathya Sai Baba devotional bhajans.\n"
        "Transliterate each bhajan's informal Romanized `lines` array line-by-line into accurate Devanagari script.\n\n"
        "Strict rules:\n"
        "1. Preserve the EXACT number of lines per bhajan — never merge, split, or omit lines.\n"
        "2. Preserve parenthetical cues verbatim (or numerals as-is), e.g., `(2)`, `(3)`, `(4)`, `[ ... ]`.\n"
        "3. Use authentic Sanskrit/Hindi devotional orthography (e.g., `शरणम्`, `विट्ठल`, `गणपति`, `पाहि माम्`, `नारायण`, `प्रशान्ति`, `ईश्वर`, `साईं`).\n"
        "4. Where Hindi sung cadence ends on a crisp consonant vs schwa-final Sanskrit (e.g. `Man` vs `Mana`, `Ram` vs `Rama`), reflect natural Devanagari usage cleanly (e.g. `मन्` or `मन`, `राम` or `राम्` consistently with the source line).\n"
        "5. Do NOT translate into Hindi or English — strictly phonetic script transliteration.\n"
        "6. Output ONLY valid JSON matching exactly:\n"
        '{"results": [{"id": "<id>", "lines": ["<line1>", "<line2>"]}]}'
        "\n\nInput bhajans JSON:\n"
        + json.dumps(payload, ensure_ascii=False)
    )


def parse_gemini_transliteration_json(raw_text: str) -> dict[str, list[str]]:
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return {}
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    if not cleaned.startswith("{"):
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            cleaned = cleaned[start : end + 1]
    parsed = json.loads(cleaned)
    rows = parsed.get("results") if isinstance(parsed, dict) else parsed
    if not isinstance(rows, list):
        return {}
    out: dict[str, list[str]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        bid = str(row.get("id") or "").strip()
        lines = row.get("lines")
        if bid and isinstance(lines, list) and all(isinstance(x, str) for x in lines):
            out[bid] = [x.strip() for x in lines]
    return out


def verify_devanagari_transliteration(
    roman_lines: Sequence[str],
    deva_lines: Sequence[str],
    *,
    min_sim: float = DEFAULT_MIN_SIM,
) -> tuple[bool, float, str]:
    """Validates line count, Devanagari script density, and round-trip phonetic similarity."""
    if len(deva_lines) != len(roman_lines) or len(deva_lines) == 0:
        return False, 0.0, f"line_count_mismatch:{len(deva_lines)}!={len(roman_lines)}"

    joined = "\n".join(deva_lines)
    alpha_chars = [ch for ch in joined if ch.isalpha()]
    if not alpha_chars:
        return False, 0.0, "empty_devanagari_text"

    deva_count = sum(1 for ch in alpha_chars if 0x0900 <= ord(ch) <= 0x097F)
    deva_ratio = deva_count / len(alpha_chars)
    if deva_ratio < 0.70:
        return False, 0.0, f"low_devanagari_ratio:{deva_ratio:.2f}"

    round_tripped = [transliterate_devanagari_to_roman(line) for line in deva_lines]
    sim = float(phonetics.compute_indic_lyrics_similarity(list(roman_lines), round_tripped))
    if sim < min_sim:
        return False, sim, f"low_roundtrip_sim:{sim:.3f}"
    return True, sim, "ok"


def call_gemini_transliterate_batch(
    batch_items: Sequence[Mapping[str, Any]],
    *,
    model: str = DEFAULT_MODEL,
    api_key: str | None = None,
) -> dict[str, list[str]]:
    key = (api_key or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("GEMINI_API_KEY is required to run Gemini transliteration.")

    from google import genai  # Lazy import so offline unit tests need zero SDK install

    client = genai.Client(api_key=key)
    prompt = build_transliteration_prompt(batch_items)
    interaction = client.interactions.create(model=model, input=prompt)
    return parse_gemini_transliteration_json(interaction.output_text or "")


def apply_devanagari_to_bhajan_doc(
    doc: Mapping[str, Any],
    deva_lines: Sequence[str] | None,
) -> tuple[dict[str, Any], bool]:
    """Returns `(updated_doc, changed)` normalizing mislabeled scripts & adding Devanagari."""
    updated = dict(doc)
    raw_sets = list(updated.get("lyricsSets") or [])
    normalized_sets, normalized_changed = normalize_mislabeled_lyrics_sets(raw_sets)
    changed = normalized_changed

    if deva_lines and not _has_authentic_devanagari({"lyricsSets": normalized_sets}):
        normalized_sets.append(
            {
                "language": "Sanskrit / Hindi (Devanagari)",
                "script": "devanagari",
                "lines": list(deva_lines),
                "source": "ai_transliterated",
            }
        )
        changed = True

    updated["lyricsSets"] = normalized_sets
    if deva_lines:
        existing_missing = list(updated.get("missingFields") or [])
        filtered_missing = [f for f in existing_missing if f != "alternateScripts"]
        if filtered_missing != existing_missing:
            updated["missingFields"] = filtered_missing
            changed = True

    return updated, changed


def _load_all_docs_rest(project_id: str) -> list[dict[str, Any]]:
    base = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
    meta = enricher._fetch_rest_json(f"{base}/catalogMeta/latest")["fields"]
    shard_ids = [
        v["stringValue"]
        for v in meta.get("shardIds", {}).get("arrayValue", {}).get("values", [])
        if "stringValue" in v
    ]
    ids: list[str] = []
    for sid in shard_ids:
        sdoc = enricher._fetch_rest_json(f"{base}/catalogIndexShards/{urllib.parse.quote(sid, safe='')}")
        for ev in sdoc.get("fields", {}).get("entries", {}).get("arrayValue", {}).get("values", []):
            fields = ev.get("mapValue", {}).get("fields", {})
            bid = fields.get("id", {}).get("stringValue")
            if bid:
                ids.append(bid)

    docs: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        for _, doc in pool.map(lambda bid: enricher._fetch_bhajan_doc_rest(base, bid), ids):
            if doc:
                docs.append(doc)
    return docs


def _load_all_docs_firestore() -> tuple[Any, list[dict[str, Any]]]:
    import firebase_admin
    from firebase_admin import firestore as fb_firestore

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = fb_firestore.client()
    docs: list[dict[str, Any]] = []
    for snap in db.collection("bhajans").stream():
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        docs.append(data)
    return db, docs


def _publish_patches_firestore(
    db: Any,
    patches: Sequence[tuple[str, Mapping[str, Any]]],
    *,
    max_writes: int,
) -> int:
    writes = 0
    batch = db.batch()
    batch_ops = 0
    now_iso = index_builder.utc_now_iso()

    for bid, updated_doc in patches:
        if writes >= max_writes:
            break
        ref = db.collection("bhajans").document(bid)
        patch = {
            "lyricsSets": updated_doc["lyricsSets"],
            "missingFields": updated_doc.get("missingFields", []),
            "updatedAt": now_iso,
        }
        batch.set(ref, patch, merge=True)
        batch_ops += 1
        writes += 1
        if batch_ops >= 400:
            batch.commit()
            batch = db.batch()
            batch_ops = 0

    if batch_ops > 0:
        batch.commit()
    return writes


def run_transliteration_pipeline(
    *,
    source: str = "rest",
    project_id: str = DEFAULT_FIRESTORE_PROJECT_ID,
    limit: int | None = 25,
    batch_size: int = DEFAULT_BATCH_SIZE,
    model: str = DEFAULT_MODEL,
    min_sim: float = DEFAULT_MIN_SIM,
    include_untagged: bool = False,
    only_normalize_mislabeled: bool = False,
    apply: bool = False,
    publish_firestore: bool = False,
    skip_index_rebuild: bool = False,
    max_writes: int = DEFAULT_MAX_WRITES,
    transliterate_fn: Callable[[Sequence[Mapping[str, Any]]], dict[str, list[str]]] | None = None,
) -> dict[str, Any]:
    db = None
    if source == "firestore":
        db, docs = _load_all_docs_firestore()
    else:
        docs = _load_all_docs_rest(project_id)

    docs.sort(key=lambda d: str(d.get("id") or ""))

    normalized_only_count = 0
    eligible: list[tuple[dict[str, Any], list[str]]] = []
    patches: list[tuple[str, dict[str, Any]]] = []
    preview_rows: list[dict[str, Any]] = []
    rejected_rows: list[dict[str, Any]] = []

    for doc in docs:
        bid = str(doc.get("id") or "")
        if not bid:
            continue
        if is_eligible_for_devanagari_transliteration(doc, include_untagged=include_untagged):
            roman_lines = extract_primary_roman_lyrics(doc)
            if roman_lines:
                eligible.append((doc, roman_lines))
        else:
            updated_doc, norm_changed = apply_devanagari_to_bhajan_doc(doc, None)
            if norm_changed:
                normalized_only_count += 1
                patches.append((bid, updated_doc))

    target_eligible = eligible[:limit] if (limit is not None and limit >= 0) else eligible

    if not only_normalize_mislabeled and target_eligible:
        call_fn = transliterate_fn or (
            lambda items: call_gemini_transliterate_batch(items, model=model)
        )
        for i in range(0, len(target_eligible), max(1, batch_size)):
            chunk = target_eligible[i : i + max(1, batch_size)]
            batch_payload = [
                {
                    "id": str(doc["id"]),
                    "title": str(doc.get("title") or doc["id"]),
                    "language": str(doc.get("language") or "Sanskrit / Hindi"),
                    "lines": lines,
                }
                for doc, lines in chunk
            ]
            ai_results = call_fn(batch_payload)
            for doc, roman_lines in chunk:
                bid = str(doc["id"])
                deva_lines = ai_results.get(bid)
                if not deva_lines:
                    rejected_rows.append({"id": bid, "reason": "missing_in_model_response", "sim": 0.0})
                    continue
                ok, sim, reason = verify_devanagari_transliteration(
                    roman_lines, deva_lines, min_sim=min_sim
                )
                if ok:
                    updated_doc, changed = apply_devanagari_to_bhajan_doc(doc, deva_lines)
                    if changed:
                        patches.append((bid, updated_doc))
                    preview_rows.append(
                        {
                            "id": bid,
                            "title": str(doc.get("title") or bid),
                            "sim": round(sim, 3),
                            "romanLines": roman_lines,
                            "devanagariLines": deva_lines,
                        }
                    )
                else:
                    rejected_rows.append(
                        {
                            "id": bid,
                            "title": str(doc.get("title") or bid),
                            "reason": reason,
                            "sim": round(sim, 3),
                            "romanLines": roman_lines,
                            "devanagariLines": deva_lines,
                        }
                    )

    firestore_writes = 0
    if apply and publish_firestore:
        if db is None:
            raise RuntimeError("--publish-firestore requires --source firestore")
        firestore_writes = _publish_patches_firestore(db, patches, max_writes=max_writes)
        if firestore_writes > 0 and not skip_index_rebuild:
            index_builder.build_and_publish(source="firestore", publish_firestore=True)

    return {
        "totalScanned": len(docs),
        "totalEligible": len(eligible),
        "processedEligible": len(target_eligible) if not only_normalize_mislabeled else 0,
        "normalizedMislabeledOnly": normalized_only_count,
        "verifiedCount": len(preview_rows),
        "rejectedCount": len(rejected_rows),
        "plannedPatches": len(patches),
        "firestoreWrites": firestore_writes,
        "preview": preview_rows,
        "rejected": rejected_rows,
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Transliterate Sanskrit/Hindi bhajans to Devanagari.")
    parser.add_argument("--source", choices=("rest", "firestore"), default="rest")
    parser.add_argument("--project-id", default=DEFAULT_FIRESTORE_PROJECT_ID)
    parser.add_argument("--limit", type=int, default=25, help="Max eligible bhajans (-1 for all)")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--min-sim", type=float, default=DEFAULT_MIN_SIM)
    parser.add_argument("--include-untagged", action="store_true")
    parser.add_argument("--only-normalize-mislabeled", action="store_true")
    parser.add_argument("--output-preview", default="")
    parser.add_argument("--max-writes", type=int, default=DEFAULT_MAX_WRITES)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--publish-firestore", action="store_true")
    parser.add_argument("--skip-index-rebuild", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    apply_flag = bool(args.apply) and not bool(args.dry_run)
    limit = None if args.limit < 0 else args.limit

    result = run_transliteration_pipeline(
        source=args.source,
        project_id=args.project_id,
        limit=limit,
        batch_size=args.batch_size,
        model=args.model,
        min_sim=args.min_sim,
        include_untagged=bool(args.include_untagged),
        only_normalize_mislabeled=bool(args.only_normalize_mislabeled),
        apply=apply_flag,
        publish_firestore=bool(args.publish_firestore),
        skip_index_rebuild=bool(args.skip_index_rebuild),
        max_writes=args.max_writes,
    )

    if args.output_preview:
        out_path = Path(args.output_preview)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    summary = {k: v for k, v in result.items() if k not in ("preview", "rejected")}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
