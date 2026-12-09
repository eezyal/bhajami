"""Mirror curated static media prefixes from Firebase GCS (`saibhajanverse.firebasestorage.app`)
to Cloudflare R2 (`bhajami-cdn` -> `https://cdn.bhajamisai.app`) with immutable cache headers.

Usage:
  python tools/catalog-pipeline/sync_r2_assets.py --prefixes practice-audio pronounce-audio sync slide-templates
"""

from __future__ import annotations

import argparse
import os
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Iterable

sys.path.insert(0, str(Path(__file__).resolve().parent))
import r2_publisher  # noqa: E402


DEFAULT_PREFIXES = ("practice-audio", "pronounce-audio", "sync", "slide-templates")
DEFAULT_GCS_BUCKET = "saibhajanverse.firebasestorage.app"


def _content_type_for(name: str, fallback: str | None = None) -> str:
    lower = name.lower()
    if lower.endswith(".mp3"):
        return "audio/mpeg"
    if lower.endswith(".m4a"):
        return "audio/mp4"
    if lower.endswith(".wav"):
        return "audio/wav"
    if lower.endswith(".json"):
        return "application/json; charset=utf-8"
    if lower.endswith(".webp"):
        return "image/webp"
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith(".jpg") or lower.endswith(".jpeg"):
        return "image/jpeg"
    if lower.endswith(".svg"):
        return "image/svg+xml"
    return fallback or "application/octet-stream"


def _cache_control_for(name: str) -> str:
    if name.startswith("sync/") or name.endswith(".json"):
        return "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"
    return r2_publisher.IMMUTABLE_CC


def sync_prefixes_to_r2(
    prefixes: Iterable[str],
    *,
    force: bool = False,
    max_workers: int = 8,
    update_firestore_practice_urls: bool = True,
) -> dict[str, int]:
    r2_cfg = r2_publisher.load_r2_config_from_env()
    if r2_cfg is None:
        raise RuntimeError("R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are not configured.")

    import firebase_admin
    from firebase_admin import credentials, firestore, storage

    if not firebase_admin._apps:
        sa_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        sa_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        bucket_name = os.environ.get("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", DEFAULT_GCS_BUCKET).strip() or DEFAULT_GCS_BUCKET
        if sa_json:
            import json
            cred = credentials.Certificate(json.loads(sa_json))
        elif sa_path:
            cred = credentials.Certificate(sa_path)
        else:
            cred = credentials.ApplicationDefault()
        firebase_admin.initialize_app(cred, {"storageBucket": bucket_name})

    bucket = storage.bucket()
    db = firestore.client()

    stats = {"scanned": 0, "skipped": 0, "uploaded": 0, "failed": 0, "firestore_updated": 0}
    practice_urls_to_update: list[tuple[str, str]] = []

    blobs = []
    for prefix in prefixes:
        clean_prefix = prefix.strip().strip("/") + "/"
        for blob in bucket.list_blobs(prefix=clean_prefix):
            if blob.name.endswith("/"):
                continue
            blobs.append(blob)

    stats["scanned"] = len(blobs)

    def _mirror_one(blob) -> tuple[str, str]:
        key = blob.name.lstrip("/")
        if not force:
            head_status = r2_publisher._send_r2_request(
                method="HEAD",
                key=key,
                config=r2_cfg,
                timeout=10.0,
                max_attempts=2,
            )
            if head_status == 200:
                return ("skipped", key)
        payload = blob.download_as_bytes()
        ctype = _content_type_for(key, getattr(blob, "content_type", None))
        cc = _cache_control_for(key)
        put_status = r2_publisher._send_r2_request(
            method="PUT",
            key=key,
            config=r2_cfg,
            body=payload,
            content_type=ctype,
            cache_control=cc,
            timeout=60.0,
            max_attempts=4,
        )
        if put_status in (200, 201):
            return ("uploaded", key)
        return (f"failed:{put_status}", key)

    with ThreadPoolExecutor(max_workers=max(1, max_workers)) as pool:
        futures = [pool.submit(_mirror_one, b) for b in blobs]
        for fut in as_completed(futures):
            outcome, key = fut.result()
            if outcome == "skipped":
                stats["skipped"] += 1
            elif outcome == "uploaded":
                stats["uploaded"] += 1
            else:
                stats["failed"] += 1
                print(f"[r2-sync] {outcome} -> {key}", file=sys.stderr)
                continue
            if update_firestore_practice_urls and key.startswith("practice-audio/") and key.endswith(".mp3"):
                bid = Path(key).stem
                cdn_url = f"{r2_cfg.public_base_url}/{key}"
                practice_urls_to_update.append((bid, cdn_url))

    if update_firestore_practice_urls and practice_urls_to_update:
        batch = db.batch()
        count = 0
        for bid, cdn_url in practice_urls_to_update:
            doc_ref = db.collection("bhajans").document(bid)
            snap = doc_ref.get()
            if not snap.exists:
                continue
            current = (snap.to_dict() or {}).get("practiceAudioUrl") or ""
            if current != cdn_url:
                batch.update(doc_ref, {"practiceAudioUrl": cdn_url, "practiceAudioR2Key": f"practice-audio/{bid}.mp3"})
                count += 1
                if count % 400 == 0:
                    batch.commit()
                    batch = db.batch()
        if count % 400 != 0:
            batch.commit()
        stats["firestore_updated"] = count

    return stats


def main() -> int:
    parser = argparse.ArgumentParser(description="Mirror GCS static media prefixes to Cloudflare R2.")
    parser.add_argument("--prefixes", nargs="+", default=list(DEFAULT_PREFIXES))
    parser.add_argument("--force", action="store_true", help="Re-upload even if object already exists on R2.")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--skip-firestore-url-update", action="store_true")
    args = parser.parse_args()

    stats = sync_prefixes_to_r2(
        args.prefixes,
        force=args.force,
        max_workers=args.workers,
        update_firestore_practice_urls=not args.skip_firestore_url_update,
    )
    print(f"[r2-sync] complete: {stats}")
    return 0 if stats["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
