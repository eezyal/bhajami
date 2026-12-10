from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

_SPEC_PATH = Path(__file__).resolve().parents[2] / "packages/shared/data/indic-phonetics.json"
with _SPEC_PATH.open("r", encoding="utf-8") as _f:
    _SPEC = json.load(_f)

THRESHOLDS: dict[str, float] = _SPEC["thresholds"]
SCHWA_FOLD_PENALTY: float = float(_SPEC["schwaFoldPenalty"])
_DIACRITIC_MAP: dict[str, str] = _SPEC["diacriticMap"]
_IDF_WEIGHTS: dict[str, float] = _SPEC["idfWeights"]
_TOKEN_ALIASES: dict[str, str] = _SPEC.get("tokenAliases", {})
_NASAL_EXCEPTIONS: set[str] = set(_SPEC["nasalStemExceptions"])
_DEFAULT_EDIT: float = float(_SPEC["substitutionCosts"]["defaultEdit"])
_LYRICS_WEIGHTS: dict[str, float] = _SPEC["lyricsWeights"]

_LEADING_NUM_RE = re.compile(_SPEC["sanitizer"]["leadingNumberRegex"])
_PIPE_SUFFIX_RES = [
    re.compile(pat, re.IGNORECASE) for pat in _SPEC["sanitizer"]["pipeSuffixRegexes"]
]
_HASHTAG_RE = re.compile(_SPEC["sanitizer"]["hashtagRegex"])
_BRACKETED_TAG_RE = re.compile(_SPEC["sanitizer"]["bracketedTagRegex"], re.IGNORECASE)
_TRAILING_TAG_RE = re.compile(_SPEC["sanitizer"]["trailingTagRegex"], re.IGNORECASE)
_REPETITION_RE = re.compile(_SPEC["repetitionRegex"], re.IGNORECASE)
_PUNCTUATION_RE = re.compile(_SPEC["punctuationRegex"])
_VOWEL_CONSONANT_RES = [
    (re.compile(pat), repl) for pat, repl in _SPEC["vowelAndConsonantRules"]
]
_COLLAPSE_CONSONANT_RE = re.compile(_SPEC["collapseDoubledConsonantsRegex"])
_INDIC_SKELETON_SPEC: Mapping[str, Any] = _SPEC.get("indicSkeleton", {})
_REFRAIN_CUE_RE = re.compile(
    str(_INDIC_SKELETON_SPEC.get("refrainCueRegex", r"\[[^\]]*\.\.\.[^\]]*\]")),
    re.IGNORECASE,
)
_LEARNED_SKELETON_EQUIV: dict[str, str] = {
    str(k): str(v)
    for k, v in (_INDIC_SKELETON_SPEC.get("learnedWordEquivalences") or {}).items()
}

_INTERIOR_VOWEL_COSTS: dict[tuple[str, str], float] = {}
for _a, _b, _c in _SPEC["substitutionCosts"]["interiorVowelPairs"]:
    _INTERIOR_VOWEL_COSTS[(_a, _b)] = float(_c)
    _INTERIOR_VOWEL_COSTS[(_b, _a)] = float(_c)

_SINGLE_CHAR_COSTS: dict[tuple[str, str], float] = {}
for _a, _b, _c in _SPEC["substitutionCosts"]["singleCharPairs"]:
    _SINGLE_CHAR_COSTS[(_a, _b)] = float(_c)
    _SINGLE_CHAR_COSTS[(_b, _a)] = float(_c)

_DIGRAPH_TRANSITIONS: list[tuple[str, str, float]] = []
for _a, _b, _c in _SPEC["substitutionCosts"]["digraphPairs"]:
    _DIGRAPH_TRANSITIONS.append((str(_a), str(_b), float(_c)))
    _DIGRAPH_TRANSITIONS.append((str(_b), str(_a), float(_c)))


@dataclass(frozen=True)
class CanonicalWordResult:
    canonical: str
    schwa_folded: bool


def sanitize_title(raw_title: str) -> str:
    s = unicodedata.normalize("NFKC", str(raw_title or "")).strip()
    s = _HASHTAG_RE.sub(" ", s)
    for regex in _PIPE_SUFFIX_RES:
        s = regex.sub(" ", s)
    s = _BRACKETED_TAG_RE.sub(" ", s)
    s = _LEADING_NUM_RE.sub("", s)
    prev = None
    while prev != s:
        prev = s
        s = _TRAILING_TAG_RE.sub("", s).strip()
    return re.sub(r"\s+", " ", s).strip()


def _fold_diacritics_and_punct(text: str) -> str:
    lower = unicodedata.normalize("NFKC", text).lower()
    mapped = "".join(_DIACRITIC_MAP.get(ch, ch) for ch in lower)
    cleaned = _PUNCTUATION_RE.sub(" ", mapped)
    return re.sub(r"\s+", " ", cleaned).strip()


def canonicalize_sanskrit_word_detailed(raw_word: str) -> CanonicalWordResult:
    w = re.sub(r"\s+", "", _fold_diacritics_and_punct(raw_word))
    if not w:
        return CanonicalWordResult(canonical="", schwa_folded=False)

    for regex, repl in _VOWEL_CONSONANT_RES:
        w = regex.sub(repl, w)
    w = _COLLAPSE_CONSONANT_RE.sub(r"\1", w)

    if w in _TOKEN_ALIASES:
        w = _TOKEN_ALIASES[w]

    if w.endswith("a") and len(w) > 2:
        stem = w[:-1]
        if stem in _NASAL_EXCEPTIONS:
            return CanonicalWordResult(canonical=stem, schwa_folded=True)

    return CanonicalWordResult(canonical=w, schwa_folded=False)


def canonicalize_sanskrit_word(raw_word: str) -> str:
    return canonicalize_sanskrit_word_detailed(raw_word).canonical


def canonicalize_phrase(raw_text: str) -> str:
    cleaned = _fold_diacritics_and_punct(sanitize_title(raw_text))
    if not cleaned:
        return ""
    tokens = [canonicalize_sanskrit_word(tok) for tok in cleaned.split()]
    return " ".join(tok for tok in tokens if tok)


def _tokenize_phrase_detailed(raw_text: str) -> list[CanonicalWordResult]:
    cleaned = _fold_diacritics_and_punct(sanitize_title(raw_text))
    if not cleaned:
        return []
    out: list[CanonicalWordResult] = []
    for tok in cleaned.split():
        res = canonicalize_sanskrit_word_detailed(tok)
        if res.canonical:
            out.append(res)
    return out


def _weighted_word_distance(res_a: CanonicalWordResult, res_b: CanonicalWordResult) -> float:
    a = res_a.canonical
    b = res_b.canonical
    m = len(a)
    n = len(b)
    if m == 0 and n == 0:
        return 0.0

    dp = [[math.inf] * (n + 1) for _ in range(m + 1)]
    dp[0][0] = 0.0

    for i in range(m + 1):
        for j in range(n + 1):
            cur = dp[i][j]
            if i < m and cur + _DEFAULT_EDIT < dp[i + 1][j]:
                dp[i + 1][j] = cur + _DEFAULT_EDIT
            if j < n and cur + _DEFAULT_EDIT < dp[i][j + 1]:
                dp[i][j + 1] = cur + _DEFAULT_EDIT
            if i < m and j < n:
                ca = a[i]
                cb = b[j]
                if ca == cb:
                    sub_cost = 0.0
                elif i < m - 1 and j < n - 1 and (ca, cb) in _INTERIOR_VOWEL_COSTS:
                    sub_cost = _INTERIOR_VOWEL_COSTS[(ca, cb)]
                elif (ca, cb) in _SINGLE_CHAR_COSTS:
                    sub_cost = _SINGLE_CHAR_COSTS[(ca, cb)]
                else:
                    sub_cost = _DEFAULT_EDIT
                if cur + sub_cost < dp[i + 1][j + 1]:
                    dp[i + 1][j + 1] = cur + sub_cost

            for f_str, t_str, t_cost in _DIGRAPH_TRANSITIONS:
                lf = len(f_str)
                lt = len(t_str)
                if (
                    i + lf <= m
                    and j + lt <= n
                    and a[i : i + lf] == f_str
                    and b[j : j + lt] == t_str
                    and cur + t_cost < dp[i + lf][j + lt]
                ):
                    dp[i + lf][j + lt] = cur + t_cost

    dist = dp[m][n]
    if res_a.schwa_folded != res_b.schwa_folded:
        dist += SCHWA_FOLD_PENALTY
    return dist


def _normalized_word_sim_from_results(
    res_a: CanonicalWordResult, res_b: CanonicalWordResult
) -> float:
    if not res_a.canonical and not res_b.canonical:
        return 1.0
    max_len = max(len(res_a.canonical), len(res_b.canonical), 1)
    dist = _weighted_word_distance(res_a, res_b)
    return max(0.0, 1.0 - dist / max_len)


def normalized_word_sim(word_a: str, word_b: str) -> float:
    return _normalized_word_sim_from_results(
        canonicalize_sanskrit_word_detailed(word_a),
        canonicalize_sanskrit_word_detailed(word_b),
    )


def _get_idf_weight(canonical_token: str) -> float:
    return float(_IDF_WEIGHTS.get(canonical_token, 1.0))


def compute_title_similarity(title_a: str, title_b: str) -> float:
    toks_a = _tokenize_phrase_detailed(title_a)
    toks_b = _tokenize_phrase_detailed(title_b)
    if not toks_a and not toks_b:
        return 1.0
    if not toks_a or not toks_b:
        return 0.0

    pairs: list[tuple[float, float, int, int]] = []
    for i, ta in enumerate(toks_a):
        for j, tb in enumerate(toks_b):
            sim = _normalized_word_sim_from_results(ta, tb)
            weight = max(_get_idf_weight(ta.canonical), _get_idf_weight(tb.canonical))
            pairs.append((sim, weight, i, j))

    pairs.sort(key=lambda item: (-item[0], -item[1], item[2], item[3]))

    used_a: set[int] = set()
    used_b: set[int] = set()
    matched_weighted_sum = 0.0
    total_weight_sum = 0.0

    for sim, weight, i, j in pairs:
        if i in used_a or j in used_b:
            continue
        used_a.add(i)
        used_b.add(j)
        matched_weighted_sum += weight * sim
        total_weight_sum += weight

    for i, ta in enumerate(toks_a):
        if i not in used_a:
            total_weight_sum += _get_idf_weight(ta.canonical)
    for j, tb in enumerate(toks_b):
        if j not in used_b:
            total_weight_sum += _get_idf_weight(tb.canonical)

    return matched_weighted_sum / total_weight_sum if total_weight_sum > 0 else 0.0


def _jaccard_similarity(set_a: set[str], set_b: set[str]) -> float:
    if not set_a and not set_b:
        return 1.0
    if not set_a or not set_b:
        return 0.0
    inter = len(set_a & set_b)
    union = len(set_a | set_b)
    return inter / union if union > 0 else 0.0


def _build_char_4grams(text: str) -> set[str]:
    compact = re.sub(r"\s+", " ", text).strip()
    if not compact:
        return set()
    if len(compact) < 4:
        return {compact}
    return {compact[i : i + 4] for i in range(len(compact) - 3)}


def _line_set_jaccard_phonetic(norm_a: Sequence[str], norm_b: Sequence[str]) -> float:
    uniq_a = sorted(set(norm_a))
    uniq_b = sorted(set(norm_b))
    if not uniq_a and not uniq_b:
        return 1.0
    if not uniq_a or not uniq_b:
        return 0.0

    set_b = set(uniq_b)
    rem_a: list[str] = []
    matched_b: set[str] = set()
    matches = 0

    for la in uniq_a:
        if la in set_b and la not in matched_b:
            matched_b.add(la)
            matches += 1
        else:
            rem_a.append(la)
    rem_b = [lb for lb in uniq_b if lb not in matched_b]

    fuzzy_pairs: list[tuple[float, str, str, int, int]] = []
    for ia, la in enumerate(rem_a):
        for ib, lb in enumerate(rem_b):
            sim = compute_title_similarity(la, lb)
            if sim >= THRESHOLDS["autoMerge"]:
                fuzzy_pairs.append(
                    (sim, min(la, lb), max(la, lb), ia, ib)
                )

    fuzzy_pairs.sort(key=lambda item: (-item[0], item[1], item[2]))
    used_a: set[int] = set()
    used_b: set[int] = set()
    for _, _, _, ia, ib in fuzzy_pairs:
        if ia in used_a or ib in used_b:
            continue
        used_a.add(ia)
        used_b.add(ib)
        matches += 1

    union = len(uniq_a) + len(uniq_b) - matches
    return matches / union if union > 0 else 0.0


def compute_lyrics_overlap(lines_a: Sequence[str], lines_b: Sequence[str]) -> float:
    def _clean(lines: Sequence[str]) -> list[str]:
        out: list[str] = []
        for line in lines:
            c = canonicalize_phrase(_REPETITION_RE.sub(" ", line))
            if c:
                out.append(c)
        return out

    norm_a = _clean(lines_a)
    norm_b = _clean(lines_b)
    if not norm_a or not norm_b:
        return 0.0

    line_jaccard = _line_set_jaccard_phonetic(norm_a, norm_b)
    gram_jaccard = _jaccard_similarity(
        _build_char_4grams(" ".join(norm_a)),
        _build_char_4grams(" ".join(norm_b)),
    )
    return (
        float(_LYRICS_WEIGHTS["lineJaccard"]) * line_jaccard
        + float(_LYRICS_WEIGHTS["char4gramJaccard"]) * gram_jaccard
    )


def make_do_not_merge_key(entity_a: str, entity_b: str) -> str:
    a = str(entity_a or "").strip()
    b = str(entity_b or "").strip()
    return f"{a}__{b}" if a <= b else f"{b}__{a}"


def evaluate_match_candidate(
    query_title: str,
    candidates: Sequence[Mapping[str, object]],
    *,
    query_lyrics: Sequence[str] | None = None,
    query_id: str | None = None,
    entity_aliases: Mapping[str, str] | None = None,
    do_not_merge_pairs: Iterable[str] | None = None,
) -> dict[str, object]:
    sanitized = sanitize_title(query_title)
    canonical = canonicalize_phrase(sanitized)
    blocked_set = set(do_not_merge_pairs or ())

    def _is_blocked(target_id: str) -> bool:
        if query_id and make_do_not_merge_key(query_id, target_id) in blocked_set:
            return True
        if canonical and make_do_not_merge_key(canonical, target_id) in blocked_set:
            return True
        return False

    if canonical and entity_aliases and canonical in entity_aliases:
        alias_target = entity_aliases[canonical]
        if not _is_blocked(alias_target):
            target_rec = next((c for c in candidates if c.get("id") == alias_target), None)
            target_title = str(target_rec.get("title", alias_target)) if target_rec else alias_target
            return {
                "sanitizedTitle": sanitized,
                "canonicalPhrase": canonical,
                "matchStatus": "verified",
                "bestTargetId": alias_target,
                "bestScore": 1.0,
                "reason": "entity_alias",
                "matchCandidates": [
                    {
                        "targetBhajanId": alias_target,
                        "targetTitle": target_title,
                        "score": 1.0,
                        "reason": "entity_alias",
                    }
                ],
            }

    non_empty_query_lyrics = [str(l).strip() for l in (query_lyrics or []) if str(l).strip()]
    scored: list[dict[str, object]] = []

    for cand in candidates:
        cand_id = str(cand.get("id", ""))
        cand_title = str(cand.get("title", ""))
        if _is_blocked(cand_id):
            continue

        title_sim = compute_title_similarity(sanitized, cand_title)
        raw_cand_lyrics = cand.get("lyricsLines") or ()
        non_empty_cand_lyrics = [
            str(l).strip() for l in raw_cand_lyrics if str(l).strip()  # type: ignore[union-attr]
        ]

        lyrics_overlap: float | None = None
        effective_score = title_sim
        reason = "title_similarity"

        if len(non_empty_query_lyrics) >= 2 and len(non_empty_cand_lyrics) >= 2:
            lyrics_overlap = compute_lyrics_overlap(non_empty_query_lyrics, non_empty_cand_lyrics)
            if lyrics_overlap >= THRESHOLDS["lyricsOverlapMin"]:
                effective_score = max(title_sim, lyrics_overlap)
                reason = "lyrics_confirmed"
            else:
                reason = (
                    "lyrics_mismatch"
                    if title_sim >= THRESHOLDS["autoMerge"]
                    else "lyrics_low_overlap"
                )

        entry: dict[str, object] = {
            "targetBhajanId": cand_id,
            "targetTitle": cand_title,
            "score": effective_score,
            "reason": reason,
        }
        if lyrics_overlap is not None:
            entry["lyricsOverlap"] = lyrics_overlap
        scored.append(entry)

    scored.sort(key=lambda item: (-float(item["score"]), str(item["targetBhajanId"])))

    if not scored:
        return {
            "sanitizedTitle": sanitized,
            "canonicalPhrase": canonical,
            "matchStatus": "unmatched",
            "bestTargetId": None,
            "bestScore": 0.0,
            "reason": "do_not_merge_excluded" if candidates else "no_candidates",
            "matchCandidates": [],
        }

    best = scored[0]
    best_score = float(best["score"])
    best_id = str(best["targetBhajanId"])
    top_candidates = [
        c for idx, c in enumerate(scored) if idx == 0 or float(c["score"]) >= THRESHOLDS["reviewMin"]
    ][:5]

    if best["reason"] == "lyrics_confirmed" and best_score >= THRESHOLDS["reviewMin"]:
        competing = any(
            str(c["targetBhajanId"]) != best_id
            and c["reason"] == "lyrics_confirmed"
            and float(c["score"]) >= THRESHOLDS["autoMerge"]
            and best_score >= THRESHOLDS["autoMerge"]
            for c in scored[1:]
        )
        if competing:
            return {
                "sanitizedTitle": sanitized,
                "canonicalPhrase": canonical,
                "matchStatus": "needs_verification",
                "bestTargetId": best_id,
                "bestScore": best_score,
                "reason": "ambiguous_title",
                "matchCandidates": top_candidates,
            }
        return {
            "sanitizedTitle": sanitized,
            "canonicalPhrase": canonical,
            "matchStatus": "verified",
            "bestTargetId": best_id,
            "bestScore": best_score,
            "reason": "lyrics_confirmed",
            "matchCandidates": top_candidates,
        }

    if best["reason"] == "lyrics_mismatch":
        return {
            "sanitizedTitle": sanitized,
            "canonicalPhrase": canonical,
            "matchStatus": "needs_verification",
            "bestTargetId": best_id,
            "bestScore": best_score,
            "reason": "lyrics_mismatch",
            "matchCandidates": top_candidates,
        }

    if best_score >= THRESHOLDS["autoMerge"]:
        duplicate_high = any(
            str(c["targetBhajanId"]) != best_id and float(c["score"]) >= THRESHOLDS["autoMerge"]
            for c in scored[1:]
        )
        if duplicate_high:
            return {
                "sanitizedTitle": sanitized,
                "canonicalPhrase": canonical,
                "matchStatus": "needs_verification",
                "bestTargetId": best_id,
                "bestScore": best_score,
                "reason": "ambiguous_title",
                "matchCandidates": top_candidates,
            }
        return {
            "sanitizedTitle": sanitized,
            "canonicalPhrase": canonical,
            "matchStatus": "verified",
            "bestTargetId": best_id,
            "bestScore": best_score,
            "reason": "high_confidence_title",
            "matchCandidates": top_candidates,
        }

    if best_score >= THRESHOLDS["reviewMin"]:
        return {
            "sanitizedTitle": sanitized,
            "canonicalPhrase": canonical,
            "matchStatus": "needs_verification",
            "bestTargetId": best_id,
            "bestScore": best_score,
            "reason": "lyrics_mismatch" if best["reason"] == "lyrics_low_overlap" else "doubt_band",
            "matchCandidates": top_candidates,
        }

    return {
        "sanitizedTitle": sanitized,
        "canonicalPhrase": canonical,
        "matchStatus": "unmatched",
        "bestTargetId": None,
        "bestScore": best_score,
        "reason": "below_threshold",
        "matchCandidates": [],
    }


def strip_refrain_cues(raw_text: str) -> str:
    """Strip inline bracketed refrain cues (`[ Rama Naama ... ]`) and repetition markers (`(4)`)."""
    s = _REFRAIN_CUE_RE.sub(" ", str(raw_text or ""))
    s = _REPETITION_RE.sub(" ", s)
    return re.sub(r"\s+", " ", s).strip()


def indic_phonetic_skeleton(raw_word: str) -> str:
    """Fold Romanized Indic spelling/aspiration/diphthong variants to a phonetic skeleton."""
    w = re.sub(r"\s+", "", _fold_diacritics_and_punct(raw_word))
    if not w:
        return ""
    w = re.sub(r"(?:ow|ou)", "au", w)
    w = re.sub(r"(?:ayee+|ayi)", "ai", w)
    if w in ("rey", "dey") or (len(w) > 3 and w.endswith("ey")):
        w = w[:-1]
    w = re.sub(r"aa+", "a", w)
    w = re.sub(r"(?:ee+|ii+)", "i", w)
    w = re.sub(r"(?:oo+|uu+)", "u", w)
    w = w.replace("w", "v").replace("x", "ksh").replace("z", "j")
    w = re.sub(r"([bcdfghjklmnpqrstv])r[ui]", r"\1ri", w)
    w = _COLLAPSE_CONSONANT_RE.sub(r"\1", w)
    w = w.replace("sh", "s").replace("ch", "c")
    w = re.sub(r"([kgcjtdpbr])h+", r"\1", w)
    w = re.sub(r"([a-z])\1+", r"\1", w)
    if len(w) > 3 and w.endswith("a") and w[-2] not in "aeiou":
        w = w[:-1]
    return _LEARNED_SKELETON_EQUIV.get(w, w)


def indic_phrase_skeleton_tokens(raw_text: str) -> list[str]:
    """Return ordered Indic phonetic skeleton tokens for a title or lyric line."""
    cleaned = _fold_diacritics_and_punct(strip_refrain_cues(sanitize_title(raw_text)))
    if not cleaned:
        return []
    return [tok for tok in (indic_phonetic_skeleton(w) for w in cleaned.split()) if tok]


def _spaceless_4grams(text: str) -> set[str]:
    if not text:
        return set()
    if len(text) < 4:
        return {text}
    return {text[i : i + 4] for i in range(len(text) - 3)}


def _plain_edit_distance(a: str, b: str) -> int:
    m, n = len(a), len(b)
    if m == 0:
        return n
    if n == 0:
        return m
    prev = list(range(n + 1))
    for i, ca in enumerate(a, start=1):
        cur = [i] + [0] * n
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
        prev = cur
    return prev[n]


def compute_indic_lyrics_similarity(lines_a: Sequence[str], lines_b: Sequence[str]) -> float:
    """Compute Indic-skeleton token + spaceless 4-gram Jaccard similarity across lyrics."""
    toks_a: list[str] = []
    toks_b: list[str] = []
    for ln in lines_a:
        cleaned = _fold_diacritics_and_punct(strip_refrain_cues(ln))
        toks_a.extend(tok for tok in (indic_phonetic_skeleton(w) for w in cleaned.split()) if tok)
    for ln in lines_b:
        cleaned = _fold_diacritics_and_punct(strip_refrain_cues(ln))
        toks_b.extend(tok for tok in (indic_phonetic_skeleton(w) for w in cleaned.split()) if tok)
    if not toks_a and not toks_b:
        return 1.0
    if not toks_a or not toks_b:
        return 0.0
    set_a = set(toks_a)
    set_b = set(toks_b)
    adj_a = {toks_a[i] + toks_a[i + 1] for i in range(len(toks_a) - 1)}
    adj_b = {toks_b[i] + toks_b[i + 1] for i in range(len(toks_b) - 1)}
    matched_compounds = (set_a & adj_b) | (set_b & adj_a)
    raw_matches = len(set_a & set_b) + len(matched_compounds)
    union_sz = max(1, len(set_a | set_b) - len(matched_compounds))
    tok_jaccard = min(1.0, raw_matches / union_sz)
    flat_a = "".join(toks_a)
    flat_b = "".join(toks_b)
    gram_jaccard = _jaccard_similarity(_spaceless_4grams(flat_a), _spaceless_4grams(flat_b))
    return 0.5 * gram_jaccard + 0.5 * tok_jaccard


def compute_indic_title_similarity(title_a: str, title_b: str) -> float:
    """Compute spaceless Indic-skeleton title similarity handling compound splits and transliteration."""
    toks_a = indic_phrase_skeleton_tokens(title_a)
    toks_b = indic_phrase_skeleton_tokens(title_b)
    if not toks_a and not toks_b:
        return 1.0
    if not toks_a or not toks_b:
        return 0.0
    flat_a = "".join(toks_a)
    flat_b = "".join(toks_b)
    dist = _plain_edit_distance(flat_a, flat_b)
    edit_prox = max(0.0, 1.0 - dist / max(len(flat_a), len(flat_b), 1))
    tok_jaccard = _jaccard_similarity(set(toks_a), set(toks_b))
    return max(edit_prox, 0.55 * edit_prox + 0.45 * tok_jaccard)


# ---------------------------------------------------------------------------
# Full-parity ISCII-aligned Indic -> Roman transliterator & Sync v3 hashing
# (Must stay bit-for-bit aligned with `packages/shared/src/indic-translit.ts`
# and `packages/shared/src/lyric-sync.ts`)
# ---------------------------------------------------------------------------

_INDIC_BLOCK_RE = re.compile(r"[\u0900-\u0D7F]")
_LATIN_ALPHA_RE = re.compile(r"[A-Za-z]")
_PLACEHOLDER_PATTERNS = (
    "coming soon",
    "lyrics not available",
    "to be added",
    "not available",
    "under construction",
)

_INDIC_INDEP_VOWELS = {
    0x05: "a", 0x06: "aa", 0x07: "i", 0x08: "ii", 0x09: "u", 0x0A: "uu",
    0x0B: "ri", 0x0C: "l", 0x0D: "e", 0x0E: "e", 0x0F: "e", 0x10: "ai",
    0x11: "o", 0x12: "o", 0x13: "o", 0x14: "au",
}

_INDIC_CONSONANTS = {
    0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "ng",
    0x1A: "ch", 0x1B: "chh", 0x1C: "j", 0x1D: "jh", 0x1E: "ny",
    0x1F: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n",
    0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n", 0x29: "n",
    0x2A: "p", 0x2B: "ph", 0x2C: "b", 0x2D: "bh", 0x2E: "m",
    0x2F: "y", 0x30: "r", 0x31: "r", 0x32: "l", 0x33: "l", 0x34: "l",
    0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
    0x58: "k", 0x59: "kh", 0x5A: "g", 0x5B: "j", 0x5C: "r", 0x5D: "r",
    0x5E: "f", 0x5F: "y",
}

_INDIC_MATRAS = {
    0x3E: "aa", 0x3F: "i", 0x40: "ii", 0x41: "u", 0x42: "uu",
    0x43: "ri", 0x44: "ri", 0x45: "e", 0x46: "e", 0x47: "e",
    0x48: "ai", 0x49: "o", 0x4A: "o", 0x4B: "o", 0x4C: "au",
}


def transliterate_indic_to_roman(text: str) -> str:
    """Transliterate Unicode Indic scripts (U+0900..U+0D7F) to Roman matching TypeScript."""
    if not text or not _INDIC_BLOCK_RE.search(text):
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
        if offset == 0x02 or (block == 0x0A00 and offset == 0x70):
            next_labial = False
            for j in range(i + 1, n):
                nc = ord(text[j])
                if nc < 0x0900 or nc > 0x0D7F:
                    break
                no = nc - (nc & 0xFF80)
                if no == 0x3C:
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
        if offset in (0x3C, 0x4D) or (block == 0x0A00 and offset == 0x71):
            i += 1
            continue
        if offset in _INDIC_INDEP_VOWELS:
            out.append(_INDIC_INDEP_VOWELS[offset])
            i += 1
            continue

        if block == 0x0D00 and 0x7A <= offset <= 0x7E:
            out.append("n" if offset in (0x7A, 0x7B) else ("r" if offset == 0x7C else "l"))
            i += 1
            continue

        if block == 0x0B80 and offset == 0x1A:
            cons = "s"
        elif block == 0x0980 and offset == 0x70:
            cons = "r"
        elif block == 0x0980 and offset == 0x71:
            cons = "v"
        else:
            cons = _INDIC_CONSONANTS.get(offset)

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
                    if no in (0x46, 0x47) and look + 1 < n:
                        ac = ord(text[look + 1])
                        if 0x0900 <= ac <= 0x0D7F:
                            ao = ac - (ac & 0xFF80)
                            if ao == 0x57:
                                out.append("au")
                                i = look + 2
                                continue
                            if ao == 0x3E:
                                out.append("o")
                                i = look + 2
                                continue
                    if no in _INDIC_MATRAS:
                        out.append(_INDIC_MATRAS[no])
                        i = look + 1
                        continue
            out.append("a")
            i += 1
            continue

        if offset == 0x57:
            out.append("au")
            i += 1
            continue
        if offset in _INDIC_MATRAS:
            out.append(_INDIC_MATRAS[offset])
            i += 1
            continue
        i += 1

    return "".join(out)


def _sync_sha256_hex12(text: str) -> str:
    import hashlib

    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def compute_lyrics_sync_hash(roman_lines: Sequence[str]) -> str:
    """Bit-for-bit mirror of `computeLyricsSyncHash` in `packages/shared/src/lyric-sync.ts`."""
    import unicodedata

    normalized: list[str] = []
    for raw in roman_lines:
        clean = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", str(raw or ""))).strip().lower()
        if clean:
            normalized.append(clean)
    payload = "sync-v3\n" + "\n".join(normalized)
    return _sync_sha256_hex12(payload)


def _is_placeholder_lyrics_set(lset: Mapping[str, Any]) -> bool:
    lines = [str(l or "").strip() for l in (lset.get("lines") or []) if str(l or "").strip()]
    if not lines:
        return True
    joined = " ".join(lines).lower()
    return len(lines) <= 2 and any(p in joined for p in _PLACEHOLDER_PATTERNS)


def _is_secondary_roman_label(language: str | None) -> bool:
    lang = str(language or "").strip().lower()
    if not lang:
        return False
    return any(tok in lang for tok in ("variation", "japanese", "english", "alternate"))


def extract_sync_roman_lines(lyrics_sets: Sequence[Mapping[str, Any]] | None) -> list[str]:
    """Mirror `extractSyncRomanLines` in `packages/shared/src/lyric-sync.ts`."""
    if not lyrics_sets:
        return []
    fallback: list[str] | None = None
    for lset in lyrics_sets:
        if not isinstance(lset, Mapping):
            continue
        if _is_placeholder_lyrics_set(lset):
            continue
        raw_lines = [str(l or "") for l in (lset.get("lines") or [])]
        joined = "\n".join(raw_lines)
        script = str(lset.get("script") or "").strip().lower()
        if _INDIC_BLOCK_RE.search(joined):
            continue
        if not _LATIN_ALPHA_RE.search(joined) and script != "roman":
            continue
        clean = [l.strip() for l in raw_lines if l.strip()][:120]
        if not clean:
            continue
        if not _is_secondary_roman_label(lset.get("language")):
            return clean
        if fallback is None:
            fallback = clean
    return fallback or []


def _sanitize_direct_recording_id(raw_id: str) -> str:
    s = re.sub(r"[^a-z0-9_-]+", "_", str(raw_id or "").strip().lower())
    return s.strip("_")[:64]


def derive_recording_key(
    rec: Mapping[str, Any] | None,
    *,
    is_practice_track: bool = False,
    practice_audio_recording_id: str | None = None,
) -> str | None:
    """Bit-for-bit mirror of `deriveRecordingKey` in `packages/shared/src/lyric-sync.ts`."""
    if is_practice_track:
        src_id = _sanitize_direct_recording_id(practice_audio_recording_id or "")
        return src_id if len(src_id) >= 3 else "practice"
    if not rec:
        return None
    vid = str(rec.get("youtubeVideoId") or "").strip()
    if vid:
        clean_vid = re.sub(r"[^A-Za-z0-9_-]+", "", vid)[:24]
        if not clean_vid:
            return None
        start_raw = rec.get("startSec")
        end_raw = rec.get("endSec")
        start_sec = int(start_raw) if isinstance(start_raw, (int, float)) and start_raw > 0 else 0
        end_sec = int(end_raw) if isinstance(end_raw, (int, float)) and end_raw > 0 else 0
        if start_sec > 0 or end_sec > 0:
            return f"yt_{clean_vid}_{start_sec}_{end_sec}"
        return f"yt_{clean_vid}"

    slug = _sanitize_direct_recording_id(str(rec.get("id") or ""))
    if len(slug) >= 3:
        return slug
    canonical_url = str(rec.get("externalUrl") or "").strip().split("#")[0]
    return f"url_{_sync_sha256_hex12(canonical_url)}" if canonical_url else None
