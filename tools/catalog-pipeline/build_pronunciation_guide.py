"""Wave D: Build curated Sanskrit/Indic devotional pronunciation dictionary (`pronunciation-dict.json`)
and pre-generate slow audio pronunciation clips via `gemini-3.8-flash-lite-tts` -> GCS `pronounce-audio/`.

Usage:
  python tools/catalog-pipeline/build_pronunciation_guide.py \
    --snapshot /path/to/catalog_snapshot.json \
    --dict-out apps/web/public/data/pronunciation-dict.json \
    --max-words 420 \
    --max-tts 220 \
    --upload-gcs
"""

from __future__ import annotations

import argparse
import base64
import collections
import concurrent.futures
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


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


COMMON_ENGLISH_SKIP = {
    "the", "and", "you", "your", "for", "with", "that", "this", "from", "have", "will",
    "love", "lord", "heart", "soul", "light", "peace", "truth", "mother", "father",
    "brother", "sister", "world", "earth", "heaven", "sweet", "sing", "praise", "name",
    "holy", "divine", "grace", "bliss", "eternal", "forever", "always", "every", "never",
    "there", "where", "their", "through", "within", "without", "before", "after", "above",
    "below", "under", "again", "around", "about", "being", "bring", "comes", "could",
    "would", "should", "shall", "might", "blessed", "golden", "sacred", "spirit", "glory",
    "mercy", "ocean", "river", "flower", "lotus", "silent", "still", "shine", "shining",
    "chorus", "repeat", "verse", "stanza", "meaning", "english", "sanskrit", "hindi",
}

HARD_CLUSTER_RE = re.compile(
    r"(?:ksh|gny|jny|dhy|shr|shw|sw|st|str|tr|dr|pr|kr|br|gr|bh|dh|gh|kh|th|ph|chh|ndh|mbh|rth|rsh|shn|shm|jn|gn|aa|ee|oo|ai|au)",
    re.I,
)


def extract_tricky_words(bhajans: list[dict[str, Any]], max_words: int = 420) -> list[tuple[str, int]]:
    counts: collections.Counter[str] = collections.Counter()
    display_form: dict[str, collections.Counter[str]] = collections.defaultdict(collections.Counter)

    for b in bhajans:
        for lset in b.get("lyricsSets") or []:
            if not isinstance(lset, dict) or lset.get("script") != "roman":
                continue
            for line in lset.get("lines") or []:
                for raw_tok in re.findall(r"[A-Za-z][A-Za-z'-]{5,24}", str(line)):
                    tok = raw_tok.strip("'-")
                    low = tok.lower()
                    if len(low) < 7 or low in COMMON_ENGLISH_SKIP:
                        continue
                    # Prioritize Sanskrit/Indic devotional words with tricky clusters or long length
                    cluster_hits = len(HARD_CLUSTER_RE.findall(low))
                    if len(low) >= 8 or cluster_hits >= 2:
                        counts[low] += 1
                        display_form[low][tok] += 1

    # Score = frequency * linguistic difficulty weight (so super-common hard Sanskrit words come first)
    scored: list[tuple[float, str, int]] = []
    for low, freq in counts.items():
        if freq < 4:
            continue
        clusters = len(HARD_CLUSTER_RE.findall(low))
        weight = 1.0 + 0.35 * min(5, clusters) + (0.45 if len(low) >= 10 else 0.0)
        scored.append((freq * weight, low, freq))

    scored.sort(key=lambda x: -x[0])
    out: list[tuple[str, int]] = []
    for _, low, freq in scored[:max_words]:
        best_disp = display_form[low].most_common(1)[0][0]
        out.append((best_disp, freq))
    return out


def build_dictionary(
    words: list[tuple[str, int]],
    api_key: str,
    dict_path: Path,
) -> dict[str, dict[str, Any]]:
    existing: dict[str, dict[str, Any]] = {}
    if dict_path.exists():
        try:
            existing = json.loads(dict_path.read_text())
        except Exception:
            existing = {}

    todo = [(w, freq) for w, freq in words if w.lower() not in existing]
    print(f"[wave-d] Dictionary: {len(existing)} existing, {len(todo)} remaining")
    if not todo:
        return existing

    from google import genai
    client = genai.Client(api_key=api_key, http_options={"api_version": "v1"})

    chunk_size = 55
    for i in range(0, len(todo), chunk_size):
        chunk = [w for w, _ in todo[i : i + chunk_size]]
        prompt = (
            "You are a Sanskrit & Indian devotional singing pronunciation coach for English-speaking and Bal Vikas/SSE singers.\n"
            "For each Romanized bhajan word below, return a JSON object mapping the LOWERCASE word to:\n"
            '  "syllables": clean hyphenated syllable split with macrons on long vowels (e.g. "A-khi-lān-da"),\n'
            '  "phonetic": easy plain-English pronunciation with CAPS on primary stress (e.g. "ah-khi-LAAN-dah"),\n'
            '  "tip": ultra-brief 4-9 word coaching cue (e.g. "Hold long ā; soft dental d") or "" if obvious.\n'
            "Skip any plain English words (if any slipped in) by omitting them.\n"
            "Return ONLY valid JSON (no markdown fences).\n\n"
            "Words:\n" + json.dumps(chunk, ensure_ascii=False)
        )
        try:
            res = client.interactions.create(
                model="gemini-3.8-flash",
                input=prompt,
                generation_config={"thinking_level": "low"},
            )
            txt = str(getattr(res, "output_text", "") or "")
            if not txt:
                for step in getattr(res, "steps", None) or []:
                    if getattr(step, "type", None) == "model_output":
                        for item in getattr(step, "content", None) or []:
                            if getattr(item, "type", None) == "text":
                                txt += getattr(item, "text", "") or ""
            txt = re.sub(r"^```(?:json)?\s*", "", txt.strip())
            txt = re.sub(r"\s*```$", "", txt)
            parsed = json.loads(txt)
            for k, val in parsed.items():
                low = str(k).strip().lower()
                if not low or not isinstance(val, dict):
                    continue
                syl = str(val.get("syllables") or "").strip()
                pho = str(val.get("phonetic") or "").strip()
                tip = str(val.get("tip") or "").strip()
                if syl and pho:
                    existing[low] = {
                        "syllables": syl[:48],
                        "phonetic": pho[:64],
                        "tip": tip[:72],
                    }
            print(f"[wave-d] Dictionary batch {i + 1}..{min(i + chunk_size, len(todo))}/{len(todo)} -> {len(existing)} total")
        except Exception as exc:
            print(f"[wave-d] Dictionary batch err: {exc}", file=sys.stderr)

    dict_path.parent.mkdir(parents=True, exist_ok=True)
    dict_path.write_text(json.dumps(existing, indent=2, ensure_ascii=False, sort_keys=True))
    return existing


def extract_audio_bytes(interaction) -> tuple[bytes, str] | None:
    for step in getattr(interaction, "steps", None) or []:
        if getattr(step, "type", None) == "model_output":
            for item in getattr(step, "content", None) or []:
                if getattr(item, "type", None) == "audio" and getattr(item, "data", None):
                    raw = item.data
                    b = raw if isinstance(raw, bytes) else base64.b64decode(raw)
                    return b, str(getattr(item, "mime_type", None) or "audio/wav")
    return None


def generate_tts_clips(
    words_ordered: list[str],
    dictionary: dict[str, dict[str, Any]],
    api_key: str,
    dict_path: Path,
    *,
    max_tts: int = 220,
    upload_gcs: bool = True,
    workers: int = 6,
) -> int:
    has_ffmpeg = bool(shutil.which("ffmpeg"))
    print(f"[wave-d] TTS generation: up to {max_tts} clips (ffmpeg={has_ffmpeg}, upload_gcs={upload_gcs})")

    bucket = None
    if upload_gcs:
        import firebase_admin
        from firebase_admin import credentials, storage
        if not firebase_admin._apps:
            sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
            cred = credentials.Certificate(sa_path) if sa_path else credentials.ApplicationDefault()
            firebase_admin.initialize_app(cred, {"storageBucket": "saibhajanverse.firebasestorage.app"})
        bucket = storage.bucket()

    from google import genai
    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})

    targets = [w.lower() for w in words_ordered if w.lower() in dictionary][:max_tts]
    generated = 0

    def process_word(low: str) -> tuple[str, str | None]:
        entry = dictionary[low]
        slug = re.sub(r"[^a-z0-9]+", "-", low).strip("-")
        if not slug:
            return low, None
        ext = "mp3" if has_ffmpeg else "wav"
        ctype = "audio/mpeg" if has_ffmpeg else "audio/wav"
        blob_path = f"pronounce-audio/{slug}.{ext}"
        public_url = f"https://storage.googleapis.com/saibhajanverse.firebasestorage.app/{blob_path}"

        if entry.get("audioUrl"):
            return low, entry["audioUrl"]
        if bucket is not None and bucket.blob(blob_path).exists():
            return low, public_url

        syl = entry.get("syllables") or low
        prompt = f"Pronounce this single Sanskrit devotional word slowly and clearly: {syl}"
        for attempt in range(3):
            try:
                res = client.interactions.create(
                    model="gemini-3.8-flash-lite-tts",
                    input=prompt,
                    response_modalities=["audio"],
                    generation_config={"speech_config": [{"voice": "Kore", "language": "en-IN"}]},
                )
                extracted = extract_audio_bytes(res)
                if not extracted:
                    raise RuntimeError("No audio output")
                audio_bytes, _ = extracted
                payload = audio_bytes
                if has_ffmpeg:
                    with tempfile.TemporaryDirectory() as td:
                        wpath = Path(td) / "in.wav"
                        mpath = Path(td) / "out.mp3"
                        wpath.write_bytes(audio_bytes)
                        subprocess.run(
                            ["ffmpeg", "-y", "-i", str(wpath), "-b:a", "48k", "-ar", "24000", "-ac", "1", str(mpath)],
                            check=True,
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                        )
                        payload = mpath.read_bytes()
                if bucket is not None:
                    blob = bucket.blob(blob_path)
                    blob.cache_control = "public, max-age=31536000, immutable"
                    blob.upload_from_string(payload, content_type=ctype)
                    blob.make_public()
                return low, public_url
            except Exception as exc:
                if attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                else:
                    print(f"[wave-d] TTS fail {low}: {exc}", file=sys.stderr)
        return low, None

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futs = [pool.submit(process_word, w) for w in targets]
        for idx, fut in enumerate(concurrent.futures.as_completed(futs), 1):
            low, url = fut.result()
            if url:
                dictionary[low]["audioUrl"] = url
                generated += 1
            if idx % 25 == 0 or idx == len(targets):
                dict_path.write_text(json.dumps(dictionary, indent=2, ensure_ascii=False, sort_keys=True))
                print(f"[wave-d] TTS progress: {idx}/{len(targets)} ({generated} ready)")

    return generated


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--snapshot", required=True)
    parser.add_argument("--dict-out", required=True)
    parser.add_argument("--max-words", type=int, default=420)
    parser.add_argument("--max-tts", type=int, default=200)
    parser.add_argument("--upload-gcs", action="store_true")
    parser.add_argument("--tts-workers", type=int, default=6)
    args = parser.parse_args()

    load_env_file(Path(__file__).resolve().parents[2] / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    bhajans = json.loads(Path(args.snapshot).read_text())
    tricky = extract_tricky_words(bhajans, max_words=args.max_words)
    print(f"[wave-d] Extracted {len(tricky)} tricky Sanskrit/Indic words (top 10: {[w for w, _ in tricky[:10]]})")

    dict_path = Path(args.dict_out)
    dictionary = build_dictionary(tricky, api_key, dict_path)
    if args.max_tts > 0:
        generate_tts_clips(
            [w for w, _ in tricky],
            dictionary,
            api_key,
            dict_path,
            max_tts=args.max_tts,
            upload_gcs=args.upload_gcs,
            workers=args.tts_workers,
        )
    print(f"[wave-d] Complete: {len(dictionary)} dictionary words saved to {dict_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
