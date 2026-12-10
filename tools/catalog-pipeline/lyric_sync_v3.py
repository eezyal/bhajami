"""Lyric Sync v3 core: Gemini Transcribe 1 REST client, Indic phonetic DP aligner,
and private GCS ASR transcript cache + R2 direct content-addressed publishing.
"""

from __future__ import annotations

import base64
import heapq
import os
import re
import time
import urllib.parse
from datetime import datetime, timezone
from typing import Any

from phonetics import (
    _plain_edit_distance,
    compute_lyrics_sync_hash,
    derive_recording_key,
    extract_sync_roman_lines,
    indic_phonetic_skeleton,
    strip_refrain_cues,
    transliterate_indic_to_roman,
)

GEMINI_TRANSCRIBE_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1"
ALIGNER_VERSION = 3

# Official paid-tier Gemini Transcribe 1 pricing (USD per 1M tokens)
USD_PER_1M_AUDIO_INPUT_TOKENS = 1.25
USD_PER_1M_TEXT_OUTPUT_TOKENS = 7.50

ALLOWED_AUDIO_HOST_SUFFIXES = (
    "sairhythms.sathyasai.org",
    ".sathyasai.org",
    "bhajamisai.app",
    ".bhajamisai.app",
    ".sssmediacentre.org",
    "sssmediacentre.org",
    "storage.googleapis.com",
    "firebasestorage.googleapis.com",
)
MAX_DIRECT_AUDIO_BYTES = 25 * 1024 * 1024
MAX_AUDIO_DURATION_SEC = 900.0
MIN_AUDIO_DURATION_SEC = 10.0

AUDIO_MIME_BY_EXT = {
    ".mp3": "audio/mp3",
    ".mpeg": "audio/mp3",
    ".wav": "audio/wav",
    ".wave": "audio/wav",
    ".m4a": "audio/m4a",
    ".mp4": "audio/m4a",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/opus",
    ".flac": "audio/flac",
    ".webm": "audio/webm",
}

_BRACKET_REFRAIN_RE = re.compile(r"\s*[\[(]\s*([^\]\)]+?)\s*(?:\.{2,3}|…)\s*[\])]\s*$")
_REPEAT_MULTIPLIER_RE = re.compile(r"\s*[\[(]\s*(\d)\s*[x×]?\s*[\])]\s*$", re.I)
_KARAOKE_RE = re.compile(r"\b(?:karaoke|instrumental|minus\s*one|bgm)\b", re.I)


def is_allowed_audio_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(str(url or "").strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(
        host == suf.lstrip(".") or (suf.startswith(".") and host.endswith(suf))
        for suf in ALLOWED_AUDIO_HOST_SUFFIXES
    )


def infer_audio_mime_and_ext(url: str, content_type: str | None = None) -> tuple[str, str]:
    ct = str(content_type or "").split(";")[0].strip().lower()
    if ct in ("audio/mpeg", "audio/mp3"):
        return "audio/mp3", ".mp3"
    if ct in ("audio/mp4", "audio/m4a", "audio/x-m4a"):
        return "audio/m4a", ".m4a"
    if ct in ("audio/wav", "audio/x-wav", "audio/wave"):
        return "audio/wav", ".wav"
    if ct in ("audio/ogg", "audio/opus"):
        return "audio/ogg", ".ogg"
    if ct == "audio/flac":
        return "audio/flac", ".flac"
    if ct == "audio/aac":
        return "audio/aac", ".aac"
    if ct == "audio/webm":
        return "audio/webm", ".webm"

    path = urllib.parse.urlparse(url).path.lower()
    for ext, mime in AUDIO_MIME_BY_EXT.items():
        if path.endswith(ext):
            return mime, ext
    return "audio/mp3", ".mp3"


def download_validated_audio(url: str, timeout: float = 45.0) -> tuple[bytes, str, str]:
    """Download direct audio strictly within host allowlist and size cap (verifying redirects)."""
    import requests

    if not is_allowed_audio_url(url):
        raise ValueError(f"Disallowed audio host: {url}")

    session = requests.Session()
    current_url = url
    for _ in range(5):
        resp = session.get(
            current_url,
            timeout=timeout,
            stream=True,
            allow_redirects=False,
            headers={"User-Agent": "bhaJamISai-Aligner/3.0"},
        )
        if 300 <= resp.status_code < 400 and resp.headers.get("location"):
            next_url = urllib.parse.urljoin(current_url, resp.headers["location"])
            if not is_allowed_audio_url(next_url):
                raise ValueError(f"Disallowed redirect host: {next_url}")
            current_url = next_url
            continue
        resp.raise_for_status()
        cl = resp.headers.get("content-length")
        if cl and cl.isdigit() and int(cl) > MAX_DIRECT_AUDIO_BYTES:
            raise ValueError(f"Audio exceeds {MAX_DIRECT_AUDIO_BYTES} byte limit ({cl} bytes)")
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_DIRECT_AUDIO_BYTES:
                raise ValueError(f"Audio download exceeded {MAX_DIRECT_AUDIO_BYTES} byte cap")
            chunks.append(chunk)
        mime, ext = infer_audio_mime_and_ext(current_url, resp.headers.get("content-type"))
        return b"".join(chunks), mime, ext

    raise RuntimeError(f"Too many redirects fetching audio: {url}")


def is_karaoke_or_instrumental_rec(rec: dict[str, Any]) -> bool:
    label = " ".join(
        str(rec.get(k) or "") for k in ("label", "collection", "id", "externalUrl")
    )
    return bool(_KARAOKE_RE.search(label))


def merge_bhajan_recordings(bhajan: dict[str, Any]) -> list[dict[str, Any]]:
    """Merge and deduplicate recordings + addedRecordings matching `firestore-rest.ts`."""
    merged: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_urls: set[str] = set()
    for raw in list(bhajan.get("recordings") or []) + list(bhajan.get("addedRecordings") or []):
        if not isinstance(raw, dict):
            continue
        rid = str(raw.get("id") or "").strip()
        url = str(raw.get("externalUrl") or raw.get("localPath") or "").strip()
        if rid and rid in seen_ids:
            continue
        if url and url in seen_urls:
            continue
        if rid:
            seen_ids.add(rid)
        if url:
            seen_urls.add(url)
        merged.append(raw)
    return merged


def parse_offset_sec(raw: Any) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw) if raw >= 0 else None
    s = str(raw).strip()
    if not s:
        return None
    if s.endswith("s"):
        s = s[:-1].strip()
    try:
        val = float(s)
        return val if val >= 0 else None
    except ValueError:
        return None


def compute_transcribe_cost_cad(
    usage: dict[str, Any] | None,
    *,
    duration_sec: float = 0.0,
    usd_to_cad: float = 1.40,
) -> float:
    if usage:
        in_tok = int(usage.get("total_input_tokens") or 0)
        out_tok = int(usage.get("total_output_tokens") or 0)
        usd = (
            in_tok * USD_PER_1M_AUDIO_INPUT_TOKENS + out_tok * USD_PER_1M_TEXT_OUTPUT_TOKENS
        ) / 1_000_000.0
        return round(usd * usd_to_cad, 6)
    # Fallback duration estimate (~1500 audio tok/min input + ~75 tok/min output)
    mins = max(0.0, duration_sec / 60.0)
    return round(mins * 0.0032 * usd_to_cad, 6)


def parse_transcribe_word_annotations(body: dict[str, Any]) -> tuple[list[dict[str, Any]], str]:
    """Extract chronological `{text, startSec, endSec, speaker, lang}` words from v1beta response."""
    words: list[dict[str, Any]] = []
    full_texts: list[str] = []
    for step in body.get("steps") or []:
        if not isinstance(step, dict) or step.get("type") != "model_output":
            continue
        for item in step.get("content") or []:
            if not isinstance(item, dict):
                continue
            txt = item.get("text")
            if isinstance(txt, str) and txt.strip():
                full_texts.append(txt.strip())
            for ann in item.get("annotations") or []:
                if not isinstance(ann, dict):
                    continue
                if ann.get("type") and ann.get("type") != "word_info":
                    continue
                word_txt = str(ann.get("text") or ann.get("word") or "").strip()
                start_sec = parse_offset_sec(ann.get("start_offset") or ann.get("start_time"))
                end_sec = parse_offset_sec(ann.get("end_offset") or ann.get("end_time"))
                if not word_txt or start_sec is None or end_sec is None:
                    continue
                if end_sec <= start_sec:
                    end_sec = round(start_sec + 0.08, 3)
                words.append(
                    {
                        "text": word_txt,
                        "startSec": round(start_sec, 3),
                        "endSec": round(end_sec, 3),
                        "speaker": str(ann.get("speaker") or ""),
                        "lang": str(ann.get("language_code") or ""),
                    }
                )
    words.sort(key=lambda w: (w["startSec"], w["endSec"]))
    return words, " ".join(full_texts).strip()


def call_gemini_transcribe_words(
    *,
    audio_bytes: bytes,
    mime_type: str,
    api_key: str,
    timeout: float = 90.0,
) -> tuple[list[dict[str, Any]], dict[str, Any], str]:
    """Call `gemini-transcribe-1` on v1beta/interactions and return (words, usage, full_text)."""
    import requests

    audio_b64 = base64.b64encode(audio_bytes).decode("ascii")
    payload = {
        "model": GEMINI_TRANSCRIBE_MODEL,
        "store": False,
        "input": [
            {
                "type": "audio",
                "data": audio_b64,
                "mime_type": "audio/m4a" if mime_type == "audio/mp4" else mime_type,
            }
        ],
        "generation_config": {
            "transcription_config": {
                "language_codes": [],
                "mode": {
                    "type": "verbatim",
                    "timestamp_granularities": ["word"],
                    "diarization_mode": "speaker",
                },
            }
        },
    }

    last_err: Exception | None = None
    for attempt in range(3):
        resp = requests.post(
            GEMINI_TRANSCRIBE_INTERACTIONS_URL,
            json=payload,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key,
            },
            timeout=timeout,
        )
        if resp.status_code == 200:
            body = resp.json()
            words, full_text = parse_transcribe_word_annotations(body)
            return words, body.get("usage") or {}, full_text
        if resp.status_code in (429, 500, 502, 503, 504):
            detail = resp.text[:300]
            if resp.status_code == 429 and any(
                k in detail.lower() for k in ("spending cap", "spend cap", "quota", "billing")
            ):
                raise RuntimeError(f"Error code: 429 - {detail}")
            if attempt < 2:
                time.sleep(1.5 * (2**attempt))
                last_err = RuntimeError(f"HTTP {resp.status_code}: {detail}")
                continue
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:300]}")

    raise last_err or RuntimeError("gemini-transcribe-1 failed")


# ---------------------------------------------------------------------------
# Deterministic Indic Phonetic Word-to-Line Aligner (Zero-Cost Local DP)
# ---------------------------------------------------------------------------


def _fold_text_to_skeleton_tokens(text: str) -> list[str]:
    roman = transliterate_indic_to_roman(str(text or ""))
    cleaned = strip_refrain_cues(roman).lower()
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned).strip()
    if not cleaned:
        return []
    out: list[str] = []
    for tok in cleaned.split():
        sk = indic_phonetic_skeleton(tok)
        if sk:
            out.append(sk)
    return out


def _prepare_lines_with_skeletons(raw_lines: list[str]) -> list[dict[str, Any]]:
    import difflib

    non_empty = [str(ln or "").strip() for ln in raw_lines if str(ln or "").strip()]
    parsed = []
    for ln in non_empty:
        working = ln
        refrain_cue: str | None = None
        m_ref = _BRACKET_REFRAIN_RE.search(working)
        if m_ref:
            refrain_cue = m_ref.group(1).strip() or None
            working = working[: m_ref.start()].strip()
        m_rep = _REPEAT_MULTIPLIER_RE.search(working)
        if m_rep:
            working = working[: m_rep.start()].strip()
        core = working or (refrain_cue or "")
        parsed.append({"rawLine": ln, "coreLine": core, "refrainCue": refrain_cue})

    core_norms = [re.sub(r"[^a-z0-9]+", " ", p["coreLine"].lower()).strip() for p in parsed]
    out: list[dict[str, Any]] = []
    for idx, p in enumerate(parsed):
        target_idx: int | None = None
        cue = p["refrainCue"]
        if cue:
            norm_cue = re.sub(r"[^a-z0-9]+", " ", cue.lower()).strip()
            best_i, best_s = 0, 0.0
            for ci, cn in enumerate(core_norms):
                if cn and (cn.startswith(norm_cue) or norm_cue in cn):
                    best_i, best_s = ci, 1.0
                    break
                s = difflib.SequenceMatcher(None, norm_cue, cn[: max(len(norm_cue) + 8, 24)]).ratio()
                if s > best_s:
                    best_i, best_s = ci, s
            target_idx = best_i if best_s >= 0.45 else 0

        toks = _fold_text_to_skeleton_tokens(p["coreLine"])
        flat = "".join(toks)
        out.append(
            {
                "lineIdx": idx,
                "coreLine": p["coreLine"],
                "refrainTargetIdx": target_idx,
                "tokens": toks,
                "tokenSet": set(toks),
                "flat": flat,
            }
        )
    return out


def _score_asr_window_against_line(
    asr_skels: list[str],
    line_info: dict[str, Any],
) -> float:
    """Compute [0, 1] phonetic similarity between a contiguous ASR token slice and a lyric line."""
    ltoks: list[str] = line_info["tokens"]
    lflat: str = line_info["flat"]
    if not asr_skels or not ltoks:
        return 0.0

    aflat = "".join(asr_skels)
    if not aflat or not lflat:
        return 0.0

    max_len = max(len(aflat), len(lflat))
    len_ratio = min(len(aflat), len(lflat)) / max_len
    if len_ratio < 0.30:
        return 0.0

    dist = _plain_edit_distance(aflat, lflat)
    char_sim = max(0.0, 1.0 - dist / max_len)

    # Compound-tolerant token overlap
    aset = set(asr_skels)
    lset: set[str] = line_info["tokenSet"]
    a_adj = {asr_skels[i] + asr_skels[i + 1] for i in range(len(asr_skels) - 1)}
    l_adj = {ltoks[i] + ltoks[i + 1] for i in range(len(ltoks) - 1)}
    hits = len(aset & lset) + 0.85 * len((aset & l_adj) | (lset & a_adj))
    tok_sim = min(1.0, hits / max(1.0, (len(lset) + len(aset)) * 0.5))

    return 0.65 * char_sim + 0.35 * tok_sim


def align_words_to_bhajan_lines(
    words: list[dict[str, Any]],
    raw_lines: list[str],
    actual_duration_sec: float,
    *,
    max_span_sec: float = 28.0,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Align timestamped ASR words onto numbered Sai bhajan lines using chronological beam DP.

    Returns `(spans, diagnostics)` where `spans` are validated `LyricSyncLine` objects.
    """
    lines = _prepare_lines_with_skeletons(raw_lines)
    num_lines = len(lines)
    if num_lines < 2 or not words:
        return [], {"coverage": 0.0, "meanScore": 0.0, "reason": "insufficient_input"}

    # Flatten ASR words with phonetic skeletons (dropping empty punctuation tokens)
    asr_tokens: list[dict[str, Any]] = []
    for w in words:
        skels = _fold_text_to_skeleton_tokens(w["text"])
        if not skels:
            continue
        start_s = float(w["startSec"])
        end_s = min(actual_duration_sec, float(w["endSec"]))
        if end_s <= start_s:
            end_s = min(actual_duration_sec, start_s + 0.08)
        asr_tokens.append(
            {
                "skel": "".join(skels),
                "subTokens": skels,
                "startSec": start_s,
                "endSec": end_s,
                "speaker": str(w.get("speaker") or ""),
            }
        )

    w_len = len(asr_tokens)
    if w_len < max(2, num_lines):
        return [], {"coverage": 0.0, "meanScore": 0.0, "reason": "too_few_asr_words"}

    # Precompute expected word counts per line
    line_word_bounds = [
        (max(1, len(ln["tokens"]) - 2), max(2, int(len(ln["tokens"]) * 1.8) + 2))
        for ln in lines
    ]

    # Precompute flat character lengths for fast window bounds
    # Beam DP over word index: beam[w] -> list of states
    # State tuple: (neg_total_score, w_idx, progress_line_idx, on_refrain, history_tuple)
    # Using a layer-by-layer dictionary at each word offset `w`
    StateKey = tuple[int, bool]  # (progress_line, on_refrain)
    # dp[w][StateKey] = (score, prev_ptr, emitted_span_or_None)
    dp: list[dict[StateKey, tuple[float, int, StateKey | None, dict[str, Any] | None]]] = [
        {} for _ in range(w_len + 1)
    ]
    dp[0][(0, False)] = (0.0, -1, None, None)

    def _relax(
        next_w: int,
        next_state: StateKey,
        new_score: float,
        prev_w: int,
        prev_state: StateKey,
        span: dict[str, Any] | None,
    ) -> None:
        cur = dp[next_w].get(next_state)
        if cur is None or new_score > cur[0]:
            dp[next_w][next_state] = (new_score, prev_w, prev_state, span)

    BEAM_WIDTH = 16
    for w in range(w_len):
        layer = dp[w]
        if not layer:
            continue
        # Keep top BEAM_WIDTH states at word offset w
        if len(layer) > BEAM_WIDTH:
            top_items = heapq.nlargest(BEAM_WIDTH, layer.items(), key=lambda kv: kv[1][0])
            layer = dict(top_items)
            dp[w] = layer

        w_start = asr_tokens[w]["startSec"]
        prev_speaker = asr_tokens[w - 1]["speaker"] if w > 0 else ""
        gap_before = w_start - asr_tokens[w - 1]["endSec"] if w > 0 else 1.0
        speaker_changed = bool(w > 0 and prev_speaker and asr_tokens[w]["speaker"] != prev_speaker)

        for state_key, (score, _, _, prev_span) in layer.items():
            prog, on_ref = state_key

            # Option 0: Skip 1 noisy/filler ASR word (small penalty)
            _relax(w + 1, state_key, score - 0.15, w, state_key, prev_span)

            # Candidate lines reachable from (prog, on_ref):
            # - Repeat current line `prog` (unless we already returned to refrain from `prog`)
            # - Advance to prog + 1 (or skip 1 line to prog + 2 with penalty)
            # - Return to refrain target (typically lineIdx 0) when prog has refrainCue or prog >= 2 on gap
            candidates: list[tuple[int, int, bool, float]] = []
            # Tuple: (line_idx, next_prog, is_refrain_return, transition_prior)
            if not on_ref:
                candidates.append((prog, prog, False, 0.10))
                if prog + 1 < num_lines:
                    candidates.append((prog + 1, prog + 1, False, 0.25))
                if prog + 2 < num_lines:
                    candidates.append((prog + 2, prog + 2, False, -0.35))
                ref_target = lines[prog]["refrainTargetIdx"]
                if ref_target is not None:
                    candidates.append((ref_target, prog, True, 0.22))
                elif prog >= 2 and (gap_before >= 0.45 or speaker_changed):
                    candidates.append((0, prog, True, -0.10))
                if prog == num_lines - 1:
                    candidates.append((0, 0, False, 0.20))
                elif prog == num_lines - 2 and num_lines >= 4:
                    candidates.append((0, 0, False, -0.10))
            else:
                # After refrain return from prog, either repeat refrain (0) or advance to prog + 1
                ref_idx = lines[prog]["refrainTargetIdx"]
                ref_idx = ref_idx if ref_idx is not None else 0
                candidates.append((ref_idx, prog, True, 0.05))
                if prog + 1 < num_lines:
                    candidates.append((prog + 1, prog + 1, False, 0.30))
                if prog + 2 < num_lines:
                    candidates.append((prog + 2, prog + 2, False, -0.30))
                if prog == num_lines - 1 and num_lines >= 2:
                    candidates.append((1, 1, False, 0.22))

            # Deduplicate candidate targets favoring higher transition_prior
            seen_cand: dict[tuple[int, int, bool], float] = {}
            for li, np, is_ref, prior in candidates:
                ck = (li, np, is_ref)
                if ck not in seen_cand or prior > seen_cand[ck]:
                    seen_cand[ck] = prior

            for (li, next_prog, is_ref), prior in seen_cand.items():
                min_toks, max_toks = line_word_bounds[li]
                target_flat_len = max(1, len(lines[li]["flat"]))
                end_limit = min(w_len, w + max_toks)
                best_for_line: tuple[float, int, dict[str, Any]] | None = None

                slice_skels: list[str] = []
                char_sum = 0
                per_window_cap = min(max_span_sec, 22.0)
                for w_end in range(w + 1, end_limit + 1):
                    tok_obj = asr_tokens[w_end - 1]
                    slice_skels.extend(tok_obj["subTokens"])
                    char_sum += len(tok_obj["skel"])
                    span_end = tok_obj["endSec"]
                    span_dur = span_end - w_start
                    if span_dur > per_window_cap:
                        break
                    if w_end - w < min_toks and char_sum < target_flat_len * 0.45:
                        continue
                    if char_sum > target_flat_len * 2.15 + 6:
                        break

                    sim = _score_asr_window_against_line(slice_skels, lines[li])
                    if sim < 0.34:
                        continue

                    pause_bonus = 0.08 if gap_before >= 0.40 else 0.0
                    end_gap_bonus = (
                        0.10
                        if w_end == w_len or (asr_tokens[w_end]["startSec"] - span_end) >= 0.40
                        else 0.0
                    )
                    spk_bonus = 0.05 if speaker_changed else 0.0
                    consumed = w_end - w
                    # Scale with consumed ASR words and penalize per-span splits so full lines beat fragments
                    reward = (
                        (sim - 0.30) * sim * consumed * 1.15
                        - 0.25
                        + prior
                        + pause_bonus
                        + end_gap_bonus
                        + spk_bonus
                    )

                    span_obj: dict[str, Any] = {
                        "lineIdx": li,
                        "startSec": round(w_start, 2),
                        "endSec": round(span_end, 2),
                        "score": round(sim, 3),
                    }
                    if is_ref:
                        span_obj["isRefrainReturn"] = True
                    _relax(w_end, (next_prog, is_ref), score + reward, w, state_key, span_obj)
                    if best_for_line is None or reward > best_for_line[0]:
                        best_for_line = (reward, w_end, span_obj)

                # Guard unused variable
                _ = best_for_line

    # Find highest-scoring end state at dp[w_len]
    final_layer = dp[w_len]
    if not final_layer:
        return [], {"coverage": 0.0, "meanScore": 0.0, "reason": "dp_no_terminal_state"}

    best_end_key = max(final_layer.keys(), key=lambda k: final_layer[k][0])
    raw_spans: list[dict[str, Any]] = []
    cur_w = w_len
    cur_key: StateKey | None = best_end_key
    while cur_w > 0 and cur_key is not None:
        score, prev_w, prev_key, span = dp[cur_w][cur_key]
        # Skip edges have span === dp[prev_w][prev_key][3] or no span added; distinguish by checking identity
        if prev_w >= 0 and prev_key is not None and prev_w < w_len:
            prev_span = dp[prev_w][prev_key][3]
            if span is not None and span is not prev_span:
                raw_spans.append(span)
        cur_w = prev_w
        cur_key = prev_key

    raw_spans.reverse()
    if not raw_spans:
        return [], {"coverage": 0.0, "meanScore": 0.0, "reason": "empty_backtrack"}

    # Coalesce consecutive repeats of the exact same lineIdx when total length <= 38s
    coalesced: list[dict[str, Any]] = []
    for sp in raw_spans:
        clean_sp = {k: v for k, v in sp.items() if k != "score"}
        if (
            coalesced
            and coalesced[-1]["lineIdx"] == clean_sp["lineIdx"]
            and bool(coalesced[-1].get("isRefrainReturn")) == bool(clean_sp.get("isRefrainReturn"))
            and (clean_sp["endSec"] - coalesced[-1]["startSec"]) <= 38.0
        ):
            coalesced[-1]["endSec"] = clean_sp["endSec"]
        else:
            coalesced.append(clean_sp)

    # Enforce strict monotonic non-overlapping bounds
    coalesced_cap = max(max_span_sec, 45.0)
    final_spans: list[dict[str, Any]] = []
    for sp in coalesced:
        if final_spans and sp["startSec"] < final_spans[-1]["endSec"]:
            if sp["endSec"] <= final_spans[-1]["endSec"]:
                continue
            final_spans[-1]["endSec"] = sp["startSec"]
        if sp["endSec"] > sp["startSec"] + 0.15 and (sp["endSec"] - sp["startSec"]) <= coalesced_cap:
            final_spans.append(sp)

    unique_lines_matched = len({sp["lineIdx"] for sp in final_spans})
    coverage = unique_lines_matched / max(1, num_lines)
    mean_score = sum(sp["score"] for sp in raw_spans) / max(1, len(raw_spans))
    last_end = final_spans[-1]["endSec"] if final_spans else 0.0

    min_cov = 0.50 if num_lines <= 4 else 0.65
    diag = {
        "matchedLines": unique_lines_matched,
        "totalLines": num_lines,
        "coverage": round(coverage, 3),
        "meanScore": round(mean_score, 3),
        "lastEndSec": round(last_end, 2),
        "durationSec": round(actual_duration_sec, 2),
    }

    if len(final_spans) < 2 or coverage < min_cov:
        diag["reason"] = f"low_coverage_{coverage:.2f}"
        return [], diag
    if mean_score < 0.45:
        diag["reason"] = f"low_phonetic_score_{mean_score:.2f}"
        return [], diag
    if actual_duration_sec >= 40.0 and last_end < actual_duration_sec * 0.55:
        diag["reason"] = f"short_end_{last_end:.1f}s_of_{actual_duration_sec:.1f}s"
        return [], diag

    return final_spans, diag


def build_v3_timeline_payload(
    *,
    bhajan_id: str,
    recording_id: str,
    recording_key: str,
    lyrics_hash: str,
    line_count: int,
    duration_sec: float,
    spans: list[dict[str, Any]],
    confidence: float,
    model: str = GEMINI_TRANSCRIBE_MODEL,
) -> dict[str, Any]:
    return {
        "version": 3,
        "schema": "bhajami-sync-v3",
        "bhajanId": bhajan_id,
        "recordingId": recording_id,
        "recordingKey": recording_key,
        "lyricsHash": lyrics_hash,
        "lineCount": line_count,
        "alignerVersion": ALIGNER_VERSION,
        "model": model,
        "confidence": round(confidence, 3),
        "durationSec": round(duration_sec, 2),
        "lines": spans,
        "updatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }


def extract_eligible_direct_recordings(
    bhajan: dict[str, Any],
    *,
    include_all_recordings: bool = False,
    scope: str = "all",
) -> list[dict[str, Any]]:
    """Select eligible direct-audio recordings using `pickStreamRecording` precedence."""
    track_type = str(bhajan.get("trackType") or "bhajan").strip().lower()
    if track_type != "bhajan":
        return []
    lang = str(bhajan.get("language") or "").strip().lower()
    if lang == "japanese":
        return []

    recs = merge_bhajan_recordings(bhajan)
    direct = [
        rec
        for rec in recs
        if not rec.get("youtubeVideoId")
        and rec.get("externalUrl")
        and is_allowed_audio_url(str(rec.get("externalUrl") or ""))
        and not is_karaoke_or_instrumental_rec(rec)
    ]
    if not direct:
        return []

    default_rec_id = str(bhajan.get("defaultRecordingId") or "").strip()

    def _rec_priority(item: tuple[int, dict[str, Any]]) -> tuple[int, int]:
        idx, rec = item
        rid = str(rec.get("id") or "")
        coll = str(rec.get("collection") or "")
        if rec.get("isDefault") is True or (default_rec_id and rid == default_rec_id):
            return (0, idx)
        if coll == "sssmediacentre_bhajan_a_day":
            return (1, idx)
        if coll == "community_upload":
            return (2, idx)
        return (3, idx)

    direct = [rec for _, rec in sorted(enumerate(direct), key=_rec_priority)]

    if scope == "sssmc":
        direct = [
            rec
            for rec in direct
            if str(rec.get("collection") or "") in ("sssmediacentre_bhajan_a_day", "community_upload")
        ]
    elif scope == "sairhythms":
        direct = [rec for rec in direct if str(rec.get("collection") or "") == "sairhythms_ref"]

    if not direct:
        return []
    return direct if include_all_recordings else [direct[0]]
