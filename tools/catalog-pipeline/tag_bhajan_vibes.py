"""Wave A: Curate 259-raga Indian classical musicology lookup + run `gemini-decision-1`
(Decisions API, US$0.10/1M input, $0 output) across all bhajans to assign:
  - moodTags: ('peaceful' | 'soul-stirring' | 'devotional' | 'joyful' | 'energetic' | 'meditative' | 'majestic' | 'auspicious')[]
  - timeOfDay: 'dawn' | 'morning' | 'afternoon' | 'evening' | 'night' | 'anytime'
  - difficultyLevel: 'Beginner' | 'Intermediate' | 'Advanced'
  - difficultyScore: float (1.0 - 5.0)

Usage:
  python tools/catalog-pipeline/tag_bhajan_vibes.py \
    --snapshot /path/to/catalog_snapshot.json \
    --raga-out packages/shared/src/raga-musicology-data.json \
    --results-out /path/to/wave_a_results.jsonl \
    --apply-firestore
"""

from __future__ import annotations

import argparse
import collections
import concurrent.futures
import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any


VALID_MOODS = (
    "peaceful",
    "soul-stirring",
    "devotional",
    "joyful",
    "energetic",
    "meditative",
    "majestic",
    "auspicious",
)
VALID_TIMES = ("dawn", "morning", "afternoon", "evening", "night", "anytime")


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def normalize_raga_key(raw: str) -> str:
    s = str(raw or "").strip().lower()
    s = re.sub(r"^[~\s]+", "", s)
    s = re.sub(r"\([^)]*\)", lambda m: " " + m.group(0)[1:-1] + " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def curate_raga_musicology(
    unique_ragas: list[str],
    api_key: str,
    out_path: Path,
) -> dict[str, dict[str, Any]]:
    """Curate traditional Hindustani/Carnatic Rasa (mood), Prahar (time of day), and complexity for all catalog ragas."""
    if out_path.exists():
        existing = json.loads(out_path.read_text())
        if len(existing) >= len(unique_ragas) - 5:
            print(f"[wave-a] Reusing existing raga table ({len(existing)} entries) at {out_path}")
            return existing

    from google import genai

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1"})
    table: dict[str, dict[str, Any]] = {}
    chunk_size = 70

    for i in range(0, len(unique_ragas), chunk_size):
        chunk = unique_ragas[i : i + chunk_size]
        prompt = (
            "You are an expert in Hindustani and Carnatic classical musicology (Raga Rasa & Prahar theory).\n"
            "For each raga label below (from a Sai bhajan catalog), output a JSON object mapping the EXACT input string "
            "to an object with these exact keys:\n"
            '  "prahar": one of "dawn", "morning", "afternoon", "evening", "night", "anytime"\n'
            '  "rasas": array of 1 to 3 strings from ["peaceful", "soul-stirring", "devotional", "joyful", "energetic", "meditative", "majestic", "auspicious"]\n'
            '  "tradition": one of "Hindustani", "Carnatic", "Both", "Western/Folk"\n'
            '  "complexity": integer 1 (very simple/pentatonic/major) to 5 (vakra/heavy gamakas/microtonal)\n'
            '  "note": concise 4-10 word classical vibe summary (e.g., "Serene dawn raga evoking quiet surrender")\n\n'
            "Rules:\n"
            "- Return ONLY valid JSON (no markdown fences, no commentary).\n"
            "- Keep Bhairav/Mayamalavagowla/Ahir Bhairav/Bilawal/Todi/Lalit -> dawn or morning.\n"
            "- Keep Yaman/Kalyani/Puriya Dhanashri/Bhoop/Mohanam/Hamsadhwani/Kedar/Pahadi/Desh -> evening.\n"
            "- Keep Darbari/Malkauns/Hindolam/Bageshri/Shivaranjani/Sohini/Kanada -> night or soul-stirring.\n"
            "- Keep Bhimpalas/Abheri/Brindavan Sarang/Madhyamavati/Pilu/Kapi/Charukeshi -> afternoon or evening/anytime.\n"
            "- Keep Major/Minor/Harmonic Minor/Sindhu Bhairavi/Bhairavi -> anytime.\n\n"
            "Ragas:\n" + json.dumps(chunk, ensure_ascii=False)
        )
        interaction = client.interactions.create(
            model="gemini-3.8-flash",
            input=prompt,
            generation_config={"thinking_level": "low"},
        )
        raw_text = str(getattr(interaction, "output_text", "") or "")
        if not raw_text:
            for step in getattr(interaction, "steps", None) or []:
                if getattr(step, "type", None) == "model_output":
                    for item in getattr(step, "content", None) or []:
                        if getattr(item, "type", None) == "text":
                            raw_text += getattr(item, "text", "") or ""
        raw_text = raw_text.strip()
        raw_text = re.sub(r"^```(?:json)?\s*", "", raw_text)
        raw_text = re.sub(r"\s*```$", "", raw_text)
        parsed = json.loads(raw_text)
        for name in chunk:
            info = parsed.get(name) or {}
            prahar = info.get("prahar") if info.get("prahar") in VALID_TIMES else "anytime"
            rasas = [r for r in (info.get("rasas") or []) if r in VALID_MOODS][:3]
            if not rasas:
                rasas = ["devotional"]
            comp = info.get("complexity", 2)
            try:
                comp = max(1, min(5, int(comp)))
            except Exception:
                comp = 2
            table[name] = {
                "prahar": prahar,
                "rasas": rasas,
                "tradition": str(info.get("tradition") or "Both"),
                "complexity": comp,
                "note": str(info.get("note") or "")[:90],
            }
        print(f"[wave-a] Curated ragas {i + 1}..{min(i + chunk_size, len(unique_ragas))} / {len(unique_ragas)}")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(table, indent=2, ensure_ascii=False, sort_keys=True))
    print(f"[wave-a] Saved {len(table)} ragas to {out_path}")
    return table


DECISION_QUESTIONS = {
    "difficulty": {
        "type": "score",
        "instructions": (
            "Rate vocal singing difficulty for an average devotee/community singer based on Sanskrit/regional compound "
            "word complexity, phrasing length, classical raga intricacy, tempo/beat demands, and vocal range."
        ),
        "criteria": [
            "1 - Very easy: simple repetitive namavali, short easy words, ideal for children/beginners",
            "2 - Easy: accessible melody and straightforward lyrics, comfortable for most singers",
            "3 - Intermediate: moderate Sanskrit/poetic phrases, classic raga phrasing or faster cadence",
            "4 - Challenging: dense Sanskrit compounds, ornate classical raga bends, or rapid/complex beat",
            "5 - Advanced: concert-grade classical raga movement, very intricate diction, wide vocal range",
        ],
    },
    "primary_mood": {
        "type": "choice",
        "instructions": "Select the single best devotional mood/vibe of this bhajan.",
        "criteria": {
            "peaceful": "Calm, gentle, soothing, serene contemplation",
            "soul-stirring": "Deeply emotional, yearning, poignant surrender, tear-jerking bhakti",
            "devotional": "Classic heartfelt praise and reverence",
            "joyful": "Warm, uplifting, auspicious, celebratory devotion",
            "energetic": "Rhythmic, vigorous, fast-paced, clapping/rousing chorus energy",
            "meditative": "Chant-like, mantra/namavali, inward stillness, Om/Soham focus",
            "majestic": "Grand, powerful stotra-like cosmic praise (Shiva/Devi/Rama grandeur)",
        },
    },
    "morning_vibe": {
        "type": "noul",
        "instructions": "Is this bhajan especially well-suited for dawn/morning singing (awakening, suprabhatam, dawn ragas, serene fresh start)?",
    },
    "evening_vibe": {
        "type": "noul",
        "instructions": "Is this bhajan especially well-suited for dusk/evening/night satsang (sandhya, arati, deep contemplative evening ragas)?",
    },
    "soul_stirring": {
        "type": "noul",
        "instructions": "Does this bhajan evoke a deeply emotional, yearning, or soul-stirring devotional feeling?",
    },
    "beginner_friendly": {
        "type": "noul",
        "instructions": "Is this bhajan easy and friendly for beginners or young Bal Vikas / SSE children to lead?",
    },
    "high_energy": {
        "type": "noul",
        "instructions": "Is this a lively, energetic, clapping or fast-paced celebratory bhajan?",
    },
}


def build_bhajan_decision_input(b: dict[str, Any], raga_info: dict[str, Any] | None) -> str:
    raga_obj = b.get("raga")
    raga_name = (raga_obj.get("name") if isinstance(raga_obj, dict) else raga_obj) or b.get("ragaName") or ""
    lyrics_lines: list[str] = []
    for lset in b.get("lyricsSets") or []:
        if isinstance(lset, dict) and lset.get("script") == "roman" and lset.get("lines"):
            lyrics_lines = [str(x).strip() for x in lset["lines"] if str(x).strip()][:14]
            break
    if not lyrics_lines:
        for lset in b.get("lyricsSets") or []:
            if isinstance(lset, dict) and lset.get("lines"):
                lyrics_lines = [str(x).strip() for x in lset["lines"] if str(x).strip()][:10]
                break

    parts = [f"Title: {b.get('title') or ''}"]
    if b.get("deity"):
        parts.append(f"Deity: {b['deity']}")
    if b.get("language"):
        parts.append(f"Language: {b['language']}")
    if raga_name:
        r_extra = f" (classical prahar={raga_info['prahar']}, rasas={','.join(raga_info['rasas'])}, complexity={raga_info['complexity']}/5)" if raga_info else ""
        parts.append(f"Raga: {raga_name}{r_extra}")
    if b.get("beat"):
        parts.append(f"Beat: {b['beat']}")
    if b.get("tempo"):
        parts.append(f"Tempo: {b['tempo']}")
    if b.get("level"):
        parts.append(f"Existing Level Hint: {b['level']}")
    if b.get("meaning"):
        parts.append(f"Meaning: {str(b['meaning'])[:220]}")
    if lyrics_lines:
        parts.append("Lyrics:\n" + "\n".join(lyrics_lines))
    return "\n".join(parts)


def blend_tags(
    raw_answers: dict[str, Any],
    raga_info: dict[str, Any] | None,
    tempo: str,
) -> dict[str, Any]:
    # 1. Difficulty score (blend Decisions score 75% + raga complexity 25% when known)
    ai_diff = float(raw_answers.get("difficulty_score") or 2.5)
    if raga_info and isinstance(raga_info.get("complexity"), (int, float)):
        blended = round(0.75 * ai_diff + 0.25 * float(raga_info["complexity"]), 2)
    else:
        blended = round(ai_diff, 2)
    if raw_answers.get("beginner_friendly", 0.0) >= 0.72 and blended <= 2.6:
        blended = min(blended, 2.2)

    if blended < 2.35:
        diff_level = "Beginner"
    elif blended < 3.45:
        diff_level = "Intermediate"
    else:
        diff_level = "Advanced"

    # 2. Time of Day (Prahar) — prioritize established raga musicology when specific!
    raga_prahar = raga_info["prahar"] if raga_info else "anytime"
    morning_p = float(raw_answers.get("morning_vibe") or 0.0)
    evening_p = float(raw_answers.get("evening_vibe") or 0.0)
    if raga_prahar in ("dawn", "morning", "afternoon", "evening", "night"):
        time_of_day = raga_prahar
    elif morning_p >= 0.65 and morning_p > evening_p + 0.15:
        time_of_day = "morning"
    elif evening_p >= 0.65 and evening_p > morning_p + 0.15:
        time_of_day = "evening"
    else:
        time_of_day = "anytime"

    # 3. Mood Tags (up to 3 clean tags combining primary_mood, raga rasas, and calibrated noul flags)
    moods: list[str] = []

    def add_mood(m: str) -> None:
        if m in VALID_MOODS and m not in moods:
            moods.append(m)

    primary = str(raw_answers.get("primary_mood") or "").strip().lower()
    add_mood(primary)
    if float(raw_answers.get("soul_stirring") or 0.0) >= 0.68:
        add_mood("soul-stirring")
    if float(raw_answers.get("high_energy") or 0.0) >= 0.68 or "fast" in (tempo or "").lower():
        add_mood("energetic")
    if raga_info:
        for r in raga_info.get("rasas") or []:
            if len(moods) < 3:
                add_mood(r)
    if not moods:
        moods.append("devotional")

    return {
        "moodTags": moods[:3],
        "timeOfDay": time_of_day,
        "difficultyLevel": diff_level,
        "difficultyScore": blended,
        "beginnerFriendly": bool(diff_level == "Beginner" or float(raw_answers.get("beginner_friendly") or 0.0) >= 0.72),
    }


def run_decisions_pass(
    bhajans: list[dict[str, Any]],
    raga_table: dict[str, dict[str, Any]],
    api_key: str,
    results_path: Path,
    *,
    workers: int = 12,
    limit: int = 0,
) -> dict[str, dict[str, Any]]:
    from google import genai

    results_path.parent.mkdir(parents=True, exist_ok=True)
    done: dict[str, dict[str, Any]] = {}
    if results_path.exists():
        for line in results_path.read_text().splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
                if rec.get("id"):
                    done[rec["id"]] = rec
            except Exception:
                continue

    norm_raga_map = {normalize_raga_key(k): v for k, v in raga_table.items()}
    todo = [b for b in bhajans if b.get("id") and b["id"] not in done]
    if limit > 0:
        todo = todo[:limit]

    print(f"[wave-a] Decisions pass: {len(done)} already done, {len(todo)} remaining (workers={workers})")
    if not todo:
        return done

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta", "timeout": 25000})

    def score_one(b: dict[str, Any]) -> dict[str, Any]:
        bid = b["id"]
        raga_obj = b.get("raga")
        raga_name = (raga_obj.get("name") if isinstance(raga_obj, dict) else raga_obj) or b.get("ragaName") or ""
        raga_info = raga_table.get(str(raga_name).strip()) or norm_raga_map.get(normalize_raga_key(str(raga_name)))
        text_in = build_bhajan_decision_input(b, raga_info)

        last_err = None
        for attempt in range(4):
            try:
                res = client.decisions.create(
                    model="gemini-decision-1",
                    input=text_in,
                    questions=DECISION_QUESTIONS,
                )
                ans = res.answers
                raw = {
                    "difficulty_score": round(float(getattr(ans["difficulty"], "score", 1.5) or 1.5) + 1.0, 3),
                    "primary_mood": str(getattr(ans["primary_mood"], "choice", "devotional") or "devotional"),
                    "morning_vibe": round(float(getattr(ans["morning_vibe"], "noul", 0.0) or 0.0), 3),
                    "evening_vibe": round(float(getattr(ans["evening_vibe"], "noul", 0.0) or 0.0), 3),
                    "soul_stirring": round(float(getattr(ans["soul_stirring"], "noul", 0.0) or 0.0), 3),
                    "beginner_friendly": round(float(getattr(ans["beginner_friendly"], "noul", 0.0) or 0.0), 3),
                    "high_energy": round(float(getattr(ans["high_energy"], "noul", 0.0) or 0.0), 3),
                }
                blended = blend_tags(raw, raga_info, str(b.get("tempo") or ""))
                return {"id": bid, **blended, "raw": raw}
            except Exception as exc:
                last_err = exc
                if attempt < 3:
                    time.sleep(0.8 * (2**attempt))
        raise RuntimeError(f"Failed scoring {bid}: {last_err}")

    written = 0
    failed = 0
    started = time.time()
    with results_path.open("a", encoding="utf-8") as fh:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            futs = [pool.submit(score_one, b) for b in todo]
            for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                try:
                    rec = fut.result()
                    done[rec["id"]] = rec
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    written += 1
                    if written % 25 == 0 or idx == len(todo):
                        fh.flush()
                        elapsed = time.time() - started
                        rate = written / max(0.1, elapsed)
                        print(f"[wave-a] Progress: {len(done)}/{len(bhajans)} (+{written}, {failed} fail, {rate:.1f}/s)")
                except Exception as exc:
                    failed += 1
                    print(f"[wave-a] ERROR: {exc}", file=sys.stderr)

    return done


def apply_to_firestore(results: dict[str, dict[str, Any]]) -> int:
    import firebase_admin
    from firebase_admin import credentials, firestore

    if not firebase_admin._apps:
        sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        cred = credentials.Certificate(sa_path) if sa_path else credentials.ApplicationDefault()
        firebase_admin.initialize_app(cred)
    db = firestore.client()

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    batch = db.batch()
    count = 0
    for bid, rec in results.items():
        ref = db.collection("bhajans").document(bid)
        batch.set(
            ref,
            {
                "moodTags": rec["moodTags"],
                "timeOfDay": rec["timeOfDay"],
                "difficultyLevel": rec["difficultyLevel"],
                "difficultyScore": rec["difficultyScore"],
                "vibeTaggedAt": now_iso,
            },
            merge=True,
        )
        count += 1
        if count % 400 == 0:
            batch.commit()
            batch = db.batch()
            print(f"[wave-a] Committed {count}/{len(results)} Firestore docs...")
    if count % 400 != 0:
        batch.commit()
    print(f"[wave-a] Firestore update complete: {count} bhajans tagged.")
    return count


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--raga-out", required=True)
    parser.add_argument("--results-out", required=True)
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--apply-firestore", action="store_true")
    args = parser.parse_args()

    load_env_file(Path(__file__).resolve().parents[2] / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not found in env or apps/web/.env.local")

    bhajans = json.loads(Path(args.snapshot).read_text())
    raga_counts = collections.Counter()
    for b in bhajans:
        r = b.get("raga")
        name = (r.get("name") if isinstance(r, dict) else r) or b.get("ragaName") or ""
        name = str(name).strip()
        if name and "pending sai rhythms" not in name.lower():
            raga_counts[name] += 1

    unique_ragas = [name for name, _ in raga_counts.most_common()]
    raga_table = curate_raga_musicology(unique_ragas, api_key, Path(args.raga_out))
    results = run_decisions_pass(
        bhajans,
        raga_table,
        api_key,
        Path(args.results_out),
        workers=args.workers,
        limit=args.limit,
    )
    if args.apply_firestore and results:
        apply_to_firestore(results)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
