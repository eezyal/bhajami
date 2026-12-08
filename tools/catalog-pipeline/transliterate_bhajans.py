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
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import time
import urllib.parse
from typing import Any, Callable, Iterable, Mapping, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
DEFAULT_FIRESTORE_PROJECT_ID = "saibhajanverse"
DEFAULT_MODEL = "gemini-3.8-flash"
DEFAULT_SERVICE_TIER = "flex"
DEFAULT_THINKING_LEVEL = "medium"
PROMPT_SCHEMA_VERSION = "v2"
DEFAULT_MIN_SIM = 0.80
DEFAULT_BATCH_SIZE = 20
DEFAULT_WORKERS = 4
DEFAULT_FLUSH_EVERY = 40
DEFAULT_MAX_WRITES = 4500

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import enrich_missing_lyrics as enricher  # noqa: E402
import index_builder  # noqa: E402
import phonetics  # noqa: E402

_INDIC_TRANSLIT_LANGUAGE_TOKENS = (
    "sanskrit",
    "hindi",
    "tamil",
    "telugu",
    "kannada",
    "malayalam",
    "marathi",
    "gujarati",
    "bengali",
    "punjabi",
    "odia",
    "oriya",
    "assamese",
    "awadhi",
    "braj",
    "bhojpuri",
    "maithili",
    "konkani",
    "nepali",
)
_INDIC_UNICODE_RE = re.compile(r"[\u0900-\u0D7F]")
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_JAPANESE_UNICODE_RE = re.compile(r"[\u3040-\u30FF\u4E00-\u9FFF]")
_LATIN_ALPHA_RE = re.compile(r"[A-Za-z]")
_NON_LATIN_SCRIPT_RE = re.compile(r"[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF]")
_BOILERPLATE_CTA_LINE_RE = re.compile(
    r"(?:click\s+on\s+the\s+link|to\s+learn\s+this\s+bhajan|subscribe\s+to\s+our|watch\s+the\s+video|https?://|www\.)",
    re.IGNORECASE,
)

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


def contains_japanese_unicode(text: str) -> bool:
    return bool(_JAPANESE_UNICODE_RE.search(text or ""))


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
    if re.search(r"[\u3040-\u30FF]", joined):
        return "japanese"
    if re.search(r"[\u4E00-\u9FFF]", joined):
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
    """Returns the best authentic Roman Indic-language `lines` array for Devanagari transliteration."""
    raw_sets = bhajan.get("lyricsSets") or []
    normalized, _ = normalize_mislabeled_lyrics_sets(raw_sets)

    # Prefer Original / Indian-language Roman sets over Variation or English/Spanish translations
    scored: list[tuple[int, list[str]]] = []
    for item in normalized:
        if _is_placeholder_set(item):
            continue
        script = str(item.get("script") or "roman").strip().lower()
        if script != "roman":
            continue
        lines = [
            str(l or "").rstrip()
            for l in (item.get("lines") or [])
            if str(l or "").strip() and not _BOILERPLATE_CTA_LINE_RE.search(str(l or ""))
        ]
        if not lines:
            continue
        joined = "\n".join(lines)
        if contains_indic_unicode(joined) or _NON_LATIN_SCRIPT_RE.search(joined):
            continue
        lang = str(item.get("language") or "").strip().lower()
        priority = 2
        if (
            lang in ("original", "roman", "sanskrit", "hindi", "sanskrit / hindi")
            or any(tok in lang for tok in _INDIC_TRANSLIT_LANGUAGE_TOKENS)
        ):
            priority = 0
        elif "variation" in lang:
            priority = 1
        elif lang in ("english", "japanese", "spanish", "french", "german", "portuguese", "dutch", "arabic"):
            priority = 5
        scored.append((priority, lines))

    if not scored:
        return None
    scored.sort(key=lambda pair: pair[0])
    return scored[0][1]


def extract_primary_japanese_roman_lyrics(bhajan: Mapping[str, Any]) -> list[str] | None:
    """Returns the authentic Romaji `lines` array for a Japanese bhajan (excluding English/Sanskrit companion sets)."""
    raw_sets = bhajan.get("lyricsSets") or []
    normalized, _ = normalize_mislabeled_lyrics_sets(raw_sets)
    bhajan_lang = str(bhajan.get("language") or "").strip().lower()

    for item in normalized:
        if _is_placeholder_set(item):
            continue
        if str(item.get("script") or "roman").strip().lower() != "roman":
            continue
        set_lang = str(item.get("language") or "").strip().lower()
        if "japanese" in set_lang:
            lines = [
            str(l or "").rstrip()
            for l in (item.get("lines") or [])
            if str(l or "").strip() and not _BOILERPLATE_CTA_LINE_RE.search(str(l or ""))
        ]
            if lines and not contains_japanese_unicode("\n".join(lines)):
                return lines

    if "japanese" in bhajan_lang:
        for item in normalized:
            if _is_placeholder_set(item):
                continue
            if str(item.get("script") or "roman").strip().lower() != "roman":
                continue
            set_lang = str(item.get("language") or "").strip().lower()
            if any(bad in set_lang for bad in ("sanskrit", "hindi", "english", "spanish", "french", "german", "arabic")):
                continue
            lines = [
            str(l or "").rstrip()
            for l in (item.get("lines") or [])
            if str(l or "").strip() and not _BOILERPLATE_CTA_LINE_RE.search(str(l or ""))
        ]
            if lines and not contains_japanese_unicode("\n".join(lines)):
                return lines
    return None


def _partition_script_sets(
    bhajan: Mapping[str, Any],
    predicate: Callable[[str], bool],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Splits authentic sets matching `predicate` into `(human_or_curated, ai_transliterated)`."""
    human_sets: list[dict[str, Any]] = []
    ai_sets: list[dict[str, Any]] = []
    for item in bhajan.get("lyricsSets") or []:
        if not isinstance(item, Mapping) or _is_placeholder_set(item):
            continue
        lines = [str(l or "") for l in (item.get("lines") or [])]
        if not predicate("\n".join(lines)):
            continue
        source_kind = str(item.get("source") or "").strip().lower()
        if source_kind == "ai_transliterated":
            ai_sets.append(dict(item))
        else:
            human_sets.append(dict(item))
    return human_sets, ai_sets


def compute_source_lyrics_hash(lines: Sequence[str]) -> str:
    """Computes a stable 12-char SHA-256 fingerprint over normalized Roman lyrics lines."""
    normalized = [re.sub(r"\s+", " ", str(line or "")).strip().lower() for line in lines]
    filtered = [line for line in normalized if line]
    if not filtered:
        return ""
    payload = f"{PROMPT_SCHEMA_VERSION}\n" + "\n".join(filtered)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def _has_authentic_japanese(bhajan: Mapping[str, Any]) -> bool:
    for item in bhajan.get("lyricsSets") or []:
        if _is_placeholder_set(item):
            continue
        lines = [str(l or "") for l in (item.get("lines") or [])]
        if contains_japanese_unicode("\n".join(lines)):
            return True
    return False


def _is_previously_rejected(
    bhajan: Mapping[str, Any],
    script_key: str,
    current_hash: str,
) -> bool:
    """Returns True when `translitRejected[script_key].sourceHash` matches `current_hash`."""
    if not current_hash:
        return False
    rejected_map = bhajan.get("translitRejected")
    if not isinstance(rejected_map, Mapping):
        return False
    entry = rejected_map.get(script_key)
    if not isinstance(entry, Mapping):
        return False
    return str(entry.get("sourceHash") or "") == current_hash


def mark_transliteration_rejected(
    doc: Mapping[str, Any],
    script_key: str,
    source_hash: str,
    reason: str,
    sim: float,
) -> tuple[dict[str, Any], bool]:
    """Records a deterministic rejection hash so unchanged un-transliteratable docs aren't re-billed."""
    if not source_hash:
        return dict(doc), False
    updated = dict(doc)
    raw_rejected = updated.get("translitRejected")
    next_rejected: dict[str, Any] = dict(raw_rejected) if isinstance(raw_rejected, Mapping) else {}
    existing = next_rejected.get(script_key)
    if (
        isinstance(existing, Mapping)
        and str(existing.get("sourceHash") or "") == source_hash
        and str(existing.get("reason") or "") == reason
    ):
        return updated, False
    next_rejected[script_key] = {
        "sourceHash": source_hash,
        "reason": reason,
        "sim": round(float(sim), 3),
        "at": index_builder.utc_now_iso(),
    }
    updated["translitRejected"] = next_rejected
    return updated, True


def is_eligible_for_japanese_transliteration(
    bhajan: Mapping[str, Any],
    *,
    retry_rejected: bool = False,
) -> bool:
    """Returns True when a vocal Japanese bhajan needs Kanji+Kana transliteration or refresh."""
    track_type = str(bhajan.get("trackType") or "bhajan").strip().lower()
    if track_type != "bhajan":
        return False
    if bhajan.get("lyricsMissing") is True:
        return False
    romaji_lines = extract_primary_japanese_roman_lyrics(bhajan)
    if not romaji_lines:
        return False
    current_hash = compute_source_lyrics_hash(romaji_lines)
    if not retry_rejected and _is_previously_rejected(bhajan, "japanese", current_hash):
        return False
    human_sets, ai_sets = _partition_script_sets(bhajan, contains_japanese_unicode)
    if human_sets:
        return False
    if ai_sets:
        return not any(str(s.get("sourceHash") or "") == current_hash for s in ai_sets)
    return True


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
    retry_rejected: bool = False,
) -> bool:
    """Returns True when a vocal bhajan needs Devanagari transliteration or refresh."""
    track_type = str(bhajan.get("trackType") or "bhajan").strip().lower()
    if track_type != "bhajan":
        return False
    if bhajan.get("lyricsMissing") is True:
        return False

    roman_lines = extract_primary_roman_lyrics(bhajan)
    if not roman_lines:
        return False

    lang = str(bhajan.get("language") or "").strip().lower()
    is_target_lang = any(tok in lang for tok in _INDIC_TRANSLIT_LANGUAGE_TOKENS) or (
        include_untagged and not lang and _looks_like_indic_roman(roman_lines)
    )
    if not is_target_lang:
        return False

    current_hash = compute_source_lyrics_hash(roman_lines)
    if not retry_rejected and _is_previously_rejected(bhajan, "devanagari", current_hash):
        return False

    human_sets, ai_sets = _partition_script_sets(bhajan, contains_devanagari)
    if human_sets:
        return False
    if ai_sets:
        return not any(str(s.get("sourceHash") or "") == current_hash for s in ai_sets)
    return True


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
        "You are an expert Indian languages scholar specializing in Sathya Sai Baba devotional bhajans across Sanskrit, Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi, Nepali, Gujarati, Bengali, and Punjabi.\n"
        "Transliterate each bhajan's informal Romanized `lines` array line-by-line into accurate Devanagari script (the canonical Indic master script used to derive regional Indian scripts).\n\n"
        "Strict rules:\n"
        "1. Preserve the EXACT number of lines per bhajan — never merge, split, or omit lines.\n"
        "2. Preserve parenthetical cues verbatim (or numerals as-is), e.g., `(2)`, `(3)`, `(4)`, `[ ... ]`.\n"
        "3. **Vowel-length heuristic (`i/u/a` vs `ee/oo/aa`)**: Use long vowels (`आ/ा`, `ई/ी`, `ऊ/ू`) ONLY when:\n"
        "   (a) explicitly spelled long in Roman (`aa`, `ee`, `ii`, `oo`, `uu`, e.g., `Paahi Maam` -> `पाहि माम्`, `Sayeesha` -> `सायीश`, `Roopa` -> `रूप`, `Devee` -> `देवी`), OR\n"
        "   (b) on the **final syllable of a line** when the line ends on a vowel (sung lines sustain line-ending vowels, e.g., `... Janani` at line end -> `जननी`, `... Devi` at line end -> `देवी`, `... Ma` at line end -> `मा`), OR\n"
        "   (c) unmistakable standard Sanskrit long stems (`Narayana` -> `नारायण`, `Mata` -> `माता`, `Durga` -> `दुर्गा`, `Rama` -> `राम`, `Shyama` -> `श्याम`, `Radha` -> `राधा`, `Sita` -> `सीता`, `Gopala` -> `गोपाल`, `Bhagawan` -> `भगवान्`, `Ananda` -> `आनन्द`, `Prashanti` -> `प्रशान्ति`, `Sai` -> `साईं`).\n"
        "   For ALL OTHER **mid-line words** written with a single `i` or `u` (not `ee`/`ii`/`oo`/`uu`), **use the short vowel** (`ि`/`ु`) instead of lengthening it — e.g., mid-line `Jagadodharini` -> `जगदोद्धारिणि` (short final `णि`, NOT `जगदोद्धारिणी`), mid-line `Chandi` -> `चण्डि`, mid-line `Devi` -> `देवि`, mid-line `Parvathi` -> `पार्वति`, mid-line `Ganapathi` -> `गणपति`, mid-line `Hari` -> `हरि`, mid-line `Gowri` -> `गौरि`.\n"
        "4. **`Narayana` heuristic**: Always transliterate `Narayana` (and compounds such as `Adi Narayana`, `Sai Narayana`, `Lakshmi Narayana`, `Sathya Narayana`) as `नारायण` (`nārāyaṇa` — long `ना`, long `रा`, retroflex `ण`).\n"
        "5. Use authentic devotional orthography (e.g., `शरणम्`, `विट्ठल`, `गणपति`, `पाहि माम्`, `नारायण`, `प्रशान्ति`, `ईश्वर`, `साईं`). For Tamil/Telugu/Kannada/Malayalam bhajans, capture short `e/o` vs long `ee/oo` and crisp consonant endings cleanly (`Ganapathiye` -> `गणपतये`, `Neevey` -> `नीवे`, `Charithamu` -> `चरितमु`, `Muruga` -> `मुरुग`).\n"
        "6. **Consonant-ending vs `-a`-ending heuristic (`Ram` vs `Rama`)**: Whenever a word in the Roman lyrics ends in a **consonant** (NOT `-a`), ALWAYS put an explicit Devanagari halant (`्`) on the final consonant so South Indian scripts (Telugu/Tamil/Kannada/Malayalam) render the crisp consonant ending cleanly instead of adding an extra `-a` vowel:\n"
        "   - `Ram` -> `राम्` (Telugu `రామ్`), whereas mid-line `Rama` -> `राम` (Telugu `రామ`), and line-end `Rama` -> `रामा` (Telugu `రాमा`)\n"
        "   - `Shyam` -> `श्याम्` (Telugu `శ్యామ్`), whereas mid-line `Shyama` -> `श्याम` (Telugu `శ్యామ`)\n"
        "   - `Bhagawan` -> `भगवान्`, `Pranam` -> `प्रणाम्`, `Ganesh` -> `गणेश्`, `Gopal` -> `गोपाल्`, `Man` -> `मन्`, `Sagar` -> `सागर्`, `Nidhan` -> `निधान्`, `Nath` -> `नाथ्`, `Sab` -> `सब्`, `Hum` -> `हम्`.\n"
        "   ONLY omit the final halant when the Roman word explicitly ends in `-a` (e.g., `Rama` -> `राम`/`रामा`, `Shyama` -> `श्याम`, `Gopala` -> `गोपाल`, `Ganesha` -> `गणेश`, `Narayana` -> `नारायण`, `Deva` -> `देव`, `Shiva` -> `शिव`).\n"
        "7. Do NOT translate into Hindi or English — strictly phonetic script transliteration.\n"
        "8. Output ONLY valid JSON matching exactly:\n"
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


def _normalize_roundtrip_for_verify(text: str) -> str:
    """Normalizes systematic Devanagari→Roman spelling variants for round-trip scoring only."""
    s = str(text or "").lower()
    s = re.sub(r"ng([kg])", r"n\1", s)
    s = re.sub(r"ny([cj])", r"n\1", s)
    s = re.sub(r"jny", "gn", s)
    s = re.sub(r"gy", "gn", s)
    s = re.sub(r"\bsa+i+n?\b", "sai", s)
    s = re.sub(r"\bmaan\b", "ma", s)
    s = re.sub(r"\b(me|mai|ha|hai|he)n\b", r"\1", s)
    s = re.sub(r"ey\b", "e", s)
    s = re.sub(r"\bomk", "onk", s)
    s = re.sub(r"sam([rvsh])", r"san\1", s)
    s = re.sub(r"ru(?=[bcdfghjklmnpqrstvwxyz])", "ri", s)
    s = re.sub(r"\b[ie]+sh", "ish", s)
    s = re.sub(r"\bli[ye]+\b", "liye", s)
    return s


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

    norm_roman = [_normalize_roundtrip_for_verify(line) for line in roman_lines]
    norm_roundtripped = [
        _normalize_roundtrip_for_verify(transliterate_devanagari_to_roman(line))
        for line in deva_lines
    ]
    sim = float(phonetics.compute_indic_lyrics_similarity(norm_roman, norm_roundtripped))
    if sim < min_sim:
        return False, sim, f"low_roundtrip_sim:{sim:.3f}"
    return True, sim, "ok"


def build_japanese_transliteration_prompt(batch_items: Sequence[Mapping[str, Any]]) -> str:
    payload = [
        {
            "id": str(item["id"]),
            "title": str(item.get("title") or ""),
            "language": str(item.get("language") or "Japanese"),
            "lines": list(item["lines"]),
        }
        for item in batch_items
    ]
    return (
        "You are an expert Japanese translator and Sathya Sai Baba devotional bhajan singer.\n"
        "Convert each Japanese bhajan's Romaji `lines` array line-by-line into natural Japanese script (Kanji + Hiragana, plus Katakana for foreign/Sanskrit devotional words).\n\n"
        "Strict rules:\n"
        "1. Preserve the EXACT number of lines per bhajan — never merge, split, or omit lines.\n"
        "2. Preserve bracketed refrain cues (`[ ... ]`) and numeric cues (`(2)`, `(3)`) verbatim.\n"
        "3. Use natural devotional Japanese Kanji+Kana (e.g., `愛の光でハート満たす`, `全ての命の神`, `サイ・ババ`, `バガヴァン`, `神よ`, `ありがとう`).\n"
        "4. Preserve genuine English phrases cleanly (e.g., `We Love You, We Love You, We Love You Sai Ram` can keep English words or use natural `We Love You` alongside `サイ・ラム`).\n"
        "5. Do NOT translate into English — convert the Japanese Romaji directly into Japanese writing (`日本語`).\n"
        "6. Output ONLY valid JSON matching exactly:\n"
        '{"results": [{"id": "<id>", "lines": ["<line1>", "<line2>"]}]}'
        "\n\nInput bhajans JSON:\n"
        + json.dumps(payload, ensure_ascii=False)
    )


def verify_japanese_transliteration(
    romaji_lines: Sequence[str],
    jp_lines: Sequence[str],
) -> tuple[bool, float, str]:
    """Validates line count and Japanese Unicode character ratio for a Kanji+Kana transliteration."""
    if len(jp_lines) != len(romaji_lines) or len(jp_lines) == 0:
        return False, 0.0, f"line_count_mismatch:{len(jp_lines)}!={len(romaji_lines)}"

    joined = "\n".join(jp_lines)
    alpha_chars = [ch for ch in joined if ch.isalpha() or _JAPANESE_UNICODE_RE.match(ch)]
    if not alpha_chars:
        return False, 0.0, "empty_japanese_text"

    jp_count = sum(1 for ch in alpha_chars if _JAPANESE_UNICODE_RE.match(ch))
    jp_ratio = jp_count / len(alpha_chars)
    if jp_ratio < 0.40:
        return False, jp_ratio, f"low_japanese_ratio:{jp_ratio:.2f}"
    return True, jp_ratio, "ok"


def _resolve_thinking_level(model: str, thinking_level: str | None) -> str | None:
    """Maps CLI/config thinking level safely to model capabilities (`gemini-4-*` uses min `'low'`)."""
    val = (thinking_level or "").strip().lower()
    if not val or val in ("none", "default"):
        return None
    if model.strip().lower().startswith("gemini-4-") and val == "minimal":
        return "low"
    return val


def _record_interaction_usage(
    usage_stats: dict[str, int] | None,
    usage_lock: threading.Lock | None,
    interaction: Any,
) -> None:
    if usage_stats is None:
        return
    usage = getattr(interaction, "usage", None)
    inp = int(getattr(usage, "total_input_tokens", 0) or 0)
    out = int(getattr(usage, "total_output_tokens", 0) or 0)
    thought = int(getattr(usage, "total_thought_tokens", 0) or 0)
    total = int(getattr(usage, "total_tokens", 0) or 0)
    if usage_lock is not None:
        with usage_lock:
            usage_stats["calls"] = usage_stats.get("calls", 0) + 1
            usage_stats["inputTokens"] = usage_stats.get("inputTokens", 0) + inp
            usage_stats["outputTokens"] = usage_stats.get("outputTokens", 0) + out
            usage_stats["thoughtTokens"] = usage_stats.get("thoughtTokens", 0) + thought
            usage_stats["totalTokens"] = usage_stats.get("totalTokens", 0) + total
    else:
        usage_stats["calls"] = usage_stats.get("calls", 0) + 1
        usage_stats["inputTokens"] = usage_stats.get("inputTokens", 0) + inp
        usage_stats["outputTokens"] = usage_stats.get("outputTokens", 0) + out
        usage_stats["thoughtTokens"] = usage_stats.get("thoughtTokens", 0) + thought
        usage_stats["totalTokens"] = usage_stats.get("totalTokens", 0) + total


def _create_translit_interaction(
    prompt: str,
    *,
    model: str,
    service_tier: str | None,
    thinking_level: str | None,
    api_key: str,
    usage_stats: dict[str, int] | None = None,
    usage_lock: threading.Lock | None = None,
) -> dict[str, list[str]]:
    from google import genai  # Lazy import so offline unit tests need zero SDK install

    client = genai.Client(api_key=api_key)
    request_kwargs: dict[str, Any] = {
        "model": model,
        "input": prompt,
        "store": False,
    }
    tier = (service_tier or "").strip().lower()
    if tier and tier != "standard":
        request_kwargs["service_tier"] = tier
    resolved_thinking = _resolve_thinking_level(model, thinking_level)
    if resolved_thinking:
        request_kwargs["generation_config"] = {"thinking_level": resolved_thinking}

    interaction = client.interactions.create(**request_kwargs)
    _record_interaction_usage(usage_stats, usage_lock, interaction)
    return parse_gemini_transliteration_json(interaction.output_text or "")


def call_gemini_transliterate_batch(
    batch_items: Sequence[Mapping[str, Any]],
    *,
    model: str = DEFAULT_MODEL,
    service_tier: str | None = DEFAULT_SERVICE_TIER,
    thinking_level: str | None = DEFAULT_THINKING_LEVEL,
    api_key: str | None = None,
    usage_stats: dict[str, int] | None = None,
    usage_lock: threading.Lock | None = None,
) -> dict[str, list[str]]:
    key = (api_key or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("GEMINI_API_KEY is required to run Gemini transliteration.")

    return _create_translit_interaction(
        build_transliteration_prompt(batch_items),
        model=model,
        service_tier=service_tier,
        thinking_level=thinking_level,
        api_key=key,
        usage_stats=usage_stats,
        usage_lock=usage_lock,
    )


def call_gemini_japanese_batch(
    batch_items: Sequence[Mapping[str, Any]],
    *,
    model: str = DEFAULT_MODEL,
    service_tier: str | None = DEFAULT_SERVICE_TIER,
    thinking_level: str | None = DEFAULT_THINKING_LEVEL,
    api_key: str | None = None,
    usage_stats: dict[str, int] | None = None,
    usage_lock: threading.Lock | None = None,
) -> dict[str, list[str]]:
    key = (api_key or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("GEMINI_API_KEY is required to run Gemini Japanese transliteration.")

    return _create_translit_interaction(
        build_japanese_transliteration_prompt(batch_items),
        model=model,
        service_tier=service_tier,
        thinking_level=thinking_level,
        api_key=key,
        usage_stats=usage_stats,
        usage_lock=usage_lock,
    )


def _upsert_ai_script_set(
    doc: Mapping[str, Any],
    new_lines: Sequence[str] | None,
    *,
    language_label: str,
    script_name: str,
    unicode_predicate: Callable[[str], bool],
    extract_source_lines_fn: Callable[[Mapping[str, Any]], list[str] | None],
    source_hash: str | None = None,
) -> tuple[dict[str, Any], bool]:
    """Normalizes mislabeled scripts and upserts an `ai_transliterated` set unless curated."""
    updated = dict(doc)
    raw_sets = list(updated.get("lyricsSets") or [])
    normalized_sets, normalized_changed = normalize_mislabeled_lyrics_sets(raw_sets)
    changed = normalized_changed

    if new_lines:
        human_sets, _ = _partition_script_sets({"lyricsSets": normalized_sets}, unicode_predicate)
        if not human_sets:
            resolved_hash = source_hash
            if resolved_hash is None:
                src_lines = extract_source_lines_fn(updated) or extract_source_lines_fn(doc)
                resolved_hash = compute_source_lyrics_hash(src_lines) if src_lines else ""
            entry: dict[str, Any] = {
                "language": language_label,
                "script": script_name,
                "lines": list(new_lines),
                "source": "ai_transliterated",
            }
            if resolved_hash:
                entry["sourceHash"] = resolved_hash

            ai_idx: int | None = None
            for idx, item in enumerate(normalized_sets):
                if _is_placeholder_set(item):
                    continue
                joined = "\n".join(str(l or "") for l in (item.get("lines") or []))
                if (
                    unicode_predicate(joined)
                    and str(item.get("source") or "").strip().lower() == "ai_transliterated"
                ):
                    ai_idx = idx
                    break

            if ai_idx is not None:
                if normalized_sets[ai_idx] != entry:
                    normalized_sets[ai_idx] = entry
                    changed = True
            else:
                normalized_sets.append(entry)
                changed = True

    updated["lyricsSets"] = normalized_sets
    if new_lines:
        existing_missing = list(updated.get("missingFields") or [])
        filtered_missing = [f for f in existing_missing if f != "alternateScripts"]
        if filtered_missing != existing_missing:
            updated["missingFields"] = filtered_missing
            changed = True
        raw_rejected = updated.get("translitRejected")
        if isinstance(raw_rejected, Mapping) and script_name in raw_rejected:
            next_rejected = {k: v for k, v in raw_rejected.items() if k != script_name}
            updated["translitRejected"] = next_rejected
            changed = True

    return updated, changed


def apply_japanese_to_bhajan_doc(
    doc: Mapping[str, Any],
    jp_lines: Sequence[str] | None,
    *,
    source_hash: str | None = None,
) -> tuple[dict[str, Any], bool]:
    """Returns `(updated_doc, changed)` normalizing mislabeled sets & upserting Japanese Kanji/Kana."""
    return _upsert_ai_script_set(
        doc,
        jp_lines,
        language_label="Japanese (日本語)",
        script_name="japanese",
        unicode_predicate=contains_japanese_unicode,
        extract_source_lines_fn=extract_primary_japanese_roman_lyrics,
        source_hash=source_hash,
    )


def apply_devanagari_to_bhajan_doc(
    doc: Mapping[str, Any],
    deva_lines: Sequence[str] | None,
    *,
    source_hash: str | None = None,
) -> tuple[dict[str, Any], bool]:
    """Returns `(updated_doc, changed)` normalizing mislabeled scripts & upserting Devanagari."""
    lang = str(doc.get("language") or "").strip().lower()
    language_label = (
        "Sanskrit / Hindi (Devanagari)"
        if (not lang or "sanskrit" in lang or "hindi" in lang)
        else "Devanagari"
    )
    return _upsert_ai_script_set(
        doc,
        deva_lines,
        language_label=language_label,
        script_name="devanagari",
        unicode_predicate=contains_devanagari,
        extract_source_lines_fn=extract_primary_roman_lyrics,
        source_hash=source_hash,
    )


def _load_all_docs_rest(
    project_id: str,
    *,
    mode: str = "sanskrit_hindi",
    limit: int | None = None,
    jp_limit: int | None = None,
    include_untagged: bool = False,
    only_normalize_mislabeled: bool = False,
    pinned_ids: Sequence[str] | None = None,
) -> list[dict[str, Any]]:
    base = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
    meta = enricher._fetch_rest_json(f"{base}/catalogMeta/latest")["fields"]
    shard_ids = [
        v["stringValue"]
        for v in meta.get("shardIds", {}).get("arrayValue", {}).get("values", [])
        if "stringValue" in v
    ]
    pinned = [pid.strip() for pid in (pinned_ids or []) if pid and pid.strip()]
    use_prefilter = bool(pinned) or (limit is not None and not only_normalize_mislabeled)

    ids: list[str] = []
    seen_ids: set[str] = set()
    for pid in pinned:
        if pid not in seen_ids:
            seen_ids.add(pid)
            ids.append(pid)

    indic_candidates: list[str] = []
    jp_candidates: list[str] = []
    all_shard_ids: list[str] = []

    for sid in shard_ids:
        sdoc = enricher._fetch_rest_json(f"{base}/catalogIndexShards/{urllib.parse.quote(sid, safe='')}")
        for ev in sdoc.get("fields", {}).get("entries", {}).get("arrayValue", {}).get("values", []):
            fields = ev.get("mapValue", {}).get("fields", {})
            bid = fields.get("id", {}).get("stringValue")
            if not bid:
                continue
            all_shard_ids.append(bid)
            if not use_prefilter:
                continue
            track_type = (fields.get("trackType", {}).get("stringValue") or "bhajan").strip().lower()
            lyrics_missing = bool(fields.get("lyricsMissing", {}).get("booleanValue", False))
            if track_type != "bhajan" or lyrics_missing or bid in seen_ids:
                continue
            lang = (fields.get("language", {}).get("stringValue") or "").strip().lower()
            if mode in ("sanskrit_hindi", "all") and (
                "sanskrit" in lang or "hindi" in lang or (include_untagged and not lang)
            ):
                indic_candidates.append(bid)
            if mode in ("japanese", "all") and "japanese" in lang:
                jp_candidates.append(bid)

    if use_prefilter:
        if mode in ("sanskrit_hindi", "all"):
            indic_cap = max(limit * 2, limit + 15) if limit is not None else len(indic_candidates)
            for bid in sorted(indic_candidates)[:indic_cap]:
                if bid not in seen_ids:
                    seen_ids.add(bid)
                    ids.append(bid)
        if mode in ("japanese", "all"):
            effective_jp_limit = jp_limit if jp_limit is not None else limit
            jp_cap = (
                max(effective_jp_limit * 2, effective_jp_limit + 15)
                if effective_jp_limit is not None
                else len(jp_candidates)
            )
            for bid in sorted(jp_candidates)[:jp_cap]:
                if bid not in seen_ids:
                    seen_ids.add(bid)
                    ids.append(bid)
    else:
        for bid in all_shard_ids:
            if bid not in seen_ids:
                seen_ids.add(bid)
                ids.append(bid)

    docs: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        for _, doc in pool.map(lambda bid: enricher._fetch_bhajan_doc_rest(base, bid), ids):
            if doc:
                docs.append(doc)
    return docs


def _load_all_docs_firestore() -> tuple[Any, list[dict[str, Any]]]:
    import firebase_admin
    from firebase_admin import credentials, firestore as fb_firestore

    if not firebase_admin._apps:
        cred_path = str(os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
        if cred_path and Path(cred_path).exists():
            firebase_admin.initialize_app(credentials.Certificate(cred_path))
        else:
            project_id = os.environ.get("FIREBASE_PROJECT_ID", DEFAULT_FIRESTORE_PROJECT_ID)
            firebase_admin.initialize_app(options={"projectId": project_id})
    db = fb_firestore.client()
    docs: list[dict[str, Any]] = []
    for snap in db.collection("bhajans").stream():
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        docs.append(data)
    return db, docs


class QuotaExhaustedError(RuntimeError):
    """Raised immediately when the API reports a hard project spend cap or quota exhaustion."""


def _is_hard_quota_error(exc: BaseException) -> bool:
    msg = str(exc or "").lower()
    return (
        "spending cap" in msg
        or "insufficient_quota" in msg
        or "exceeded its monthly spending" in msg
        or "payment_required" in msg
        or "prepayment credits" in msg
        or "credits are depleted" in msg
        or "error code: 402" in msg
    )


def _call_batch_with_retry(
    call_fn: Callable[[Sequence[Mapping[str, Any]]], dict[str, list[str]]],
    batch_payload: Sequence[Mapping[str, Any]],
    *,
    retries: int = 3,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, list[str]]:
    """Calls a batch transliteration function with exponential backoff on transient failures."""
    delays = (2.0, 5.0, 10.0)
    last_exc: Exception | None = None
    for attempt in range(max(1, retries)):
        try:
            res = call_fn(batch_payload)
            return res if isinstance(res, dict) else {}
        except Exception as exc:  # noqa: BLE001
            if _is_hard_quota_error(exc):
                raise QuotaExhaustedError(str(exc)) from exc
            last_exc = exc
            if attempt + 1 < retries:
                sleep_fn(delays[min(attempt, len(delays) - 1)])
    print(
        f"[transliterate] batch failed after {retries} attempts ({type(last_exc).__name__}: {last_exc})",
        file=sys.stderr,
    )
    return {}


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
        patch: dict[str, Any] = {
            "lyricsSets": updated_doc["lyricsSets"],
            "missingFields": updated_doc.get("missingFields", []),
            "updatedAt": now_iso,
        }
        if "translitRejected" in updated_doc:
            patch["translitRejected"] = updated_doc.get("translitRejected", {})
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
    mode: str = "sanskrit_hindi",
    limit: int | None = 25,
    jp_limit: int | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
    workers: int = 1,
    flush_every: int = DEFAULT_FLUSH_EVERY,
    model: str = DEFAULT_MODEL,
    service_tier: str = DEFAULT_SERVICE_TIER,
    thinking_level: str = DEFAULT_THINKING_LEVEL,
    min_sim: float = DEFAULT_MIN_SIM,
    include_untagged: bool = False,
    retry_rejected: bool = False,
    only_normalize_mislabeled: bool = False,
    pinned_ids: Sequence[str] | None = None,
    apply: bool = False,
    publish_firestore: bool = False,
    skip_index_rebuild: bool = False,
    max_writes: int = DEFAULT_MAX_WRITES,
    transliterate_fn: Callable[[Sequence[Mapping[str, Any]]], dict[str, list[str]]] | None = None,
    japanese_transliterate_fn: Callable[[Sequence[Mapping[str, Any]]], dict[str, list[str]]] | None = None,
) -> dict[str, Any]:
    effective_limit = None if (limit is not None and limit < 0) else limit
    resolved_jp_limit = effective_limit if jp_limit is None else (None if jp_limit < 0 else jp_limit)

    db = None
    if source == "firestore":
        db, docs = _load_all_docs_firestore()
    else:
        docs = _load_all_docs_rest(
            project_id,
            mode=mode,
            limit=effective_limit,
            jp_limit=resolved_jp_limit,
            include_untagged=include_untagged,
            only_normalize_mislabeled=only_normalize_mislabeled,
            pinned_ids=pinned_ids,
        )

    pinned_order = {
        pid.strip(): idx for idx, pid in enumerate(pinned_ids or []) if pid and pid.strip()
    }
    docs.sort(
        key=lambda d: (
            (0, pinned_order[str(d.get("id") or "")])
            if str(d.get("id") or "") in pinned_order
            else (1, str(d.get("id") or ""))
        )
    )

    run_indic = mode in ("sanskrit_hindi", "all")
    run_japanese = mode in ("japanese", "all")

    normalized_only_count = 0
    eligible_indic: list[tuple[dict[str, Any], list[str], str]] = []
    eligible_jp: list[tuple[dict[str, Any], list[str], str]] = []
    patches_by_id: dict[str, dict[str, Any]] = {}
    pending_write_queue: dict[str, dict[str, Any]] = {}
    preview_rows: list[dict[str, Any]] = []
    rejected_rows: list[dict[str, Any]] = []
    firestore_writes = 0

    def maybe_flush_firestore(*, force: bool = False) -> None:
        nonlocal firestore_writes
        if not (apply and publish_firestore):
            return
        if db is None:
            raise RuntimeError("--publish-firestore requires --source firestore")
        if not pending_write_queue:
            return
        if not force and len(pending_write_queue) < max(1, flush_every):
            return
        remaining = max(0, max_writes - firestore_writes)
        if remaining > 0:
            items = list(pending_write_queue.items())
            firestore_writes += _publish_patches_firestore(db, items, max_writes=remaining)
        pending_write_queue.clear()

    for doc in docs:
        bid = str(doc.get("id") or "")
        if not bid:
            continue
        matched_any = False
        if run_indic and is_eligible_for_devanagari_transliteration(
            doc,
            include_untagged=include_untagged,
            retry_rejected=retry_rejected,
        ):
            roman_lines = extract_primary_roman_lyrics(doc)
            if roman_lines:
                _, ai_deva = _partition_script_sets(doc, contains_devanagari)
                elig_reason = "stale_source_hash" if ai_deva else "missing_script"
                eligible_indic.append((doc, roman_lines, elig_reason))
                matched_any = True
        if run_japanese and is_eligible_for_japanese_transliteration(
            doc,
            retry_rejected=retry_rejected,
        ):
            jp_romaji_lines = extract_primary_japanese_roman_lyrics(doc)
            if jp_romaji_lines:
                _, ai_jp = _partition_script_sets(doc, contains_japanese_unicode)
                elig_reason = "stale_source_hash" if ai_jp else "missing_script"
                eligible_jp.append((doc, jp_romaji_lines, elig_reason))
                matched_any = True
        if not matched_any:
            updated_doc, norm_changed = apply_devanagari_to_bhajan_doc(doc, None)
            if norm_changed:
                normalized_only_count += 1
                patches_by_id[bid] = updated_doc
                pending_write_queue[bid] = updated_doc
                maybe_flush_firestore(force=False)

    target_indic = eligible_indic[:effective_limit] if effective_limit is not None else eligible_indic
    target_jp = eligible_jp[:resolved_jp_limit] if resolved_jp_limit is not None else eligible_jp
    quota_event = threading.Event()
    usage_lock = threading.Lock()
    usage_stats: dict[str, int] = {
        "calls": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "thoughtTokens": 0,
        "totalTokens": 0,
    }

    def _run_mode_chunks(
        targets: Sequence[tuple[dict[str, Any], list[str], str]],
        *,
        mode_name: str,
        default_lang: str,
        output_key: str,
        call_fn: Callable[[Sequence[Mapping[str, Any]]], dict[str, list[str]]],
        verify_fn: Callable[[Sequence[str], Sequence[str]], tuple[bool, float, str]],
        apply_fn: Callable[..., tuple[dict[str, Any], bool]],
    ) -> None:
        if not targets or quota_event.is_set():
            return
        step = max(1, batch_size)
        chunks = [targets[i : i + step] for i in range(0, len(targets), step)]
        payloads = [
            [
                {
                    "id": str(doc["id"]),
                    "title": str(doc.get("title") or doc["id"]),
                    "language": str(doc.get("language") or default_lang),
                    "lines": lines,
                }
                for doc, lines, _ in chunk
            ]
            for chunk in chunks
        ]

        processed = 0

        def _invoke_or_skip(payload: Sequence[Mapping[str, Any]]) -> dict[str, list[str]] | None:
            if quota_event.is_set():
                return None
            try:
                return _call_batch_with_retry(call_fn, payload)
            except QuotaExhaustedError as exc:
                if not quota_event.is_set():
                    quota_event.set()
                    print(
                        f"[transliterate] Halting remaining batches due to API spend cap / quota: {exc}",
                        file=sys.stderr,
                        flush=True,
                    )
                return None

        def _process_pair(
            chunk: Sequence[tuple[dict[str, Any], list[str], str]],
            ai_results: Mapping[str, list[str]] | None,
        ) -> None:
            nonlocal processed
            if ai_results is None:
                return
            for doc, src_lines, elig_reason in chunk:
                processed += 1
                bid = str(doc["id"])
                out_lines = ai_results.get(bid)
                if not out_lines:
                    rejected_rows.append(
                        {"id": bid, "mode": mode_name, "reason": "missing_in_model_response", "sim": 0.0}
                    )
                    continue
                ok, score, reason = verify_fn(src_lines, out_lines)
                if ok:
                    base_doc = patches_by_id.get(bid, doc)
                    src_hash = compute_source_lyrics_hash(src_lines)
                    updated_doc, changed = apply_fn(base_doc, out_lines, source_hash=src_hash)
                    if changed:
                        patches_by_id[bid] = updated_doc
                        pending_write_queue[bid] = updated_doc
                    preview_rows.append(
                        {
                            "id": bid,
                            "mode": mode_name,
                            "reason": elig_reason,
                            "title": str(doc.get("title") or bid),
                            "sim": round(score, 3),
                            "sourceHash": src_hash,
                            "romanLines": src_lines,
                            output_key: out_lines,
                        }
                    )
                else:
                    src_hash = compute_source_lyrics_hash(src_lines)
                    script_key = "devanagari" if mode_name == "sanskrit_hindi" else "japanese"
                    base_doc = patches_by_id.get(bid, doc)
                    rejected_doc, rej_changed = mark_transliteration_rejected(
                        base_doc, script_key, src_hash, reason, score
                    )
                    if rej_changed:
                        patches_by_id[bid] = rejected_doc
                        pending_write_queue[bid] = rejected_doc
                    rejected_rows.append(
                        {
                            "id": bid,
                            "mode": mode_name,
                            "title": str(doc.get("title") or bid),
                            "reason": reason,
                            "sim": round(score, 3),
                            "sourceHash": src_hash,
                            "romanLines": src_lines,
                            output_key: out_lines,
                        }
                    )
            maybe_flush_firestore(force=False)
            print(
                f"[{mode_name} {processed}/{len(targets)}] verified={len(preview_rows)} rejected={len(rejected_rows)} writes={firestore_writes}",
                file=sys.stderr,
                flush=True,
            )

        if workers > 1 and len(payloads) > 1:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for chunk, ai_results in zip(chunks, pool.map(_invoke_or_skip, payloads)):
                    _process_pair(chunk, ai_results)
        else:
            for chunk, payload in zip(chunks, payloads):
                if quota_event.is_set():
                    break
                _process_pair(chunk, _invoke_or_skip(payload))

    if not only_normalize_mislabeled and target_indic:
        call_fn = transliterate_fn or (
            lambda items: call_gemini_transliterate_batch(
                items,
                model=model,
                service_tier=service_tier,
                thinking_level=thinking_level,
                usage_stats=usage_stats,
                usage_lock=usage_lock,
            )
        )
        _run_mode_chunks(
            target_indic,
            mode_name="sanskrit_hindi",
            default_lang="Sanskrit / Hindi",
            output_key="devanagariLines",
            call_fn=call_fn,
            verify_fn=lambda roman_lines, deva_lines: verify_devanagari_transliteration(
                roman_lines, deva_lines, min_sim=min_sim
            ),
            apply_fn=apply_devanagari_to_bhajan_doc,
        )

    if not only_normalize_mislabeled and target_jp:
        jp_call_fn = japanese_transliterate_fn or (
            lambda items: call_gemini_japanese_batch(
                items,
                model=model,
                service_tier=service_tier,
                thinking_level=thinking_level,
                usage_stats=usage_stats,
                usage_lock=usage_lock,
            )
        )
        _run_mode_chunks(
            target_jp,
            mode_name="japanese",
            default_lang="Japanese",
            output_key="japaneseLines",
            call_fn=jp_call_fn,
            verify_fn=verify_japanese_transliteration,
            apply_fn=apply_japanese_to_bhajan_doc,
        )

    patches = list(patches_by_id.items())
    if apply and publish_firestore:
        maybe_flush_firestore(force=True)
        if not quota_event.is_set() or firestore_writes > 0:
            db.collection("syncState").document("transliteration").set(
                {
                    "source": "transliteration",
                    "lastRunAt": index_builder.utc_now_iso(),
                    "mode": mode,
                    "model": model,
                    "serviceTier": service_tier,
                    "thinkingLevel": _resolve_thinking_level(model, thinking_level),
                    "firestoreWrites": firestore_writes,
                    "verifiedCount": len(preview_rows),
                    "rejectedCount": len(rejected_rows),
                },
                merge=True,
            )
        if firestore_writes > 0 and not skip_index_rebuild:
            index_builder.build_index(
                source="firestore",
                publish_firestore=True,
                out_path=Path(tempfile.gettempdir()) / "bhajami-catalog-index.v1.json",
            )

    return {
        "totalScanned": len(docs),
        "mode": mode,
        "model": model,
        "serviceTier": service_tier,
        "thinkingLevel": _resolve_thinking_level(model, thinking_level),
        "totalEligible": len(eligible_indic) + len(eligible_jp),
        "totalEligibleIndic": len(eligible_indic),
        "totalEligibleJapanese": len(eligible_jp),
        "processedEligible": (
            (len(target_indic) + len(target_jp)) if not only_normalize_mislabeled else 0
        ),
        "normalizedMislabeledOnly": normalized_only_count,
        "verifiedCount": len(preview_rows),
        "rejectedCount": len(rejected_rows),
        "plannedPatches": len(patches),
        "firestoreWrites": firestore_writes,
        "stoppedByQuota": quota_event.is_set(),
        "tokenUsage": usage_stats,
        "preview": preview_rows,
        "rejected": rejected_rows,
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Transliterate Sanskrit/Hindi & Japanese bhajans.")
    parser.add_argument("--source", choices=("rest", "firestore"), default="rest")
    parser.add_argument("--project-id", default=DEFAULT_FIRESTORE_PROJECT_ID)
    parser.add_argument("--mode", choices=("sanskrit_hindi", "japanese", "all"), default="sanskrit_hindi")
    parser.add_argument("--limit", type=int, default=25, help="Max eligible bhajans per mode (-1 for all)")
    parser.add_argument("--jp-limit", type=int, default=None, help="Optional max Japanese bhajans (-1 for all; defaults to --limit)")
    parser.add_argument("--bhajan-ids", default="", help="Optional comma-separated bhajan IDs to prioritize first")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS, help="Concurrent Gemini batch workers")
    parser.add_argument("--flush-every", type=int, default=DEFAULT_FLUSH_EVERY, help="Incremental Firestore flush cadence")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--service-tier", choices=("flex", "standard", "priority"), default=DEFAULT_SERVICE_TIER)
    parser.add_argument("--thinking-level", choices=("minimal", "low", "medium", "high", "none"), default=DEFAULT_THINKING_LEVEL)
    parser.add_argument("--min-sim", type=float, default=DEFAULT_MIN_SIM)
    parser.add_argument("--include-untagged", action="store_true")
    parser.add_argument("--retry-rejected", action="store_true")
    parser.add_argument("--only-normalize-mislabeled", action="store_true")
    parser.add_argument("--fail-on-quota", action="store_true", help="Exit non-zero (code 2) if halted by API quota/billing")
    parser.add_argument("--output-preview", default="")
    parser.add_argument("--max-writes", type=int, default=DEFAULT_MAX_WRITES)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--publish-firestore", action="store_true")
    parser.add_argument("--skip-index-rebuild", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    apply_flag = bool(args.apply) and not bool(args.dry_run)
    limit = -1 if args.limit < 0 else args.limit
    jp_limit = None if args.jp_limit is None else (-1 if args.jp_limit < 0 else args.jp_limit)
    pinned_ids = [bid.strip() for bid in str(args.bhajan_ids or "").split(",") if bid.strip()]

    result = run_transliteration_pipeline(
        source=args.source,
        project_id=args.project_id,
        mode=args.mode,
        limit=limit,
        jp_limit=jp_limit,
        batch_size=args.batch_size,
        workers=max(1, args.workers),
        flush_every=max(1, args.flush_every),
        model=args.model,
        service_tier=args.service_tier,
        thinking_level=args.thinking_level,
        min_sim=args.min_sim,
        include_untagged=bool(args.include_untagged),
        retry_rejected=bool(args.retry_rejected),
        only_normalize_mislabeled=bool(args.only_normalize_mislabeled),
        pinned_ids=pinned_ids,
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
    if args.fail_on_quota and result.get("stoppedByQuota"):
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
