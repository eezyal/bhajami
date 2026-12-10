"""Refrain-aware, MM:SS-safe, duration-validated Sai Bhajan lyric-to-audio aligner.

Solves two core failure modes in devotional bhajan audio alignment:
  1. `MM:SS` -> decimal-seconds drift: requires explicit `"MM:SS.xx"` string timestamps
     anchored to the ground-truth MP3 duration measured from the audio file itself,
     eliminating 40-second minute-boundary stalls (`0:54 -> 1:04` misread as `54 -> 104`).
  2. Bracketed refrain & repetition notation (`1,505` bhajans have `[ First Line ... ]`,
     `728` have `(2)`/`(3)`): strips trailing refrain/repeat markers from each lyric line
     before alignment and maps refrain returns explicitly to `lineIdx: 0` (`isRefrainReturn: true`)
     so the highlighter smoothly jumps back to the Pallavi/refrain and advances cleanly to
     the next verse (`lineIdx: k + 1`) right after.

Usage:
  python tools/catalog-pipeline/align_bhajan_lyrics.py --bhajan-id govinda-bolo-gopala-bolo --upload
"""

from __future__ import annotations

import argparse
import base64
import difflib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

_THIS_DIR = str(Path(__file__).resolve().parent)
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)


BRACKET_REFRAIN_RE = re.compile(r"\s*[\[(]\s*([^\]\)]+?)\s*(?:\.{2,3}|…)\s*[\])]\s*$")
REPEAT_MULTIPLIER_RE = re.compile(r"\s*[\[(]\s*(\d)\s*[x×]?\s*[\])]\s*$", re.I)


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def parse_bhajan_line_refrain(raw_line: str) -> dict[str, Any]:
    """Separate core singable text from trailing `[ First Line ... ]` refrain cues and `(2)` repeat hints."""
    working = str(raw_line or "").strip()
    refrain_cue: str | None = None
    repeat_mult = 1

    m_ref = BRACKET_REFRAIN_RE.search(working)
    if m_ref:
        refrain_cue = m_ref.group(1).strip() or None
        working = working[: m_ref.start()].strip()

    m_rep = REPEAT_MULTIPLIER_RE.search(working)
    if m_rep:
        try:
            n = int(m_rep.group(1))
            if 2 <= n <= 8:
                repeat_mult = n
        except ValueError:
            pass
        working = working[: m_rep.start()].strip()

    return {
        "coreLine": working,
        "refrainCue": refrain_cue,
        "repeatMultiplier": repeat_mult,
    }


def resolve_refrain_target_idx(cue: str | None, core_lines: list[str]) -> int | None:
    """Resolve a bracketed refrain cue like `Govinda Bolo` to its matching lyric line index (usually 0)."""
    if not cue or not core_lines:
        return None
    norm_cue = re.sub(r"[^a-z0-9]+", " ", cue.lower()).strip()
    if not norm_cue:
        return 0
    best_idx = 0
    best_score = 0.0
    for idx, line in enumerate(core_lines):
        norm_ln = re.sub(r"[^a-z0-9]+", " ", line.lower()).strip()
        if not norm_ln:
            continue
        if norm_ln.startswith(norm_cue) or norm_cue in norm_ln:
            return idx
        score = difflib.SequenceMatcher(None, norm_cue, norm_ln[: max(len(norm_cue) + 8, 24)]).ratio()
        if score > best_score:
            best_score = score
            best_idx = idx
    return best_idx if best_score >= 0.45 else 0


def prepare_alignment_lines(raw_lines: list[str]) -> list[dict[str, Any]]:
    non_empty = [str(ln).strip() for ln in raw_lines if str(ln).strip()]
    parsed = [parse_bhajan_line_refrain(ln) for ln in non_empty]
    core_lines = [p["coreLine"] for p in parsed]
    prepared: list[dict[str, Any]] = []
    for idx, p in enumerate(parsed):
        target_idx = resolve_refrain_target_idx(p["refrainCue"], core_lines)
        prepared.append(
            {
                "lineIdx": idx,
                "rawLine": non_empty[idx],
                "coreLine": p["coreLine"],
                "refrainCue": p["refrainCue"],
                "refrainTargetIdx": target_idx,
                "repeatMultiplier": p["repeatMultiplier"],
            }
        )
    return prepared


def parse_mmss_timestamp(raw: str | int | float) -> float:
    """Parse `"MM:SS.xx"` / `"H:MM:SS.xx"` or non-negative float seconds into float seconds."""
    if isinstance(raw, (int, float)):
        val = float(raw)
        if val < 0:
            raise ValueError(f"Negative timestamp: {raw}")
        return val
    s = str(raw or "").strip()
    if not s:
        raise ValueError("Empty timestamp")
    if ":" in s:
        parts = [p.strip() for p in s.split(":")]
        if len(parts) == 2:
            mins, secs = float(parts[0]), float(parts[1])
            if mins < 0 or secs < 0 or secs >= 60.5:
                raise ValueError(f"Invalid MM:SS timestamp: {s}")
            return round(mins * 60.0 + secs, 2)
        if len(parts) == 3:
            hrs, mins, secs = float(parts[0]), float(parts[1]), float(parts[2])
            if hrs < 0 or mins < 0 or secs < 0 or mins >= 60 or secs >= 60.5:
                raise ValueError(f"Invalid H:MM:SS timestamp: {s}")
            return round(hrs * 3600.0 + mins * 60.0 + secs, 2)
        raise ValueError(f"Unrecognized colon timestamp: {s}")
    val = float(s)
    if val < 0:
        raise ValueError(f"Negative timestamp: {s}")
    return round(val, 2)


def format_mmss(sec: float) -> str:
    total = max(0.0, float(sec))
    mins = int(total // 60)
    rem = total - mins * 60
    return f"{mins:02d}:{rem:05.2f}"


def measure_audio_duration_sec(mp3_path: Path) -> float:
    """Measure exact audio duration in seconds using macOS `afinfo` or `ffprobe`."""
    if shutil.which("afinfo"):
        out = subprocess.check_output(["afinfo", str(mp3_path)], text=True)
        m = re.search(r"estimated duration:\s*([0-9]+(?:\.[0-9]+)?)\s*sec", out, re.I)
        if m:
            return round(float(m.group(1)), 2)
    if shutil.which("ffprobe"):
        out = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(mp3_path),
            ],
            text=True,
        ).strip()
        if out:
            return round(float(out), 2)
    raise RuntimeError("Could not measure MP3 duration (neither afinfo nor ffprobe succeeded).")


def validate_and_normalize_spans(
    raw_spans: list[dict[str, Any]],
    *,
    num_lines: int,
    actual_duration_sec: float,
    max_span_sec: float = 24.0,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Convert raw aligner spans to validated float-second `LyricSyncLine` objects and return any errors."""
    errors: list[str] = []
    normalized: list[dict[str, Any]] = []

    for i, row in enumerate(raw_spans):
        if not isinstance(row, dict):
            continue
        try:
            line_idx = int(row.get("lineIdx"))
        except Exception:
            errors.append(f"Span {i}: invalid lineIdx {row.get('lineIdx')}")
            continue
        if line_idx < 0 or line_idx >= num_lines:
            errors.append(f"Span {i}: lineIdx {line_idx} out of bounds [0, {num_lines - 1}]")
            continue

        start_raw = row.get("start") if row.get("start") is not None else row.get("startSec")
        end_raw = row.get("end") if row.get("end") is not None else row.get("endSec")
        try:
            start_sec = parse_mmss_timestamp(start_raw)
            end_sec = parse_mmss_timestamp(end_raw)
        except Exception as exc:
            errors.append(f"Span {i}: {exc}")
            continue

        if start_sec > actual_duration_sec + 1.5:
            errors.append(
                f"Span {i}: startSec {start_sec}s exceeds actual audio duration {actual_duration_sec}s"
            )
            continue
        end_sec = min(end_sec, round(actual_duration_sec, 2))
        if end_sec <= start_sec + 0.15:
            continue

        span_len = round(end_sec - start_sec, 2)
        if span_len > max_span_sec:
            errors.append(
                f"Span {i} (lineIdx={line_idx}): duration {span_len}s exceeds max {max_span_sec}s "
                f"({start_sec}s -> {end_sec}s) — likely stuck span or MM:SS drift"
            )
            continue

        entry: dict[str, Any] = {
            "lineIdx": line_idx,
            "startSec": round(start_sec, 2),
            "endSec": round(end_sec, 2),
        }
        if row.get("isRefrainReturn") is True:
            entry["isRefrainReturn"] = True
        normalized.append(entry)

    # Sort chronologically and enforce clean non-overlapping monotonic boundaries
    normalized.sort(key=lambda r: (r["startSec"], r["endSec"]))
    cleaned: list[dict[str, Any]] = []
    for row in normalized:
        if cleaned:
            prev = cleaned[-1]
            if row["startSec"] < prev["endSec"]:
                if row["endSec"] <= prev["endSec"]:
                    continue
                prev["endSec"] = row["startSec"]
        if row["endSec"] > row["startSec"] + 0.15:
            cleaned.append(row)

    if len(cleaned) < max(2, num_lines // 2):
        errors.append(f"Too few valid spans ({len(cleaned)}) for {num_lines} lyric lines.")
    elif actual_duration_sec >= 40 and cleaned[-1]["endSec"] < actual_duration_sec * 0.65:
        errors.append(
            f"Coverage too short: last span ends at {cleaned[-1]['endSec']}s "
            f"vs actual duration {actual_duration_sec}s."
        )

    return cleaned, errors


def build_alignment_prompt(
    title: str,
    prepared_lines: list[dict[str, Any]],
    actual_duration_sec: float,
    retry_feedback: str | None = None,
) -> str:
    dur_mmss = format_mmss(actual_duration_sec)
    table_lines = []
    for item in prepared_lines:
        idx = item["lineIdx"]
        note_parts = []
        if idx == 0:
            note_parts.append("MAIN REFRAIN / PALLAVI")
        if item["refrainCue"]:
            t_idx = item["refrainTargetIdx"]
            note_parts.append(
                f"followed by refrain return to lineIdx {t_idx} ('{prepared_lines[t_idx]['coreLine']}'), "
                f"then continues to lineIdx {idx + 1}" if idx + 1 < len(prepared_lines) else
                f"followed by refrain return to lineIdx {t_idx}"
            )
        if item["repeatMultiplier"] > 1:
            note_parts.append(f"often repeated {item['repeatMultiplier']}x")
        note_str = f"   // {'; '.join(note_parts)}" if note_parts else ""
        table_lines.append(f"{idx}: {item['coreLine']}{note_str}")

    feedback_block = (
        f"\nPREVIOUS ATTEMPT FAILED VALIDATION — FIX THESE EXACT ISSUES:\n{retry_feedback}\n"
        if retry_feedback
        else ""
    )

    return (
        f"You are an expert Indian devotional bhajan audio aligner.\n"
        f"Listen carefully to this recording of '{title}' from 00:00.00 to {dur_mmss} "
        f"(EXACT audio length: {dur_mmss} = {actual_duration_sec:.2f} seconds).\n\n"
        "CRITICAL TIMING & SAI BHAJAN STRUCTURE RULES:\n"
        "1. Output EVERY timestamp strictly as an \"MM:SS.xx\" string (minutes:seconds.hundredths, "
        "e.g. \"00:54.74\", \"01:04.75\", \"02:06.12\", \"04:15.50\"). NEVER exceed " + dur_mmss + ".\n"
        "2. In Sai bhajans, the lead singer sings a line and the chorus immediately repeats it "
        "(emit one span per sung delivery, ~2.5s to ~12s each; NEVER merge multiple lines or a refrain into one 25s+ span).\n"
        "3. REFRAIN RETURNS: Notice that lines marked with a refrain note return to lineIdx 0 (the Pallavi) "
        "after being sung. When the singer finishes lineIdx 3 and sings the refrain (lineIdx 0), "
        "END lineIdx 3 immediately when line 3 finishes, emit lineIdx 0 with \"isRefrainReturn\": true "
        "for the refrain, and then immediately emit lineIdx 4 when the next verse begins!\n"
        "4. Cover the ENTIRE song cleanly through slow speed, refrain returns, 2nd/fast speed, and the final ending.\n"
        "5. Every span MUST be strictly chronological with no overlaps.\n"
        f"{feedback_block}\n"
        "NUMBERED LYRIC LINES (core singable text; bracketed refrain cues stripped):\n"
        + "\n".join(table_lines)
        + "\n\nReturn ONLY a valid JSON object (no markdown fences) with key:\n"
        '  "lines": [ { "lineIdx": 0, "start": "00:01.80", "end": "00:07.90", "isRefrainReturn": false }, ... ]'
    )


def align_audio_bytes(
    *,
    bhajan_id: str,
    title: str,
    recording_id: str,
    raw_lines: list[str],
    mp3_bytes: bytes,
    actual_duration_sec: float,
    api_key: str,
    model: str = "gemini-3.8-flash",
    service_tier: str | None = None,
) -> dict[str, Any]:
    from google import genai

    prepared = prepare_alignment_lines(raw_lines)
    if len(prepared) < 2:
        raise ValueError(f"Bhajan {bhajan_id} needs >= 2 lyric lines for alignment.")

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1"})
    audio_b64 = base64.b64encode(mp3_bytes).decode("ascii")

    feedback: str | None = None
    last_errors: list[str] = []
    for attempt in range(3):
        prompt = build_alignment_prompt(title, prepared, actual_duration_sec, retry_feedback=feedback)
        kwargs: dict[str, Any] = {
            "model": model,
            "input": [
                {"type": "text", "text": prompt},
                {"type": "audio", "data": audio_b64, "mime_type": "audio/mpeg"},
            ],
            "generation_config": {"thinking_level": "medium" if attempt > 0 else "low"},
        }
        if service_tier in ("flex", "priority"):
            kwargs["service_tier"] = service_tier
        res = client.interactions.create(**kwargs)
        txt = str(getattr(res, "output_text", "") or "")
        if not txt:
            for step in getattr(res, "steps", None) or []:
                if getattr(step, "type", None) == "model_output":
                    for it in getattr(step, "content", None) or []:
                        if getattr(it, "type", None) == "text":
                            txt += getattr(it, "text", "") or ""
        txt = re.sub(r"^```(?:json)?\s*", "", txt.strip())
        txt = re.sub(r"\s*```$", "", txt)
        parsed = json.loads(txt)
        raw_spans = parsed.get("lines") if isinstance(parsed, dict) else parsed
        cleaned, errors = validate_and_normalize_spans(
            raw_spans or [],
            num_lines=len(prepared),
            actual_duration_sec=actual_duration_sec,
        )
        if not errors:
            return {
                "version": 2,
                "bhajanId": bhajan_id,
                "recordingId": recording_id,
                "durationSec": round(actual_duration_sec, 2),
                "lines": cleaned,
            }
        last_errors = errors
        feedback = "\n".join(f"- {e}" for e in errors[:8])
        print(f"[align] Attempt {attempt + 1} validation failed ({len(errors)} issues): {errors[:3]}", flush=True)

    raise RuntimeError(f"Alignment failed validation for {bhajan_id}: {last_errors[:5]}")


def pick_default_direct_recording(bhajan: dict[str, Any]) -> dict[str, Any] | None:
    recs = list(bhajan.get("recordings") or []) + list(bhajan.get("addedRecordings") or [])
    direct = [
        rec
        for rec in recs
        if not rec.get("youtubeVideoId")
        and rec.get("externalUrl")
        and "youtube.com" not in str(rec.get("externalUrl"))
        and "youtu.be" not in str(rec.get("externalUrl"))
    ]
    if not direct:
        return None
    return (
        next((rec for rec in direct if rec.get("collection") == "sssmediacentre_bhajan_a_day"), None)
        or next((rec for rec in direct if rec.get("id") == bhajan.get("defaultRecordingId")), direct[0])
    )


def select_batch_candidates(
    bhajans: list[dict[str, Any]],
    *,
    existing_sync_ids: set[str],
    scope: str = "sssmc",
    limit: int = 400,
) -> list[tuple[dict[str, Any], dict[str, Any], list[str]]]:
    """Select and prioritize eligible direct-audio bhajans for resumable batch alignment."""
    candidates: list[tuple[tuple[int, int, int, str], dict[str, Any], dict[str, Any], list[str]]] = []
    for b in bhajans:
        bid = str(b.get("id") or "").strip()
        if not bid or bid in existing_sync_ids:
            continue
        target_rec = pick_default_direct_recording(b)
        if not target_rec:
            continue
        coll = str(target_rec.get("collection") or "")
        has_practice = bool(str(b.get("practiceAudioUrl") or "").strip())
        if scope == "sssmc":
            if coll not in ("sssmediacentre_bhajan_a_day", "community_upload") and not has_practice:
                continue
        elif scope == "sairhythms":
            if coll != "sairhythms_ref":
                continue

        roman_lines = next(
            (
                [str(ln).strip() for ln in (ls.get("lines") or []) if str(ln).strip()]
                for ls in (b.get("lyricsSets") or [])
                if isinstance(ls, dict) and ls.get("script") == "roman"
            ),
            [],
        )
        if len(roman_lines) < 2:
            continue

        tier_rank = 0 if has_practice else (1 if coll in ("sssmediacentre_bhajan_a_day", "community_upload") else 2)
        rec_count = len(b.get("recordings") or []) + len(b.get("addedRecordings") or [])
        sort_key = (tier_rank, -rec_count, -len(roman_lines), bid)
        candidates.append((sort_key, b, target_rec, roman_lines))

    candidates.sort(key=lambda x: x[0])
    if limit > 0:
        candidates = candidates[:limit]
    return [(b, rec, lines) for _, b, rec, lines in candidates]


def _init_firebase():
    import firebase_admin
    from firebase_admin import credentials, firestore, storage

    if not firebase_admin._apps:
        sa_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        if sa_json:
            cred = credentials.Certificate(json.loads(sa_json))
        elif sa_path:
            cred = credentials.Certificate(sa_path)
        else:
            cred = credentials.ApplicationDefault()
        firebase_admin.initialize_app(cred, {"storageBucket": "saibhajanverse.firebasestorage.app"})
    return firestore.client(), storage.bucket()


def _is_quota_or_spend_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(tok in msg for tok in ("429", "too_many_requests", "spending cap", "spend cap", "quota", "402", "payment_required"))


def run_batch(args: argparse.Namespace, api_key: str) -> int:
    import concurrent.futures
    import threading
    import requests

    db, bucket = _init_firebase()
    existing_sync_ids: set[str] = set()
    if not args.force:
        for blob in bucket.list_blobs(prefix="sync/"):
            if blob.name.endswith(".json"):
                existing_sync_ids.add(Path(blob.name).stem)
    print(f"[align-batch] Existing sync JSONs in GCS: {len(existing_sync_ids)}", flush=True)

    bhajans: list[dict[str, Any]] = []
    for snap in db.collection("bhajans").stream():
        d = snap.to_dict() or {}
        d.setdefault("id", snap.id)
        bhajans.append(d)

    todo = select_batch_candidates(
        bhajans,
        existing_sync_ids=existing_sync_ids,
        scope=args.scope,
        limit=args.limit,
    )
    print(
        f"[align-batch] Scope={args.scope} | Eligible remaining={len(todo)} "
        f"| workers={args.workers} | tier={args.service_tier or 'standard'}",
        flush=True,
    )
    if not todo:
        return 0

    stop_event = threading.Event()
    quota_hits = 0
    quota_lock = threading.Lock()
    stats = {"ok": 0, "failed": 0, "quota_stopped": 0}

    def process_one(item: tuple[dict[str, Any], dict[str, Any], list[str]]) -> tuple[str, str]:
        nonlocal quota_hits
        if stop_event.is_set():
            return ("skipped", item[0]["id"])
        b, target_rec, roman_lines = item
        bid = b["id"]
        audio_url = target_rec["externalUrl"]
        tmp_mp3: Path | None = None
        try:
            resp = requests.get(audio_url, timeout=45, headers={"User-Agent": "bhaJamISai-Aligner/2.0"})
            resp.raise_for_status()
            mp3_bytes = resp.content
            with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
                tf.write(mp3_bytes)
                tmp_mp3 = Path(tf.name)
            actual_duration = measure_audio_duration_sec(tmp_mp3)
            payload = align_audio_bytes(
                bhajan_id=bid,
                title=b.get("title") or bid,
                recording_id=target_rec["id"],
                raw_lines=roman_lines,
                mp3_bytes=mp3_bytes,
                actual_duration_sec=actual_duration,
                api_key=api_key,
                service_tier=args.service_tier or None,
            )
            key = f"sync/{bid}.json"
            blob = bucket.blob(key)
            blob.cache_control = "public, max-age=3600, s-maxage=86400"
            blob.upload_from_string(
                json.dumps(payload, separators=(",", ":")),
                content_type="application/json; charset=utf-8",
            )
            blob.make_public()
            db.collection("bhajans").document(bid).set(
                {
                    "hasLyricSync": True,
                    "lyricSyncUrl": f"https://cdn.bhajamisai.app/{key}",
                },
                merge=True,
            )
            with quota_lock:
                quota_hits = 0
            return ("ok", f"{bid} ({len(payload['lines'])} spans, {actual_duration:.1f}s)")
        except Exception as exc:
            if _is_quota_or_spend_error(exc):
                with quota_lock:
                    quota_hits += 1
                    if quota_hits >= 3:
                        stop_event.set()
                return ("quota", f"{bid}: {str(exc)[:180]}")
            return ("failed", f"{bid}: {str(exc)[:180]}")
        finally:
            if tmp_mp3 is not None:
                tmp_mp3.unlink(missing_ok=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = [pool.submit(process_one, it) for it in todo]
        for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            status, detail = fut.result()
            if status == "ok":
                stats["ok"] += 1
                print(f"[align-batch] [{stats['ok']}/{len(todo)}] OK {detail}", flush=True)
            elif status == "quota":
                stats["quota_stopped"] += 1
                print(f"[align-batch] QUOTA {detail}", file=sys.stderr, flush=True)
            elif status == "failed":
                stats["failed"] += 1
                print(f"[align-batch] FAIL {detail}", file=sys.stderr, flush=True)
            if idx % 20 == 0 or idx == len(todo):
                print(f"[align-batch] Summary @ {idx}/{len(todo)}: {stats}", flush=True)

    print(f"[align-batch] Finished! {stats}", flush=True)
    # Exit 0 if we made progress (so CI still mirrors uploaded sync JSONs to R2)
    return 0 if (stats["ok"] > 0 or len(todo) == 0) else 1


def run_v3_batch(args: argparse.Namespace, api_key: str) -> int:
    import concurrent.futures
    import signal
    import threading
    from datetime import datetime, timezone

    import lyric_sync_v3
    import r2_publisher
    from phonetics import (
        compute_lyrics_sync_hash,
        derive_recording_key,
        extract_sync_roman_lines,
    )

    r2_cfg = r2_publisher.load_r2_config_from_env()
    if r2_cfg is None:
        raise RuntimeError(
            "R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are required for v3."
        )

    db, bucket = _init_firebase()
    manifest_key = "sync/v3/manifest.json"
    state_blob_path = "sync-asr/_state.json"

    def _load_r2_manifest() -> dict[str, Any]:
        status, data = r2_publisher.get_r2_object(manifest_key, r2_cfg)
        if status == 200 and data:
            parsed = json.loads(data.decode("utf-8"))
            if isinstance(parsed, dict) and isinstance(parsed.get("entries"), dict):
                return parsed
        return {"version": 3, "updatedAt": "", "entries": {}}

    def _load_gcs_state() -> tuple[dict[str, Any], int | None]:
        blob = bucket.blob(state_blob_path)
        if not blob.exists():
            return {"version": 3, "rejected": {}}, 0
        blob.reload()
        gen = int(blob.generation) if blob.generation is not None else None
        raw = json.loads(blob.download_as_text())
        if not isinstance(raw, dict):
            return {"version": 3, "rejected": {}}, gen
        raw.setdefault("rejected", {})
        return raw, gen

    manifest = _load_r2_manifest()
    state_doc, _ = _load_gcs_state()
    manifest_entries: dict[str, dict[str, dict[str, Any]]] = manifest["entries"]
    rejected_map: dict[str, dict[str, Any]] = state_doc["rejected"]

    print(
        f"[v3-sync] Loaded manifest ({len(manifest_entries)} bhajans) & GCS quarantine ({len(rejected_map)} entries).",
        flush=True,
    )

    bhajans_by_id: dict[str, dict[str, Any]] = {}
    for snap in db.collection("bhajans").stream():
        d = snap.to_dict() or {}
        d.setdefault("id", snap.id)
        bhajans_by_id[snap.id] = d

    # 1. Compute desired (bhajanId, recordingKey, lyricsHash) & prune deleted bhajans/recordings ($0 cost)
    desired_keys_by_bhajan: dict[str, set[str]] = {}
    pruned_count = 0
    work_items: list[tuple[tuple[int, int, str, str], dict[str, Any], dict[str, Any], str, list[str], str]] = []
    target_ids = {s.strip() for s in str(getattr(args, "bhajan_ids", "") or "").split(",") if s.strip()}

    for bid, b in bhajans_by_id.items():
        if target_ids and bid not in target_ids:
            continue
        roman_lines = extract_sync_roman_lines(b.get("lyricsSets"))
        if len(roman_lines) < 2:
            continue
        lyrics_hash = compute_lyrics_sync_hash(roman_lines)
        eligible_recs = lyric_sync_v3.extract_eligible_direct_recordings(
            b,
            include_all_recordings=bool(args.all_recordings),
            scope="all" if target_ids else args.scope,
        )
        # Keep existing recordingKeys from OTHER scopes untouched when pruning unless full scope/all_recordings
        for rec in eligible_recs:
            rkey = derive_recording_key(rec)
            if not rkey:
                continue
            desired_keys_by_bhajan.setdefault(bid, set()).add(rkey)
            existing_entry = (manifest_entries.get(bid) or {}).get(rkey)
            if (
                not args.force
                and isinstance(existing_entry, dict)
                and existing_entry.get("h") == lyrics_hash
            ):
                continue

            rej_key = f"{bid}:{rkey}"
            rej = rejected_map.get(rej_key)
            if (
                not args.force
                and isinstance(rej, dict)
                and rej.get("lyricsHash") == lyrics_hash
                and int(rej.get("alignerVersion") or 0) == lyric_sync_v3.ALIGNER_VERSION
                and (
                    rej.get("permanent") is True
                    or int(rej.get("attempts") or 0) >= 2
                )
            ):
                continue

            coll = str(rec.get("collection") or "")
            has_practice = bool(str(b.get("practiceAudioUrl") or "").strip())
            tier_rank = 0 if has_practice else (1 if coll in ("sssmediacentre_bhajan_a_day", "community_upload") else 2)
            # Prioritize local $0 re-alignment if already in manifest with old hash, then new tracks
            realign_prio = 0 if existing_entry else 1
            work_items.append(((tier_rank, realign_prio, bid, rkey), b, rec, rkey, roman_lines, lyrics_hash))

    # Prune deleted bhajans OR obsolete recording keys ONLY when running full `--scope all --all-recordings`
    if not target_ids and not args.dry_run:
        removed_bhajan_ids = [bid for bid in list(manifest_entries.keys()) if bid not in bhajans_by_id]
        for bid in removed_bhajan_ids:
            old_recs = manifest_entries.pop(bid, {})
            for rkey, meta_entry in old_recs.items():
                old_h = meta_entry.get("h") if isinstance(meta_entry, dict) else None
                if old_h:
                    r2_publisher.delete_r2_object(f"sync/v3/{bid}/{rkey}.{old_h}.json", r2_cfg)
                    pruned_count += 1

        if args.scope == "all" and args.all_recordings:
            for bid, rec_map in list(manifest_entries.items()):
                desired_set = desired_keys_by_bhajan.get(bid, set())
                for rkey in list(rec_map.keys()):
                    if rkey not in desired_set:
                        old_entry = rec_map.pop(rkey, {})
                        old_h = old_entry.get("h") if isinstance(old_entry, dict) else None
                        if old_h:
                            r2_publisher.delete_r2_object(f"sync/v3/{bid}/{rkey}.{old_h}.json", r2_cfg)
                            pruned_count += 1
                if not rec_map:
                    manifest_entries.pop(bid, None)

    work_items.sort(key=lambda x: x[0])
    if args.limit > 0:
        work_items = work_items[: args.limit]

    print(
        f"[v3-sync] Scope={args.scope} | all_recordings={bool(args.all_recordings)} "
        f"| Delta todo={len(work_items)} | Pruned={pruned_count} "
        f"| Budget cap=${args.max_budget_cad:.2f} CAD | Audio cap={args.max_audio_minutes:.1f}m",
        flush=True,
    )

    if args.dry_run:
        for _, b, rec, rkey, roman_lines, lhash in work_items[:25]:
            print(f"  [DRY-RUN] {b['id']} | {rkey} | lines={len(roman_lines)} | h={lhash} | url={rec.get('externalUrl')}")
        return 0

    if not work_items and pruned_count == 0:
        print("[v3-sync] Zero deltas — nothing to align or prune.", flush=True)
        return 0

    stop_event = threading.Event()
    state_lock = threading.Lock()
    dirty_manifest = pruned_count > 0
    dirty_state = False
    started_monotonic = time.monotonic()
    budget_state = {
        "reserved_cad": 0.0,
        "spent_cad": 0.0,
        "audio_minutes": 0.0,
        "quota_hits": 0,
    }
    stats = {"ok": 0, "asr_cached_ok": 0, "quarantined": 0, "failed": 0, "quota_stopped": 0, "budget_stopped": 0}

    def _flush_checkpoint(force_flush: bool = False) -> None:
        nonlocal dirty_manifest, dirty_state
        with state_lock:
            do_manifest = dirty_manifest
            do_state = dirty_state
            if not do_manifest and not do_state:
                return
            manifest_snapshot = json.dumps(
                {
                    "version": 3,
                    "updatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                    "entries": manifest_entries,
                },
                separators=(",", ":"),
            ).encode("utf-8")
            state_snapshot = json.dumps(
                {"version": 3, "rejected": rejected_map},
                separators=(",", ":"),
            )
            dirty_manifest = False
            dirty_state = False

        if do_manifest:
            status = r2_publisher.put_r2_object(
                key=manifest_key,
                body=manifest_snapshot,
                content_type="application/json; charset=utf-8",
                cache_control="public, max-age=60, s-maxage=60, stale-while-revalidate=120",
                config=r2_cfg,
            )
            if status not in (200, 201):
                print(f"[v3-sync] WARN: failed flushing manifest to R2 (status={status})", file=sys.stderr, flush=True)

        if do_state:
            for retry in range(3):
                try:
                    blob = bucket.blob(state_blob_path)
                    if blob.exists():
                        blob.reload()
                        existing = json.loads(blob.download_as_text())
                        if isinstance(existing, dict) and isinstance(existing.get("rejected"), dict):
                            merged_rej = dict(existing["rejected"])
                            merged_rej.update(rejected_map)
                            payload_str = json.dumps({"version": 3, "rejected": merged_rej}, separators=(",", ":"))
                        else:
                            payload_str = state_snapshot
                        blob.upload_from_string(
                            payload_str,
                            content_type="application/json; charset=utf-8",
                            if_generation_match=blob.generation,
                        )
                    else:
                        blob.upload_from_string(
                            state_snapshot,
                            content_type="application/json; charset=utf-8",
                            if_generation_match=0,
                        )
                    break
                except Exception as exc:
                    if retry == 2:
                        print(f"[v3-sync] WARN: GCS _state flush failed: {exc}", file=sys.stderr, flush=True)
                    else:
                        time.sleep(0.5)

    def _on_signal(signum: int, _frame: Any) -> None:
        print(f"[v3-sync] Received signal {signum} — stopping gracefully and flushing state...", flush=True)
        stop_event.set()

    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, _on_signal)
        signal.signal(signal.SIGINT, _on_signal)

    def _process_item(
        item: tuple[tuple[int, int, str, str], dict[str, Any], dict[str, Any], str, list[str], str],
    ) -> tuple[str, str]:
        nonlocal dirty_manifest, dirty_state
        if stop_event.is_set():
            return ("skipped", item[1]["id"])
        if args.max_runtime_sec > 0 and (time.monotonic() - started_monotonic) >= args.max_runtime_sec:
            stop_event.set()
            return ("budget_stopped", f"{item[1]['id']}: runtime cap reached")

        _, b, rec, rkey, roman_lines, lyrics_hash = item
        bid = b["id"]
        audio_url = str(rec.get("externalUrl") or "").strip()
        asr_blob_path = f"sync-asr/{rkey}.json"
        tmp_audio: Path | None = None
        used_asr_cache = False

        try:
            words: list[dict[str, Any]] | None = None
            actual_duration = 0.0
            asr_blob = bucket.blob(asr_blob_path)
            if not args.force_asr and asr_blob.exists():
                try:
                    cached_asr = json.loads(asr_blob.download_as_text())
                    if isinstance(cached_asr, dict) and isinstance(cached_asr.get("words"), list):
                        words = cached_asr["words"]
                        actual_duration = float(cached_asr.get("durationSec") or 0.0)
                        used_asr_cache = True
                except Exception:
                    words = None

            reserved_here = 0.0
            if words is None:
                audio_bytes, mime_type, ext = lyric_sync_v3.download_validated_audio(audio_url)
                with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
                    tf.write(audio_bytes)
                    tmp_audio = Path(tf.name)
                actual_duration = measure_audio_duration_sec(tmp_audio)
                if (
                    actual_duration < lyric_sync_v3.MIN_AUDIO_DURATION_SEC
                    or actual_duration > lyric_sync_v3.MAX_AUDIO_DURATION_SEC
                ):
                    with state_lock:
                        rejected_map[f"{bid}:{rkey}"] = {
                            "lyricsHash": lyrics_hash,
                            "alignerVersion": lyric_sync_v3.ALIGNER_VERSION,
                            "reason": f"duration_out_of_bounds_{actual_duration:.1f}s",
                            "permanent": True,
                            "attempts": 1,
                            "lastAt": datetime.now(timezone.utc).isoformat(),
                        }
                        dirty_state = True
                    return ("quarantined", f"{bid}:{rkey} duration={actual_duration:.1f}s")

                est_cad = lyric_sync_v3.compute_transcribe_cost_cad(
                    None,
                    duration_sec=actual_duration,
                    usd_to_cad=args.usd_to_cad,
                )
                est_mins = actual_duration / 60.0
                with state_lock:
                    if (
                        args.max_budget_cad > 0
                        and budget_state["spent_cad"] + budget_state["reserved_cad"] + est_cad > args.max_budget_cad
                    ):
                        stop_event.set()
                        return ("budget_stopped", f"{bid}:{rkey} budget cap (${args.max_budget_cad:.2f} CAD)")
                    if (
                        args.max_audio_minutes > 0
                        and budget_state["audio_minutes"] + est_mins > args.max_audio_minutes
                    ):
                        stop_event.set()
                        return ("budget_stopped", f"{bid}:{rkey} audio-minutes cap ({args.max_audio_minutes:.1f}m)")
                    budget_state["reserved_cad"] += est_cad
                    budget_state["audio_minutes"] += est_mins
                    reserved_here = est_cad

                words, usage, full_text = lyric_sync_v3.call_gemini_transcribe_words(
                    audio_bytes=audio_bytes,
                    mime_type=mime_type,
                    api_key=api_key,
                )
                actual_cad = lyric_sync_v3.compute_transcribe_cost_cad(
                    usage,
                    duration_sec=actual_duration,
                    usd_to_cad=args.usd_to_cad,
                )
                with state_lock:
                    budget_state["reserved_cad"] = max(0.0, budget_state["reserved_cad"] - reserved_here)
                    budget_state["spent_cad"] += actual_cad
                    budget_state["quota_hits"] = 0

                # Save raw ASR words to private GCS so future lyric edits re-align at $0.00 AI cost
                try:
                    asr_blob.upload_from_string(
                        json.dumps(
                            {
                                "recordingKey": rkey,
                                "durationSec": round(actual_duration, 2),
                                "model": lyric_sync_v3.GEMINI_TRANSCRIBE_MODEL,
                                "usage": usage,
                                "fullText": full_text,
                                "words": words,
                                "createdAt": datetime.now(timezone.utc).isoformat(),
                            },
                            separators=(",", ":"),
                            ensure_ascii=False,
                        ),
                        content_type="application/json; charset=utf-8",
                    )
                except Exception as cache_exc:
                    print(f"[v3-sync] WARN: failed caching ASR {rkey}: {cache_exc}", file=sys.stderr, flush=True)

            spans, diag = lyric_sync_v3.align_words_to_bhajan_lines(
                words or [],
                roman_lines,
                actual_duration,
            )
            if not spans:
                with state_lock:
                    prev_rej = rejected_map.get(f"{bid}:{rkey}") or {}
                    attempts = int(prev_rej.get("attempts") or 0) + 1
                    rejected_map[f"{bid}:{rkey}"] = {
                        "lyricsHash": lyrics_hash,
                        "alignerVersion": lyric_sync_v3.ALIGNER_VERSION,
                        "reason": str(diag.get("reason") or "alignment_failed"),
                        "coverage": diag.get("coverage"),
                        "meanScore": diag.get("meanScore"),
                        "permanent": attempts >= 2,
                        "attempts": attempts,
                        "lastAt": datetime.now(timezone.utc).isoformat(),
                    }
                    dirty_state = True
                return ("quarantined", f"{bid}:{rkey} ({diag.get('reason')})")

            timeline = lyric_sync_v3.build_v3_timeline_payload(
                bhajan_id=bid,
                recording_id=str(rec.get("id") or rkey),
                recording_key=rkey,
                lyrics_hash=lyrics_hash,
                line_count=len(roman_lines),
                duration_sec=actual_duration,
                spans=spans,
                confidence=float(diag.get("meanScore") or 0.0),
            )
            obj_key = f"sync/v3/{bid}/{rkey}.{lyrics_hash}.json"
            put_status = r2_publisher.put_r2_object(
                key=obj_key,
                body=json.dumps(timeline, separators=(",", ":")).encode("utf-8"),
                content_type="application/json; charset=utf-8",
                cache_control=r2_publisher.IMMUTABLE_CC,
                config=r2_cfg,
            )
            if put_status not in (200, 201):
                raise RuntimeError(f"R2 PUT failed with HTTP {put_status} for {obj_key}")

            old_hash_to_delete: str | None = None
            with state_lock:
                bhajan_map = manifest_entries.setdefault(bid, {})
                prev_entry = bhajan_map.get(rkey)
                if isinstance(prev_entry, dict) and prev_entry.get("h") and prev_entry.get("h") != lyrics_hash:
                    old_hash_to_delete = str(prev_entry["h"])
                bhajan_map[rkey] = {"h": lyrics_hash, "d": round(actual_duration, 2)}
                rejected_map.pop(f"{bid}:{rkey}", None)
                dirty_manifest = True
                dirty_state = True

            if old_hash_to_delete:
                r2_publisher.delete_r2_object(f"sync/v3/{bid}/{rkey}.{old_hash_to_delete}.json", r2_cfg)

            tag = "CACHE" if used_asr_cache else "ASR"
            return (
                "asr_cached_ok" if used_asr_cache else "ok",
                f"[{tag}] {bid}:{rkey} ({len(spans)} spans, cov={diag['coverage']}, score={diag['meanScore']}, dur={actual_duration:.1f}s)",
            )
        except Exception as exc:
            if not used_asr_cache and reserved_here > 0:
                with state_lock:
                    budget_state["reserved_cad"] = max(0.0, budget_state["reserved_cad"] - reserved_here)
            if _is_quota_or_spend_error(exc):
                with state_lock:
                    budget_state["quota_hits"] += 1
                    if budget_state["quota_hits"] >= 3 or "spending cap" in str(exc).lower():
                        stop_event.set()
                return ("quota", f"{bid}:{rkey}: {str(exc)[:180]}")
            return ("failed", f"{bid}:{rkey}: {str(exc)[:180]}")
        finally:
            if tmp_audio is not None:
                tmp_audio.unlink(missing_ok=True)

    try:
        if work_items:
            with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
                futs = [pool.submit(_process_item, it) for it in work_items]
                for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                    status, detail = fut.result()
                    if status in stats:
                        stats[status] += 1
                    elif status == "quota":
                        stats["quota_stopped"] += 1
                    if status in ("ok", "asr_cached_ok"):
                        print(f"[v3-sync] {detail}", flush=True)
                    elif status in ("quota", "failed", "quarantined", "budget_stopped"):
                        print(f"[v3-sync] {status.upper()} {detail}", file=sys.stderr, flush=True)
                    if idx % 10 == 0 or idx == len(work_items):
                        _flush_checkpoint()
                        print(
                            f"[v3-sync] Progress {idx}/{len(work_items)} | stats={stats} | "
                            f"spent=${budget_state['spent_cad']:.4f} CAD | audio={budget_state['audio_minutes']:.1f}m",
                            flush=True,
                        )
        else:
            _flush_checkpoint(force_flush=True)
    finally:
        _flush_checkpoint(force_flush=True)

    print(
        f"[v3-sync] Done! stats={stats} | spent=${budget_state['spent_cad']:.4f} CAD | audio={budget_state['audio_minutes']:.1f}m",
        flush=True,
    )
    if (stats["ok"] + stats["asr_cached_ok"] + pruned_count) > 0 or len(work_items) == 0:
        return 0
    if stats["budget_stopped"] > 0 or stats["quota_stopped"] > 0:
        return 0
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Refrain-aware, MM:SS-safe Sai bhajan lyric aligner")
    parser.add_argument("--bhajan-id", default="", help="Single bhajan ID to align")
    parser.add_argument("--batch", action="store_true", help="Run resumable batch alignment from Firestore")
    parser.add_argument("--v3", action="store_true", help="Use Lyric Sync v3 (gemini-transcribe-1 + R2 manifest + GCS ASR cache)")
    parser.add_argument("--scope", choices=("sssmc", "sairhythms", "all"), default="all")
    parser.add_argument("--bhajan-ids", default="", help="Optional comma-separated bhajan IDs for targeted pilot runs")
    parser.add_argument("--all-recordings", action="store_true", help="Align all direct recordings per bhajan instead of only default")
    parser.add_argument("--limit", type=int, default=400)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--max-budget-cad", type=float, default=10.0, help="Hard CAD spend cap per run (0 disables)")
    parser.add_argument("--max-audio-minutes", type=float, default=0.0, help="Hard audio minutes cap per run (0 disables)")
    parser.add_argument("--max-runtime-sec", type=int, default=6300, help="Soft wall-clock deadline in seconds")
    parser.add_argument("--usd-to-cad", type=float, default=1.40)
    parser.add_argument("--api-key-env", default="GEMINI_API_KEY", help="Env var holding Gemini API key")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--force-asr", action="store_true", help="Bypass GCS raw ASR cache")
    parser.add_argument("--service-tier", choices=("", "flex", "priority"), default="flex")
    parser.add_argument("--force", action="store_true", help="Re-align even if already in manifest")
    parser.add_argument("--out", default="")
    parser.add_argument("--upload", action="store_true", help="Upload sync JSON & update manifest/Firestore")
    args = parser.parse_args()

    repo = Path(__file__).resolve().parents[2]
    load_env_file(repo / "apps" / "web" / ".env.local")
    api_key = os.environ.get(args.api_key_env, "").strip() or os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key and not args.dry_run:
        raise RuntimeError(f"{args.api_key_env} / GEMINI_API_KEY missing")

    if args.batch:
        if args.v3 or not args.out:
            return run_v3_batch(args, api_key)
        return run_batch(args, api_key)

    if not args.bhajan_id:
        raise RuntimeError("Pass --bhajan-id <id> or --batch")

    import requests

    meta = requests.get("https://cdn.bhajamisai.app/meta.json", timeout=15).json()
    ver = meta.get("version", 76)
    raw = requests.get(f"https://cdn.bhajamisai.app/bhajans/{args.bhajan_id}.v{ver}.json", timeout=15).json()
    b = raw.get("bhajan", raw)

    target_rec = pick_default_direct_recording(b)
    if not target_rec:
        raise RuntimeError(f"No direct MP3 recording found for {args.bhajan_id}")
    audio_url = target_rec["externalUrl"]
    print(f"[align] Downloading {target_rec['id']} from {audio_url}", flush=True)
    mp3_resp = requests.get(audio_url, timeout=45, headers={"User-Agent": "bhaJamISai-Aligner/2.0"})
    mp3_resp.raise_for_status()
    mp3_bytes = mp3_resp.content

    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tf.write(mp3_bytes)
        tmp_mp3 = Path(tf.name)
    try:
        actual_duration = measure_audio_duration_sec(tmp_mp3)
    finally:
        tmp_mp3.unlink(missing_ok=True)
    print(f"[align] Measured exact duration: {actual_duration:.2f}s ({format_mmss(actual_duration)})", flush=True)

    roman_lines = next(
        (
            [str(ln).strip() for ln in (ls.get("lines") or []) if str(ln).strip()]
            for ls in (b.get("lyricsSets") or [])
            if ls.get("script") == "roman"
        ),
        [],
    )
    payload = align_audio_bytes(
        bhajan_id=args.bhajan_id,
        title=b.get("title") or args.bhajan_id,
        recording_id=target_rec["id"],
        raw_lines=roman_lines,
        mp3_bytes=mp3_bytes,
        actual_duration_sec=actual_duration,
        api_key=api_key,
        service_tier=args.service_tier or None,
    )
    print(f"[align] Validated {len(payload['lines'])} chronological spans across {payload['durationSec']}s!", flush=True)
    for idx, row in enumerate(payload["lines"]):
        tag = " [REFRAIN]" if row.get("isRefrainReturn") else ""
        print(
            f"  [{idx:2d}] lineIdx={row['lineIdx']}  {format_mmss(row['startSec'])} -> {format_mmss(row['endSec'])}"
            f"  ({row['endSec'] - row['startSec']:.2f}s){tag}",
            flush=True,
        )

    out_path = Path(args.out) if args.out else Path(tempfile.gettempdir()) / f"sync_{args.bhajan_id}.json"
    out_path.write_text(json.dumps(payload, separators=(",", ":")))

    if args.upload:
        db, bucket = _init_firebase()
        key = f"sync/{args.bhajan_id}.json"
        blob = bucket.blob(key)
        blob.cache_control = "public, max-age=3600, s-maxage=86400"
        blob.upload_from_filename(str(out_path), content_type="application/json; charset=utf-8")
        blob.make_public()

        db.collection("bhajans").document(args.bhajan_id).set(
            {
                "hasLyricSync": True,
                "lyricSyncUrl": f"https://cdn.bhajamisai.app/{key}",
            },
            merge=True,
        )
        print(f"[align] Uploaded gs://saibhajanverse.firebasestorage.app/{key} & updated Firestore!", flush=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
