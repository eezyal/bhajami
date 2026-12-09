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
from pathlib import Path
from typing import Any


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


def main() -> int:
    parser = argparse.ArgumentParser(description="Refrain-aware, MM:SS-safe Sai bhajan lyric aligner")
    parser.add_argument("--bhajan-id", default="", help="Single bhajan ID to align")
    parser.add_argument("--batch", action="store_true", help="Run resumable batch alignment from Firestore")
    parser.add_argument("--scope", choices=("sssmc", "sairhythms", "all"), default="sssmc")
    parser.add_argument("--limit", type=int, default=400)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--service-tier", choices=("", "flex", "priority"), default="flex")
    parser.add_argument("--force", action="store_true", help="Re-align even if sync/{id}.json already exists")
    parser.add_argument("--out", default="")
    parser.add_argument("--upload", action="store_true", help="Upload sync/{id}.json to GCS & update Firestore")
    args = parser.parse_args()

    repo = Path(__file__).resolve().parents[2]
    load_env_file(repo / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    if args.batch:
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
