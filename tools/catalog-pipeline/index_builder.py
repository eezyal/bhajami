#!/usr/bin/env python3
"""Slim Sharded Search Index Builder for bhaJami Cloud Catalog & Local Fallback.

Compiles full `Bhajan` documents (from Cloud Firestore or a local catalog JSON) into:
1. Slim `BhajanIndexEntry` projections (without full verses or glossary prose)
2. Deterministic `<= 345 KB` shard docs (`catalogIndexShards/{shardId}`, strictly < 350 KB)
3. Atomic `catalogMeta/latest` manifest + local `packages/shared/data/catalog-index.v1.json`

Personal local MP3 archive matching is disabled by default and strictly opt-in via
`LOCAL_ARCHIVE_ENABLED=true` or `--include-local-archives`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
SHARED_DATA_DIR = REPO_ROOT / "packages" / "shared" / "data"
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import crawl_sairhythms as crawler  # noqa: E402
import phonetics  # noqa: E402
import r2_publisher  # noqa: E402
import sync_youtube as yt_sync  # noqa: E402

MAX_SHARD_BYTES = 345_000
DEFAULT_CATALOG_JSON = SHARED_DATA_DIR / "catalog.json"
DEFAULT_INDEX_OUT = SHARED_DATA_DIR / "catalog-index.v1.json"
DEFAULT_SEEDS_PATH = SHARED_DATA_DIR / "glossary-variant-seeds.json"

LOCAL_ARCHIVES: list[tuple[str, str, Path]] = [
    ("sssmediacentre_bhajan_a_day", "SSS Media Centre", Path("/Users/chax/Downloads/BhajanDownloader/downloads")),
    ("ravimp3_archive", "RaviMp3 Archive", Path("/Users/chax/Downloads/RaviMp3/Downloads")),
]

CANONICAL_TEMPO_ALIASES: dict[str, str] = {
    "s": "Slow",
    "slow": "Slow",
    "slow speed": "Slow",
    "1st speed": "Slow",
    "first speed": "Slow",
    "vilambit": "Slow",
    "ms": "Medium Slow",
    "medium slow": "Medium Slow",
    "med slow": "Medium Slow",
    "m": "Medium",
    "medium": "Medium",
    "med": "Medium",
    "moderate": "Medium",
    "medium speed": "Medium",
    "2nd speed": "Medium",
    "second speed": "Medium",
    "mf": "Medium Fast",
    "medium fast": "Medium Fast",
    "med fast": "Medium Fast",
    "mid fast": "Medium Fast",
    "f": "Fast",
    "fast": "Fast",
    "fast speed": "Fast",
    "drut": "Fast",
    "upbeat": "Fast",
    "vf": "Very Fast",
    "very fast": "Very Fast",
    "veryfast": "Very Fast",
    "super fast": "Very Fast",
    "third speed": "Very Fast",
    "3rd speed": "Very Fast",
    "ati drut": "Very Fast",
}


def normalize_canonical_tempo(raw: Any) -> str | None:
    """Normalize raw/legacy tempo labels into one of the 6 canonical speeds."""
    if raw is None:
        return None
    cleaned = re.sub(r"\s+", " ", re.sub(r"[,_/-]+", " ", str(raw).lower())).strip()
    if not cleaned:
        return None
    return CANONICAL_TEMPO_ALIASES.get(cleaned)


def utc_now_iso() -> str:
    """Return strict UTC timestamp formatted as YYYY-MM-DDTHH:MM:SSZ."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _clean_search_snippet(text: str, max_len: int = 800) -> str:
    collapsed = re.sub(r"\s+", " ", text).strip()
    return collapsed[:max_len].strip()


def _collect_deduplicated_lyric_lines(lyrics_sets: Sequence[Mapping[str, Any]]) -> list[str]:
    """Collect unique lyric lines across scripts while preserving line order and multi-word phrases."""
    unique_lines: list[str] = []
    seen_norm: set[str] = set()
    for lset in lyrics_sets:
        for raw_line in lset.get("lines") or []:
            cleaned = re.sub(r"\s+", " ", str(raw_line or "")).strip()
            if not cleaned:
                continue
            norm = cleaned.lower()
            if norm in seen_norm:
                continue
            seen_norm.add(norm)
            unique_lines.append(cleaned)
    return unique_lines


def _extract_title_from_recording_label(label: str) -> str:
    clean = str(label or "").strip()
    if not clean:
        return ""
    if ": " in clean:
        clean = clean.split(": ", 1)[1].strip()
    clean = re.sub(r"\s*\(\d{1,2}:\d{2}(?::\d{2})?[–-]\d{1,2}:\d{2}(?::\d{2})?\)\s*$", "", clean).strip()
    return clean


def _resolve_metadata_source(bhajan: Mapping[str, Any]) -> str:
    explicit = str(bhajan.get("metadataSource") or "").strip()
    if explicit:
        return explicit
    for rec in list(bhajan.get("recordings") or []) + list(bhajan.get("addedRecordings") or []):
        coll = str(rec.get("collection") or "").strip()
        if coll.startswith("youtube_"):
            return coll
    if str(bhajan.get("youtubeId") or "").strip():
        return "youtube_channel"
    return "community_contributed"


def _resolve_title(bhajan: Mapping[str, Any], *, metadata_source: str = "") -> str:
    is_yt = metadata_source.startswith("youtube") or bool(str(bhajan.get("youtubeId") or "").strip())
    title = str(bhajan.get("title") or "").strip()
    if title:
        return (yt_sync.clean_youtube_display_title(title) or title) if is_yt else title
    for rec in list(bhajan.get("recordings") or []) + list(bhajan.get("addedRecordings") or []):
        candidate = _extract_title_from_recording_label(str(rec.get("label") or ""))
        if candidate:
            return (yt_sync.clean_youtube_display_title(candidate) or candidate) if is_yt else candidate
    slug = str(bhajan.get("slug") or bhajan.get("id") or "").strip()
    return re.sub(r"[-_]+", " ", slug).strip().title()


def _resolve_track_type(bhajan: Mapping[str, Any], *, title: str, recs: Sequence[Mapping[str, Any]]) -> str:
    explicit = str(bhajan.get("trackType") or "").strip().lower()
    if explicit in ("bhajan", "instrumental", "karaoke", "special"):
        return explicit
    rec_labels = " ".join(str(r.get("label") or "") for r in recs if isinstance(r, Mapping))
    return yt_sync.classify_track_type(title, "", rec_labels)


def _extract_authentic_roman_lines(
    bhajan: Mapping[str, Any],
    lyrics_sets: list[Mapping[str, Any]],
) -> list[str]:
    """Return Tier-A1 authentic Roman lyric lines (capped at 120) for local-first rendering."""
    if bool(bhajan.get("lyricsMissing")):
        return []
    for lset in lyrics_sets:
        if not isinstance(lset, Mapping):
            continue
        lines = [str(line).strip() for line in (lset.get("lines") or []) if str(line).strip()]
        if not lines:
            continue
        joined = "\n".join(lines)
        if re.search(r"[\u0900-\u0D7F\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF\u0600-\u06FF]", joined):
            continue
        if re.search(r"lyrics are being curated|awaiting sai rhythms|placeholder", joined, re.I):
            continue
        return lines[:120]
    return []


def build_devanagari_pack(
    bhajans: Iterable[Mapping[str, Any]],
    *,
    version: int,
    generated_at: str | None = None,
) -> dict[str, Any]:
    """Build compact Tier-A2 Devanagari pack (`bhajanId -> lines`) for lazy Indic 9-script rendering."""
    entries: dict[str, list[str]] = {}
    for bhajan in bhajans:
        bid = str(bhajan.get("id") or bhajan.get("slug") or "").strip()
        if not bid or bool(bhajan.get("lyricsMissing")):
            continue
        for lset in (bhajan.get("lyricsSets") or []):
            if not isinstance(lset, Mapping):
                continue
            lines = [str(line).strip() for line in (lset.get("lines") or []) if str(line).strip()]
            if not lines:
                continue
            script = str(lset.get("script") or "").strip().lower()
            if script == "devanagari" or re.search(r"[\u0900-\u097F]", "\n".join(lines)):
                entries[bid] = lines[:120]
                break
    return {
        "version": version,
        "generatedAt": generated_at or utc_now_iso(),
        "entries": entries,
    }


def project_bhajan_to_index_entry(
    bhajan: Mapping[str, Any],
    *,
    entity_aliases: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Project a full Bhajan record into a compact `BhajanIndexEntry` for client search."""
    metadata_source = _resolve_metadata_source(bhajan)
    title = _resolve_title(bhajan, metadata_source=metadata_source)
    deity = crawler.normalize_deity(str(bhajan.get("deity") or "").strip()) or (
        crawler.infer_deity(title) if title else ""
    )
    language = str(bhajan.get("language") or "").strip()
    raga_obj = bhajan.get("raga") or {}
    raga_name = str(raga_obj.get("name") or "").strip()
    beat = str(bhajan.get("beat") or "").strip()
    gents_raw = str((bhajan.get("gentsPitch") or {}).get("raw") or bhajan.get("gentsPitchRaw") or "").strip()
    ladies_raw = str((bhajan.get("ladiesPitch") or {}).get("raw") or bhajan.get("ladiesPitchRaw") or "").strip()

    lyrics_sets = list(bhajan.get("lyricsSets") or [])
    if not lyrics_sets and isinstance(bhajan.get("lyrics"), str) and bhajan["lyrics"].strip():
        lines = [ln.strip() for ln in bhajan["lyrics"].splitlines() if ln.strip()]
        if lines:
            lyrics_sets = [{"language": "Roman", "script": crawler.infer_script_kind(lines, "Roman"), "lines": lines}]
    unique_lyric_lines = _collect_deduplicated_lyric_lines(lyrics_sets)

    deity_search = (
        f"{deity} Anjaneya"
        if "hanuman" in deity.lower() and "anjaneya" not in title.lower()
        else deity
    )
    header_raw = " ".join(part for part in (title, deity_search, raga_name) if part)
    lyrics_raw = " | ".join(unique_lyric_lines)
    raw_search = " | ".join(part for part in (header_raw, lyrics_raw) if part)
    search_text = _clean_search_snippet(raw_search, max_len=800)

    token_set: list[str] = []
    seen_tokens: set[str] = set()
    for word in phonetics.canonicalize_phrase(title).split():
        if word and word not in seen_tokens:
            seen_tokens.add(word)
            token_set.append(word)
    for alias in bhajan.get("slugAliases") or []:
        for word in phonetics.canonicalize_phrase(str(alias).replace("-", " ")).split():
            if word and word not in seen_tokens:
                seen_tokens.add(word)
                token_set.append(word)

    normalized_for_missing = bhajan if lyrics_sets == (bhajan.get("lyricsSets") or []) else {**bhajan, "lyricsSets": lyrics_sets, "lyricsMissing": False}
    if bhajan.get("missingFields") and lyrics_sets == (bhajan.get("lyricsSets") or []):
        missing_fields = list(bhajan["missingFields"])
        lyrics_missing = bool(bhajan.get("lyricsMissing")) or ("lyrics" in missing_fields)
    else:
        missing_fields = crawler.compute_missing_bhajan_fields(normalized_for_missing)
        lyrics_missing = ("lyrics" in missing_fields)

    all_recs = list(bhajan.get("recordings") or []) + list(bhajan.get("addedRecordings") or [])
    track_type = _resolve_track_type(bhajan, title=title, recs=all_recs)
    recording_count = len(all_recs)
    if recording_count == 0 and str(bhajan.get("youtubeId") or "").strip():
        recording_count = 1
    has_direct_audio = any(
        not str(rec.get("youtubeVideoId") or "").strip()
        and not re.search(r"(?:youtube\.com|youtu\.be)", str(rec.get("externalUrl") or ""), re.I)
        and bool(str(rec.get("localPath") or rec.get("externalUrl") or "").strip())
        for rec in all_recs
    )

    has_practice_audio = bool(str(bhajan.get("practiceAudioUrl") or "").strip())
    has_lyric_sync = bool(bhajan.get("hasLyricSync") or str(bhajan.get("lyricSyncUrl") or "").strip())

    entry: dict[str, Any] = {
        "id": str(bhajan.get("id") or bhajan.get("slug") or ""),
        "slug": str(bhajan.get("slug") or bhajan.get("id") or ""),
        "title": title,
        "searchText": search_text,
        "phoneticTokens": token_set[:18],
        "lyricsMissing": lyrics_missing,
        "matchStatus": str(bhajan.get("matchStatus") or "verified"),
        "missingFields": missing_fields,
        "recordingCount": recording_count,
        "hasDirectAudio": has_direct_audio,
        "metadataSource": metadata_source,
    }
    if has_practice_audio:
        entry["hasPracticeAudio"] = True
    if has_lyric_sync:
        entry["hasLyricSync"] = True
    mood_tags = [str(m).strip() for m in (bhajan.get("moodTags") or []) if str(m).strip()]
    if mood_tags:
        entry["moodTags"] = mood_tags[:3]
    time_of_day = str(bhajan.get("timeOfDay") or "").strip()
    if time_of_day:
        entry["timeOfDay"] = time_of_day
    diff_level = str(bhajan.get("difficultyLevel") or "").strip()
    if diff_level:
        entry["difficultyLevel"] = diff_level
    diff_score = bhajan.get("difficultyScore")
    if isinstance(diff_score, (int, float)):
        entry["difficultyScore"] = round(float(diff_score), 2)
    if track_type != "bhajan":
        entry["trackType"] = track_type
    if deity:
        entry["deity"] = deity
    if language:
        entry["language"] = language
    if raga_name and not re.match(r"^Pending Sai Rhythms Sync$", raga_name, re.I):
        entry["ragaName"] = raga_name
    if beat and "(est.)" not in beat.lower():
        entry["beat"] = beat
    canonical_tempo = normalize_canonical_tempo(bhajan.get("tempo"))
    if canonical_tempo:
        entry["tempo"] = canonical_tempo
    if gents_raw and not bhajan.get("isEstimated"):
        entry["gentsPitchRaw"] = gents_raw
    if ladies_raw and not bhajan.get("isEstimated"):
        entry["ladiesPitchRaw"] = ladies_raw
    roman_lines = _extract_authentic_roman_lines(bhajan, lyrics_sets)
    if roman_lines:
        entry["romanLines"] = roman_lines
    if bhajan.get("slugAliases"):
        entry["slugAliases"] = list(bhajan["slugAliases"])
    if bhajan.get("updatedAt"):
        entry["updatedAt"] = str(bhajan["updatedAt"])
    return entry


def compute_catalog_stats(bhajans: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """Compute exact `CatalogStats` totals from the catalog bhajan records."""
    items = list(bhajans)
    verified = 0
    total_local = 0
    bhajan_downloader = 0
    ravi_mp3 = 0
    youtube_count = 0
    missing_lyrics = 0
    needs_verification = 0
    missing_tempo = 0

    for item in items:
        if item.get("metadataSource") == "sairhythms_verified":
            verified += 1
        recs = list(item.get("recordings") or []) + list(item.get("addedRecordings") or [])
        item_title = str(item.get("title") or "")
        track_type = _resolve_track_type(item, title=item_title, recs=recs)
        missing = item.get("missingFields") or crawler.compute_missing_bhajan_fields(item)
        if track_type == "bhajan" and (bool(item.get("lyricsMissing")) or ("lyrics" in missing)):
            missing_lyrics += 1
        if track_type == "bhajan" and normalize_canonical_tempo(item.get("tempo")) is None:
            missing_tempo += 1
        if item.get("matchStatus") == "needs_verification":
            needs_verification += 1
        for rec in recs:
            coll = str(rec.get("collection") or "")
            if coll == "sssmediacentre_bhajan_a_day":
                bhajan_downloader += 1
                total_local += 1
            elif coll == "ravimp3_archive":
                ravi_mp3 += 1
                total_local += 1
            elif coll.startswith("youtube"):
                youtube_count += 1
        if not recs and str(item.get("youtubeId") or "").strip():
            youtube_count += 1

    return {
        "totalBhajans": len(items),
        "verifiedSaiRhythmsCount": verified,
        "totalLocalRecordings": total_local,
        "bhajanDownloaderCount": bhajan_downloader,
        "raviMp3Count": ravi_mp3,
        "youtubeVideosCount": youtube_count,
        "missingLyricsCount": missing_lyrics,
        "needsVerificationCount": needs_verification,
        "missingTempoCount": missing_tempo,
    }


def _serialized_shard_size(shard_id: str, version: int, entries: list[dict[str, Any]]) -> int:
    doc = {
        "shardId": shard_id,
        "version": version,
        "count": len(entries),
        "entries": entries,
    }
    return len(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def pack_index_shards(
    entries: list[dict[str, Any]],
    *,
    version: int,
    max_shard_bytes: int = MAX_SHARD_BYTES,
) -> list[dict[str, Any]]:
    """Pack sorted index entries into Firestore shards strictly <= `max_shard_bytes` (< 350 KB)."""
    if not entries:
        return []

    shards: list[dict[str, Any]] = []
    current_entries: list[dict[str, Any]] = []

    def next_shard_id() -> str:
        return f"v{version}_shard_{len(shards) + 1:03d}"

    for entry in entries:
        candidate = current_entries + [entry]
        sid = next_shard_id()
        if current_entries and _serialized_shard_size(sid, version, candidate) > max_shard_bytes:
            shards.append(
                {
                    "shardId": sid,
                    "version": version,
                    "count": len(current_entries),
                    "entries": current_entries,
                }
            )
            current_entries = [entry]
            single_sid = next_shard_id()
            if _serialized_shard_size(single_sid, version, current_entries) > max_shard_bytes:
                raise ValueError(f"Single BhajanIndexEntry {entry.get('id')} exceeds max_shard_bytes={max_shard_bytes}")
        else:
            current_entries = candidate

    if current_entries:
        sid = next_shard_id()
        shards.append(
            {
                "shardId": sid,
                "version": version,
                "count": len(current_entries),
                "entries": current_entries,
            }
        )
    return shards


def compute_index_hash(entries: list[dict[str, Any]]) -> str:
    """Return deterministic 16-char SHA-256 hex digest matching `catalog-index-sync.ts`."""
    h = hashlib.sha256()
    for e in sorted(entries, key=lambda item: str(item.get("id") or "")):
        line = (
            f"{e.get('id') or ''}|{e.get('title') or ''}|"
            f"{e.get('ragaName') or ''}|{e.get('tempo') or ''}|{e.get('updatedAt') or ''}\n"
        )
        h.update(line.encode("utf-8"))
    return h.hexdigest()[:16]


def build_catalog_meta(
    *,
    version: int,
    entries: list[dict[str, Any]],
    shards: list[dict[str, Any]],
    stats: dict[str, Any],
    updated_at: str | None = None,
) -> dict[str, Any]:
    """Build canonical `catalogMeta/latest` manifest matching Firestore schema."""
    return {
        "version": version,
        "totalBhajans": len(entries),
        "indexHash": compute_index_hash(entries),
        "shardIds": [s["shardId"] for s in shards],
        "stats": stats,
        "updatedAt": updated_at or utc_now_iso(),
    }


def load_entity_aliases(fs_client: Any = None, seeds_path: Path | None = None) -> dict[str, str]:
    """Load canonical_phrase -> targetBhajanId aliases from Firestore `entityAliases`."""
    aliases: dict[str, str] = {}
    if fs_client is not None:
        for snap in fs_client.collection("entityAliases").stream():
            d = snap.to_dict() or {}
            canon = str(d.get("canonicalPhrase") or phonetics.canonicalize_phrase(str(d.get("variantTitle") or ""))).strip()
            target_id = str(d.get("targetBhajanId") or "").strip()
            if canon and target_id:
                aliases[canon] = target_id
    return aliases


def cross_match_local_archives(
    bhajans: list[dict[str, Any]],
    *,
    entity_aliases: Mapping[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Opt-in cross-matching against personal local MP3 archives (off unless explicitly enabled)."""
    candidates = [
        {
            "id": b["id"],
            "title": b["title"],
            "lyricsLines": [ln for s in (b.get("lyricsSets") or []) for ln in (s.get("lines") or [])],
        }
        for b in bhajans
    ]
    out_bhajans = [dict(b) for b in bhajans]
    by_id = {b["id"]: b for b in out_bhajans}

    for collection_id, collection_label, root in LOCAL_ARCHIVES:
        if not root.exists():
            continue
        for dirpath, _, filenames in os.walk(root):
            for fname in sorted(filenames):
                if not fname.lower().endswith(".mp3"):
                    continue
                full_path = Path(dirpath) / fname
                title = phonetics.sanitize_title(full_path.stem.replace("_", " "))
                if not title:
                    continue
                eval_res = phonetics.evaluate_match_candidate(
                    title,
                    candidates,
                    entity_aliases=entity_aliases,
                )
                rec_digest = hashlib.sha1(str(full_path).encode("utf-8")).hexdigest()[:12]
                recording = {
                    "id": f"{collection_id[:4]}_{rec_digest}",
                    "label": f"{collection_label}: {full_path.name}",
                    "collection": collection_id,
                    "localPath": str(full_path),
                    "fileSizeBytes": full_path.stat().st_size,
                }
                if eval_res.get("matchStatus") == "verified" and eval_res.get("bestTargetId"):
                    target = by_id[str(eval_res["bestTargetId"])]
                    recs = list(target.get("recordings") or [])
                    if not any(r.get("id") == recording["id"] for r in recs):
                        recs.append(recording)
                        target["recordings"] = recs
                else:
                    slug = re.sub(r"[^a-z0-9-]+", "-", title.lower()).strip("-") or f"local-{rec_digest}"
                    if slug in by_id:
                        slug = f"{slug}-{rec_digest[:6]}"
                    new_doc = {
                        "id": slug,
                        "slug": slug,
                        "title": title,
                        "deity": crawler.infer_deity(title),
                        "language": "",
                        "raga": {"name": ""},
                        "beat": "",
                        "tempo": "",
                        "gentsPitch": None,
                        "ladiesPitch": None,
                        "meaning": None,
                        "lyricsSets": [],
                        "glossary": [],
                        "recordings": [recording],
                        "metadataSource": "local_inferred",
                        "lyricsMissing": True,
                        "matchStatus": str(eval_res.get("matchStatus") or "unmatched"),
                        "matchCandidates": list(eval_res.get("matchCandidates") or [])[:3],
                    }
                    new_doc["missingFields"] = crawler.compute_missing_bhajan_fields(new_doc)
                    by_id[slug] = new_doc
                    out_bhajans.append(new_doc)
    return out_bhajans


def _init_firestore_client():
    import firebase_admin
    from firebase_admin import credentials, firestore

    if not firebase_admin._apps:
        cred_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
        if cred_path:
            firebase_admin.initialize_app(credentials.Certificate(cred_path))
        else:
            project_id = os.environ.get("FIREBASE_PROJECT_ID", "saibhajanverse")
            firebase_admin.initialize_app(options={"projectId": project_id})
    return firestore.client()


def _hydrate_firestore_bhajan_doc(
    doc_id: str,
    raw: Mapping[str, Any] | None,
) -> dict[str, Any]:
    """Ensure Firestore document ID populates missing `id`/`slug` on legacy records."""
    doc = dict(raw or {})
    if not str(doc.get("id") or "").strip():
        doc["id"] = doc_id
    if not str(doc.get("slug") or "").strip():
        doc["slug"] = doc_id
    return doc


def build_index(
    *,
    source: str = "json",
    input_path: Path = DEFAULT_CATALOG_JSON,
    out_path: Path = DEFAULT_INDEX_OUT,
    seeds_path: Path = DEFAULT_SEEDS_PATH,
    include_local_archives: bool = False,
    publish_firestore: bool = False,
    publish_r2: bool = False,
    max_firestore_writes: int = 4000,
    version: int | None = None,
) -> dict[str, Any]:
    """Build slim search entries, validate < 350 KB shards, write index JSON, and optionally publish."""
    fs_client = _init_firestore_client() if (source == "firestore" or publish_firestore) else None

    if source == "firestore":
        bhajans = [
            _hydrate_firestore_bhajan_doc(snap.id, snap.to_dict())
            for snap in fs_client.collection("bhajans").stream()
            if snap.exists
        ]
    else:
        raw = json.loads(input_path.read_text(encoding="utf-8"))
        bhajans = list(raw.get("bhajans", []))

    entity_aliases = load_entity_aliases(fs_client if source == "firestore" else None, seeds_path)
    local_enabled = include_local_archives or (os.environ.get("LOCAL_ARCHIVE_ENABLED", "").lower() == "true")
    if local_enabled:
        bhajans = cross_match_local_archives(bhajans, entity_aliases=entity_aliases)

    entries = [project_bhajan_to_index_entry(b, entity_aliases=entity_aliases) for b in bhajans]
    entries.sort(key=lambda e: (e["title"].lower(), e["id"]))

    resolved_version = version or 1
    if fs_client is not None and version is None:
        meta_snap = fs_client.collection("catalogMeta").document("latest").get()
        if meta_snap.exists:
            resolved_version = int((meta_snap.to_dict() or {}).get("version") or 0) + 1

    shards = pack_index_shards(entries, version=resolved_version, max_shard_bytes=MAX_SHARD_BYTES)
    stats = compute_catalog_stats(bhajans)
    updated_at = utc_now_iso()
    meta = build_catalog_meta(
        version=resolved_version,
        entries=entries,
        shards=shards,
        stats=stats,
        updated_at=updated_at,
    )

    local_payload = {
        "generatedAt": updated_at,
        "version": resolved_version,
        "stats": stats,
        "entries": entries,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(local_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    firestore_writes = 0
    if publish_firestore and fs_client is not None:
        total_ops = len(shards) + 1
        if total_ops > max_firestore_writes:
            raise RuntimeError(f"Index publish needs {total_ops} writes > max_firestore_writes={max_firestore_writes}")
        batch = fs_client.batch()
        for idx, shard in enumerate(shards):
            batch.set(fs_client.collection("catalogIndexShards").document(shard["shardId"]), shard)
            firestore_writes += 1
            if (idx + 1) % 350 == 0:
                batch.commit()
                batch = fs_client.batch()
        batch.commit()

        # Monotone transactional manifest publish coordinated with Next.js incremental flushes
        meta_ref = fs_client.collection("catalogMeta").document("latest")
        from google.cloud import firestore as _gcp_fs  # type: ignore

        @_gcp_fs.transactional
        def _commit_meta_tx(tx: Any) -> int:
            snap = meta_ref.get(transaction=tx)
            live_ver = int((snap.to_dict() or {}).get("version") or 0) if snap.exists else 0
            final_ver = max(resolved_version, live_ver + 1) if version is None else resolved_version
            final_meta = dict(meta, version=final_ver, pendingBhajanIds=[])
            tx.set(meta_ref, final_meta)
            return final_ver

        resolved_version = _commit_meta_tx(fs_client.transaction())
        meta["version"] = resolved_version
        firestore_writes += 1

    r2_summary: dict[str, Any] | None = None
    r2_cfg = r2_publisher.load_r2_config_from_env()
    if (publish_r2 or publish_firestore) and r2_cfg is not None:
        r2_summary = r2_publisher.publish_catalog_to_r2(
            config=r2_cfg,
            version=resolved_version,
            updated_at=updated_at,
            entries=entries,
            bhajans=bhajans,
            meta=meta,
            upload_bhajans=True,
        )

    max_shard_seen = max(
        (_serialized_shard_size(s["shardId"], resolved_version, s["entries"]) for s in shards),
        default=0,
    )
    return {
        "version": resolved_version,
        "totalEntries": len(entries),
        "shardCount": len(shards),
        "maxShardBytes": max_shard_seen,
        "indexHash": meta["indexHash"],
        "localArchivesEnabled": local_enabled,
        "outPath": str(out_path),
        "firestoreWrites": firestore_writes,
        **({"r2Publish": r2_summary} if r2_summary is not None else {}),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build slim sharded bhaJami search index & catalogMeta")
    parser.add_argument("--source", choices=("json", "firestore"), default="json", help="Source of full Bhajan docs")
    parser.add_argument("--input", type=Path, default=DEFAULT_CATALOG_JSON, help="Input catalog.json when --source=json")
    parser.add_argument("--out", type=Path, default=DEFAULT_INDEX_OUT, help="Output slim index JSON path")
    parser.add_argument("--seeds", type=Path, default=DEFAULT_SEEDS_PATH, help="Glossary variant seeds JSON")
    parser.add_argument("--include-local-archives", action="store_true", help="Opt-in local MP3 archive matching")
    parser.add_argument("--publish-firestore", action="store_true", help="Publish catalogIndexShards + catalogMeta/latest")
    parser.add_argument("--publish-r2", action="store_true", help="Publish static catalog & bhajan JSONs to Cloudflare R2")
    parser.add_argument("--max-firestore-writes", type=int, default=4000, help="Hard Firestore write cap")
    parser.add_argument("--version", type=int, default=None, help="Explicit catalog version integer")
    args = parser.parse_args()

    summary = build_index(
        source=args.source,
        input_path=args.input,
        out_path=args.out,
        seeds_path=args.seeds,
        include_local_archives=args.include_local_archives,
        publish_firestore=args.publish_firestore,
        publish_r2=args.publish_r2,
        max_firestore_writes=args.max_firestore_writes,
        version=args.version,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
