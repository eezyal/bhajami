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
        res = client.interactions.create(
            model=model,
            input=[
                {"type": "text", "text": prompt},
                {"type": "audio", "data": audio_b64, "mime_type": "audio/mpeg"},
            ],
            generation_config={"thinking_level": "medium"},
        )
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


def main() -> int:
    parser = argparse.ArgumentParser(description="Refrain-aware, MM:SS-safe Sai bhajan lyric aligner")
    parser.add_argument("--bhajan-id", required=True)
    parser.add_argument("--out", default="")
    parser.add_argument("--upload", action="store_true", help="Upload sync/{id}.json to GCS & update Firestore")
    args = parser.parse_args()

    repo = Path(__file__).resolve().parents[2]
    load_env_file(repo / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    import requests

    meta = requests.get("https://cdn.bhajamisai.app/meta.json", timeout=15).json()
    ver = meta.get("version", 76)
    raw = requests.get(f"https://cdn.bhajamisai.app/bhajans/{args.bhajan_id}.v{ver}.json", timeout=15).json()
    b = raw.get("bhajan", raw)

    direct_recs = [
        rec
        for rec in (b.get("recordings") or [])
        if not rec.get("youtubeVideoId") and rec.get("externalUrl")
    ]
    if not direct_recs:
        raise RuntimeError(f"No direct MP3 recording found for {args.bhajan_id}")
    target_rec = (
        next((rec for rec in direct_recs if rec.get("collection") == "sssmediacentre_bhajan_a_day"), None)
        or next((rec for rec in direct_recs if rec.get("id") == b.get("defaultRecordingId")), direct_recs[0])
    )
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
        import firebase_admin
        from firebase_admin import credentials, firestore, storage

        if not firebase_admin._apps:
            firebase_admin.initialize_app(
                credentials.Certificate(os.environ["GOOGLE_APPLICATION_CREDENTIALS"]),
                {"storageBucket": "saibhajanverse.firebasestorage.app"},
            )
        bucket = storage.bucket()
        key = f"sync/{args.bhajan_id}.json"
        blob = bucket.blob(key)
        blob.cache_control = "public, max-age=3600, s-maxage=86400"
        blob.upload_from_filename(str(out_path), content_type="application/json; charset=utf-8")
        blob.make_public()

        db = firestore.client()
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
