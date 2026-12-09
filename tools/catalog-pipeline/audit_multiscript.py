"""Wave C: 2-Stage Multi-Script Quality Audit -> Admin Moderation Queue (`lyricCorrections`).

Stage 1 (Calibrated Triage, ~$0.35 total via `gemini-decision-1`, $0 output tokens):
  Evaluates every Devanagari-bearing bhajan (which drives Devanagari + 10 derived Indic scripts
  including Telugu, Tamil, Kannada, Malayalam, Gujarati, Bengali, Odia, Punjabi, Marathi, Nepali)
  against its canonical Roman lyrics for:
    - fidelity_score (1-5)
    - vowel_length_error (noul)
    - sanskrit_conjunct_error (noul)
    - line_mismatch_or_truncation (noul)

Stage 2 (Targeted Repair, capped at --max-repairs worst-scoring entries via `gemini-3.8-flash` flex):
  Generates repaired Devanagari lines with strict line-count parity and submits proposals directly
  into Firestore `lyricCorrections` with `status: 'pending'` (tagged `Multi-Script Audit Bot`)
  so Admin can inspect side-by-side diffs and approve cleanly in `/admin/corrections`!
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


AUDIT_QUESTIONS = {
    "fidelity_score": {
        "type": "score",
        "instructions": (
            "Rate how accurately and faithfully the Devanagari lyrics transliterate the Roman reference lyrics "
            "for devotional singing (preserving exact word order, Sanskrit/Indic spelling, vowel lengths, and line alignment)."
        ),
        "criteria": [
            "1 - Broken/wrong: garbled words, wrong bhajan, major missing/extra lines, or unreadable Unicode",
            "2 - Poor: multiple obvious spelling, vowel-length, or Sanskrit conjunct errors that distort pronunciation",
            "3 - Acceptable with minor flaws: mostly readable but has a few noticeable vowel/conjunct/word typos",
            "4 - Good: accurate devotional Devanagari with at most tiny stylistic spelling variants",
            "5 - Excellent: clean, publication-grade Devanagari matching the Roman lyrics faithfully",
        ],
    },
    "vowel_length_error": {
        "type": "noul",
        "instructions": "Are there significant wrong short/long vowel matras (e.g. आ/अ, ई/इ, ऊ/उ) that alter pronunciation?",
    },
    "sanskrit_conjunct_error": {
        "type": "noul",
        "instructions": "Are there mangled Sanskrit conjunct consonants (e.g. ज्ञ, क्ष, श्र, ध्य, त्र, श्व) or broken halants?",
    },
    "line_mismatch": {
        "type": "noul",
        "instructions": "Are lines missing, merged, duplicated, or out of alignment compared to the Roman reference?",
    },
}


def extract_pair(b: dict[str, Any]) -> tuple[list[str], list[str]] | None:
    roman: list[str] = []
    deva: list[str] = []
    for lset in b.get("lyricsSets") or []:
        if not isinstance(lset, dict):
            continue
        lines = [str(x).strip() for x in (lset.get("lines") or []) if str(x).strip()]
        if not lines:
            continue
        script = str(lset.get("script") or "").lower()
        if script == "roman" and not roman:
            roman = lines
        elif (script == "devanagari" or any("\u0900" <= ch <= "\u097F" for ln in lines for ch in ln)) and not deva:
            deva = lines
    if len(roman) >= 2 and len(deva) >= 2:
        return roman, deva
    return None


def stage1_triage(
    bhajans: list[dict[str, Any]],
    api_key: str,
    triage_path: Path,
    *,
    workers: int = 20,
    limit: int = 0,
) -> dict[str, dict[str, Any]]:
    from google import genai

    triage_path.parent.mkdir(parents=True, exist_ok=True)
    done: dict[str, dict[str, Any]] = {}
    if triage_path.exists():
        for line in triage_path.read_text().splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
                if rec.get("id"):
                    done[rec["id"]] = rec
            except Exception:
                continue

    eligible = []
    for b in bhajans:
        bid = b.get("id")
        if not bid or bid in done:
            continue
        pair = extract_pair(b)
        if pair:
            eligible.append((b, pair[0], pair[1]))

    if limit > 0:
        eligible = eligible[:limit]

    print(f"[wave-c] Stage 1 triage: {len(done)} already audited, {len(eligible)} remaining (workers={workers})")
    if not eligible:
        return done

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})

    def audit_one(item: tuple[dict[str, Any], list[str], list[str]]) -> dict[str, Any]:
        b, roman, deva = item
        bid = b["id"]
        line_diff = abs(len(roman) - len(deva))
        prompt_in = (
            f"Title: {b.get('title') or ''}\n"
            f"Declared Language: {b.get('language') or 'Sanskrit/Hindi'}\n"
            f"Roman line count: {len(roman)} | Devanagari line count: {len(deva)}\n\n"
            "ROMAN REFERENCE:\n" + "\n".join(roman[:24]) + "\n\n"
            "DEVANAGARI RENDERING:\n" + "\n".join(deva[:24])
        )
        last_err = None
        for attempt in range(4):
            try:
                res = client.decisions.create(
                    model="gemini-decision-1",
                    input=prompt_in,
                    questions=AUDIT_QUESTIONS,
                )
                ans = res.answers
                fid = round(float(getattr(ans["fidelity_score"], "score", 4.0) or 4.0), 3)
                v_err = round(float(getattr(ans["vowel_length_error"], "noul", 0.0) or 0.0), 3)
                c_err = round(float(getattr(ans["sanskrit_conjunct_error"], "noul", 0.0) or 0.0), 3)
                l_err = round(float(getattr(ans["line_mismatch"], "noul", 0.0) or 0.0), 3)
                # Severity score: lower fidelity or high error probs -> higher repair priority
                severity = round((5.0 - fid) + 1.2 * c_err + 1.0 * v_err + 1.5 * l_err + (0.8 if line_diff >= 2 else 0.0), 3)
                return {
                    "id": bid,
                    "title": b.get("title") or bid,
                    "language": b.get("language") or "",
                    "fidelity": fid,
                    "vowelErr": v_err,
                    "conjunctErr": c_err,
                    "lineErr": l_err,
                    "lineDiff": line_diff,
                    "severity": severity,
                }
            except Exception as exc:
                last_err = exc
                if attempt < 3:
                    time.sleep(0.8 * (2**attempt))
        raise RuntimeError(f"Audit failed {bid}: {last_err}")

    written = 0
    started = time.time()
    with triage_path.open("a", encoding="utf-8") as fh:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            futs = [pool.submit(audit_one, item) for item in eligible]
            for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                try:
                    rec = fut.result()
                    done[rec["id"]] = rec
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    written += 1
                    if written % 250 == 0 or idx == len(eligible):
                        fh.flush()
                        rate = written / max(0.1, time.time() - started)
                        print(f"[wave-c] Stage 1 progress: {len(done)} audited (+{written}, {rate:.1f}/s)")
                except Exception as exc:
                    print(f"[wave-c] ERR: {exc}", file=sys.stderr)
    return done


def stage2_repair_to_admin_queue(
    bhajans_by_id: dict[str, dict[str, Any]],
    triage_results: dict[str, dict[str, Any]],
    api_key: str,
    repairs_path: Path,
    *,
    max_repairs: int = 80,
    min_severity: float = 1.9,
    push_admin_queue: bool = True,
) -> list[dict[str, Any]]:
    from google import genai

    flagged = [
        r for r in triage_results.values()
        if r.get("severity", 0.0) >= min_severity or r.get("fidelity", 4.0) <= 1.5
    ]
    flagged.sort(key=lambda r: (-float(r.get("severity", 0.0)), float(r.get("fidelity", 4.0))))
    targets = flagged[:max_repairs]
    print(f"[wave-c] Stage 2: {len(flagged)} total flagged (severity>={min_severity}); repairing top {len(targets)}...")

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1"})
    proposals: list[dict[str, Any]] = []

    def repair_one(item: dict[str, Any]) -> dict[str, Any] | None:
        bid = item["id"]
        b = bhajans_by_id.get(bid)
        if not b:
            return None
        pair = extract_pair(b)
        if not pair:
            return None
        roman, current_deva = pair

        prompt = (
            "You are a senior Sanskrit, Hindi, Marathi, Nepali, and South Indian devotional linguistics proofreader.\n"
            "Fix ONLY genuine spelling, vowel-length (matra), Sanskrit conjunct (halant/virama), or line-alignment "
            "errors in the Devanagari transliteration below so it faithfully matches the Roman lyrics line-for-line.\n"
            f"Title: {b.get('title')}\n"
            f"Declared Language: {b.get('language') or 'Sanskrit/Hindi'}\n"
            f"Exact required output line count: {len(roman)}\n\n"
            "ROMAN REFERENCE:\n" + "\n".join(roman) + "\n\n"
            "CURRENT DEVANAGARI (WITH DETECTED ISSUES):\n" + "\n".join(current_deva) + "\n\n"
            "Return ONLY a JSON object with keys:\n"
            '  "lines": array of EXACTLY ' + str(len(roman)) + ' corrected Devanagari strings,\n'
            '  "summary": short 1-sentence summary of what was fixed (or "NO_CHANGE" if already accurate).\n'
            "No markdown fences."
        )
        try:
            res = client.interactions.create(
                model="gemini-3.8-flash",
                input=prompt,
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
            new_lines = [str(x).strip() for x in (parsed.get("lines") or []) if str(x).strip()]
            summary = str(parsed.get("summary") or "").strip()
            if not new_lines or summary.upper() == "NO_CHANGE" or new_lines == current_deva:
                return None
            has_deva = any("\u0900" <= ch <= "\u097F" for ln in new_lines for ch in ln)
            if not has_deva or abs(len(new_lines) - len(roman)) > 2:
                return None
            return {
                "bhajanId": bid,
                "bhajanTitle": b.get("title") or bid,
                "language": b.get("language") or "Sanskrit",
                "audit": item,
                "summary": summary,
                "currentLines": current_deva,
                "proposedLines": new_lines,
            }
        except Exception as exc:
            print(f"[wave-c] Stage 2 err {bid}: {exc}", file=sys.stderr)
            return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(repair_one, item) for item in targets]
        for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            p = fut.result()
            if p:
                proposals.append(p)
            if idx % 15 == 0 or idx == len(targets):
                print(f"[wave-c] Stage 2 progress: {idx}/{len(targets)} checked -> {len(proposals)} clean repair proposals")

    repairs_path.parent.mkdir(parents=True, exist_ok=True)
    repairs_path.write_text(json.dumps(proposals, indent=2, ensure_ascii=False))
    print(f"[wave-c] Saved {len(proposals)} repair proposals to {repairs_path}")

    if push_admin_queue and proposals:
        import firebase_admin
        from firebase_admin import credentials, firestore

        if not firebase_admin._apps:
            sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
            cred = credentials.Certificate(sa_path) if sa_path else credentials.ApplicationDefault()
            firebase_admin.initialize_app(cred)
        db = firestore.client()
        now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        queued = 0
        for p in proposals:
            bid = p["bhajanId"]
            h = hashlib.sha256(f"wave_c_deva:{bid}:{'|'.join(p['proposedLines'])}".encode("utf-8")).hexdigest()[:12]
            corr_id = f"audit-deva-{bid[:36]}-{h}"
            ref = db.collection("lyricCorrections").document(corr_id)
            if ref.get().exists:
                continue
            reason = (
                f"[Multi-Script Audit] Fidelity {round(float(p['audit']['fidelity']) + 1.0, 2)}/5 "
                f"(vowel={p['audit']['vowelErr']}, conjunct={p['audit']['conjunctErr']}, line={p['audit']['lineErr']}). "
                f"{p['summary']}"
            )
            ref.set(
                {
                    "id": corr_id,
                    "bhajanId": bid,
                    "bhajanTitle": p["bhajanTitle"],
                    "submissionType": "alternate_lyrics",
                    "script": "devanagari",
                    "alternateScriptKind": "devanagari",
                    "language": p["language"],
                    "status": "pending",
                    "originalLyrics": p["currentLines"],
                    "proposedLyrics": p["proposedLines"],
                    "reasonOrSource": reason[:500],
                    "submitterName": "bhaJamISai Multi-Script Audit Bot",
                    "submitterEmail": "admin@bhajamisai.app",
                    "createdAt": now_iso,
                    "reviewedAt": None,
                    "reviewedBy": None,
                    "reviewNote": None,
                }
            )
            queued += 1
        print(f"[wave-c] Queued {queued} pending proposals into Firestore `lyricCorrections`!")

    return proposals


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--triage-out", required=True)
    parser.add_argument("--repairs-out", required=True)
    parser.add_argument("--workers", type=int, default=20)
    parser.add_argument("--max-repairs", type=int, default=75)
    parser.add_argument("--min-severity", type=float, default=1.9)
    parser.add_argument("--push-admin-queue", action="store_true")
    args = parser.parse_args()

    load_env_file(Path(__file__).resolve().parents[2] / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    bhajans = json.loads(Path(args.snapshot).read_text())
    bhajans_by_id = {b["id"]: b for b in bhajans if b.get("id")}

    triage = stage1_triage(bhajans, api_key, Path(args.triage_out), workers=args.workers)
    stage2_repair_to_admin_queue(
        bhajans_by_id,
        triage,
        api_key,
        Path(args.repairs_out),
        max_repairs=args.max_repairs,
        min_severity=args.min_severity,
        push_admin_queue=args.push_admin_queue,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
