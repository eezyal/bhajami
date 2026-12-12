"""Generate 16 cohesive Occasion Theme Packs (3 coordinated 16:9 canvases each = 48 canvases)
for the bhaJamISai Session Slide Studio.

Model cascade (user-requested):
  1. Primary:  gemini-nano-banana-3 (Nano Banana 3)
  2. Fallback: gemini-nano-banana-2.1 (when rate-limited / 429 / quota exceeded)
  3. Last:     gemini-3-pro-image

Within each Occasion Pack, generates `cover.jpg` first, then passes `cover.jpg` as a
visual style-reference image to `prayer.jpg` and `bhajan.jpg` so all 3 roles share a unified
palette, material, and artistic motifs while preserving an unobstructed lyrics safe-zone.

Usage:
  .venv/bin/python tools/catalog-pipeline/generate_occasion_packs.py [--upload] [--workers 3]
"""

from __future__ import annotations

import argparse
import base64
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

MODELS_CASCADE = [
    "gemini-nano-banana-3",
    "gemini-nano-banana-2.1",
    "gemini-3-pro-image",
]

HARD_QUOTA_LOCK = threading.Lock()
EXHAUSTED_MODELS: set[str] = set()
MODEL_COUNTS_LOCK = threading.Lock()
MODEL_USAGE_COUNTS: dict[str, int] = {}

OCCASION_SPECS: list[tuple[str, str, str]] = [
    # Festival & Special (10)
    (
        "akhanda-bhajan",
        "Akhanda Bhajan",
        "Deep serene midnight sapphire blue silk background with subtle golden glowing diyas, delicate brass temple mandalas and very faint swirling golden musical sparkles strictly tucked near the outer edges and corners, calm dark center safe-zone",
    ),
    (
        "swami-birthday",
        "Swami's Birthday (Nov 23)",
        "Rich royal velvet purple background inspired by Prashanthi Sai Kulwant Hall festival decor, delicate champagne-gold arched filigree, fragrant white jasmine garlands and hanging temple bells strictly framing the outer borders",
    ),
    (
        "maha-shivaratri",
        "Maha Shivaratri",
        "Mystical cosmic lunar indigo and deep charcoal slate night mist, delicate silver-white crescent moon shimmer and subtle sacred vibhuti silver lotus motifs strictly in the far corners",
    ),
    (
        "guru-poornima",
        "Guru Poornima",
        "Deep peaceful midnight indigo velvet sky with a luminous soft pearl-gold full-moon atmospheric glow gently illuminating faint lotus petal silhouettes along the very bottom outer perimeter",
    ),
    (
        "navaratri-devi",
        "Navaratri / Devi",
        "Regal warm cream-ivory inner recessed sanctuary framed strictly along the far outer perimeter by deep vermilion-maroon Banarasi silk and antique brass lotus temple borders",
    ),
    (
        "ganesh-chaturthi",
        "Ganesh Chaturthi",
        "Warm auspicious sandalwood cream-ivory canvas decorated with subtle marigold flower garlands, crimson kumkum dots and golden temple arch motifs tucked gently along the far top and outer corners",
    ),
    (
        "rama-navami",
        "Sri Rama Navami",
        "Sunlit Ayodhya pale warm amber-cream handmade parchment canvas with delicate painted antique-gold lotus vines and subtle bow-arrow corner filigree confined strictly to the outer perimeter",
    ),
    (
        "krishna-janmashtami",
        "Sri Krishna Janmashtami",
        "Rich midnight peacock-teal and sapphire blue velvet gradient with subtle iridescent gold peacock-feather accents and soft tiny flute-and-lotus corner flourishes along the far edges",
    ),
    (
        "christmas-sarva-dharma",
        "Christmas / Sarva Dharma",
        "Velvety deep evergreen and midnight-blue winter night canvas with soft warm golden candlelight bokeh, delicate subtle golden evergreen pine boughs and faint starlight shimmer along the far outer borders",
    ),
    (
        "easwaramma-day",
        "Easwaramma Day / Mother's Day",
        "Delicate rosewater blush and warm pearl ivory silk watercolor wash with fragrant white mogra jasmine and soft pink lotus blossoms tucked gently in the far corners",
    ),
    # Regular & Time-of-Day (6)
    (
        "dawn-suprabhatham",
        "Dawn Suprabhatham",
        "Luminous peaceful Prasanthi dawn watercolor gradient transitioning from warm pale cream center to soft sunrise saffron-orange and lotus waves along the very bottom and far outer edges",
    ),
    (
        "periwinkle-blossom",
        "Periwinkle Blossom Satsang",
        "Soft airy periwinkle-lavender and pale sky-cream watercolor wash with delicate pastel white cherry blossoms and subtle spring foliage tucked strictly along the far top and bottom corners",
    ),
    (
        "afternoon-sandalwood",
        "Afternoon Sandalwood",
        "Warm handmade sandalwood ivory parchment paper texture with extremely delicate vintage sepia-gold lotus corner flourishes along the outer 8% perimeter",
    ),
    (
        "evening-satsang",
        "Evening Sanctuary Satsang",
        "Calm twilight slate-indigo velvet background with a gentle warm amber oil-lamp glow rising softly from the far bottom edge and delicate hairline gold corner borders",
    ),
    (
        "midnight-plum-silk",
        "Midnight Plum Silk (Overnight)",
        "Deep serene midnight plum and dark magenta flowing silk background with whisper-soft floating antique gold dust particles along the outer edges",
    ),
    (
        "emerald-sanctuary",
        "Emerald Tulsi Sanctuary",
        "Pale serene eucalyptus sage-cream and soft alabaster linen watercolor canvas with delicate tulsi leaf and lotus ink motifs strictly in the far corners",
    ),
]


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def extract_image_bytes(interaction) -> bytes | None:
    direct = getattr(interaction, "output_image", None)
    if direct is not None:
        data = getattr(direct, "data", direct)
        if isinstance(data, bytes):
            return data
        if isinstance(data, str) and data:
            return base64.b64decode(data)
    for step in getattr(interaction, "steps", None) or []:
        if getattr(step, "type", None) == "model_output":
            for item in getattr(step, "content", None) or []:
                if getattr(item, "type", None) == "image" and getattr(item, "data", None):
                    data = item.data
                    if isinstance(data, bytes):
                        return data
                    if isinstance(data, str):
                        return base64.b64decode(data)
    return None


def is_rate_or_quota_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        tok in msg
        for tok in (
            "429",
            "resource_exhausted",
            "rate limit",
            "quota",
            "too many requests",
            "exceeded",
            "overloaded",
            "503",
        )
    )


def build_role_prompt(pack_desc: str, role: str) -> str:
    no_text_guard = (
        "Strictly ZERO text, ZERO letters, ZERO words, ZERO numbers, ZERO Om glyphs, "
        "ZERO watermarks, ZERO human faces or silhouettes."
    )
    if role == "cover":
        return (
            f"Design a graceful 16:9 widescreen ceremonial presentation cover slide background: {pack_desc}. "
            "Push ornate borders, garlands, diyas, or arches strictly into the outer 15% perimeter so the middle-left and center stay clean, smooth, and atmospheric for title typography overlay, while the bottom-right has open breathing room for a translucent portrait. "
            f"{no_text_guard}"
        )
    if role == "prayer":
        return (
            f"Match the exact color palette, surface texture, and devotional art direction of the reference image to create a 16:9 widescreen prayer & Om slide background: {pack_desc}. "
            "Give the center a calm, softly glowing radial aura for serene prayer verses, keeping all decorative elements ultra-subtle and restricted to the outer 12% edges. "
            f"{no_text_guard}"
        )
    return (
        f"Match the exact color palette, surface texture, and artistic style of the reference image to create a 16:9 widescreen bhajan lyrics projection background: {pack_desc}. "
        "Make the entire center 84% completely smooth, clean, uniform, and high-contrast so projected multi-line devotional lyrics are effortlessly legible from the back of a hall. Keep all decorative flourishes very faint and confined strictly to the outer 8% perimeter. "
        f"{no_text_guard}"
    )


def convert_to_jpg(raw_bytes: bytes, out_jpg: Path) -> None:
    tmp_path = out_jpg.with_suffix(".tmp_img")
    tmp_path.write_bytes(raw_bytes)
    try:
        subprocess.run(
            ["sips", "-s", "format", "jpeg", "-s", "formatOptions", "86", str(tmp_path), "--out", str(out_jpg)],
            check=True,
            capture_output=True,
        )
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


def is_spend_cap_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return "monthly spending cap" in msg or "spend cap" in msg


def generate_one(client, inp, out_jpg: Path, label: str) -> str:
    for model_name in MODELS_CASCADE:
        with HARD_QUOTA_LOCK:
            if model_name in EXHAUSTED_MODELS:
                continue
        for attempt in range(2):
            try:
                res = client.interactions.create(
                    model=model_name,
                    input=inp,
                    response_format={
                        "type": "image",
                        "mime_type": "image/jpeg",
                        "aspect_ratio": "16:9",
                        "image_size": "1K",
                    },
                    generation_config={"thinking_level": "minimal"},
                )
                img_bytes = extract_image_bytes(res)
                if not img_bytes:
                    raise RuntimeError("No image returned")
                convert_to_jpg(img_bytes, out_jpg)
                with MODEL_COUNTS_LOCK:
                    MODEL_USAGE_COUNTS[model_name] = MODEL_USAGE_COUNTS.get(model_name, 0) + 1
                print(f"[{label}] model={model_name} size={out_jpg.stat().st_size // 1024}KB")
                return model_name
            except Exception as exc:
                msg = str(exc)
                if is_spend_cap_error(exc):
                    raise RuntimeError(f"AI Studio spend cap reached: {msg[:180]}") from exc
                if is_rate_or_quota_error(exc):
                    if "daily" in msg.lower() or "per day" in msg.lower() or "quota exceeded" in msg.lower():
                        with HARD_QUOTA_LOCK:
                            EXHAUSTED_MODELS.add(model_name)
                        print(f"[{label}] {model_name} daily quota exhausted -> falling back", file=sys.stderr)
                        break
                    if attempt == 0:
                        time.sleep(2.5)
                        continue
                    print(f"[{label}] {model_name} rate-limited twice -> falling back ({msg[:110]})", file=sys.stderr)
                    break
                print(f"[{label}] {model_name} attempt {attempt+1} error: {msg[:140]}", file=sys.stderr)
                time.sleep(1.5)
    raise RuntimeError(f"All models failed for {label}")


def process_pack(client, pack_id: str, title: str, desc: str, pack_dir: Path, force: bool) -> list[str]:
    pack_dir.mkdir(parents=True, exist_ok=True)
    used_models: list[str] = []

    cover_path = pack_dir / "cover.jpg"
    if not cover_path.exists() or cover_path.stat().st_size < 15_000 or force:
        cover_prompt = build_role_prompt(desc, "cover")
        used_models.append(generate_one(client, cover_prompt, cover_path, f"{pack_id}/cover"))

    cover_b64 = base64.b64encode(cover_path.read_bytes()).decode("ascii")

    for role in ("prayer", "bhajan"):
        role_path = pack_dir / f"{role}.jpg"
        if role_path.exists() and role_path.stat().st_size >= 15_000 and not force:
            continue
        prompt = build_role_prompt(desc, role)
        inp = [
            {"type": "text", "text": prompt},
            {"type": "image", "data": cover_b64, "mime_type": "image/jpeg"},
        ]
        used_models.append(generate_one(client, inp, role_path, f"{pack_id}/{role}"))

    return used_models


def upload_directory_to_gcs(base_dir: Path) -> int:
    import firebase_admin
    from firebase_admin import credentials, storage

    if not firebase_admin._apps:
        sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        bucket_name = (
            os.environ.get("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "").strip()
            or "saibhajanverse.firebasestorage.app"
        )
        cred = credentials.Certificate(sa_path) if sa_path else credentials.ApplicationDefault()
        firebase_admin.initialize_app(cred, {"storageBucket": bucket_name})

    bucket = storage.bucket()
    uploaded = 0
    for jpg_path in sorted(base_dir.glob("*/*.jpg")):
        pack_id = jpg_path.parent.name
        blob_key = f"slide-templates/occasions/{pack_id}/{jpg_path.name}"
        blob = bucket.blob(blob_key)
        blob.cache_control = "public, max-age=31536000, immutable"
        blob.upload_from_filename(str(jpg_path), content_type="image/jpeg")
        uploaded += 1
    return uploaded


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default="/Users/chax/.gemini/antigravity/brain/09ea4846-2f64-4874-a1ac-b07aa5c697f5/scratch/occasion-packs")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--upload", action="store_true")
    parser.add_argument("--only", default="", help="Comma-separated pack IDs to regenerate")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    load_env_file(repo_root / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    from google import genai

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})
    out_root = Path(args.out_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    only_set = {s.strip() for s in args.only.split(",") if s.strip()} if args.only else set()
    specs = [s for s in OCCASION_SPECS if not only_set or s[0] in only_set]

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        futs = {
            ex.submit(process_pack, client, pid, title, desc, out_root / pid, args.force): pid
            for pid, title, desc in specs
        }
        for fut in as_completed(futs):
            pid = futs[fut]
            try:
                fut.result()
            except Exception as exc:
                print(f"[ERROR] pack={pid}: {exc}", file=sys.stderr)
                return 1

    print("Model usage summary:", dict(MODEL_USAGE_COUNTS))
    if args.upload:
        cnt = upload_directory_to_gcs(out_root)
        print(f"Uploaded {cnt} occasion canvases to GCS slide-templates/occasions/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
