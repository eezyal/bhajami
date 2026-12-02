#!/usr/bin/env python3
"""Multi-Source Missing-Lyrics Reconciliation & Enrichment Pipeline for bhaJami.

Scans all vocal bhajans with missing lyrics in Firestore (including headless
`youtube_prasanthi_mandir_live` stubs where `title` is empty), extracts lyrics/meaning
from YouTube video descriptions and/or SSS Media Centre YouTube & Sai Rhythms pages,
compares lyrics proximity via Indic phonetic skeletons (`phonetics.py`), reconciles
duplicates into their canonical catalog bhajan (or hydrates unique bhajans in-place),
and promotes SSS Media Centre recordings (`sssmediacentre_bhajan_a_day`,
`youtube_sss_bhajans`) to default while preserving all other versions in `recordings`.

Default mode is read-only (`--dry-run` with `--source rest`). Live Firestore
mutations require explicit `--apply --publish-firestore`.
"""

from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Iterable, Mapping, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
SHARED_DATA_DIR = REPO_ROOT / "packages" / "shared" / "data"
DEFAULT_CLEARANCE_LOG_PATH = REPO_ROOT / "apps" / "web" / "data" / "duplicate-clearance-log.jsonl"
DEFAULT_SSSMC_URLS_PATH = SCRIPT_DIR / "sssmc_bhajan_a_day_urls.txt"
DEFAULT_FIRESTORE_PROJECT_ID = "saibhajanverse"
DEFAULT_MAX_WRITES = 1200
AUTO_REVIEWER_EMAIL = "missing-lyrics-enricher@bhajami"

if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import auto_resolve_duplicates as ard  # noqa: E402
import check_duplicates as cd  # noqa: E402
import crawl_sairhythms as crawler  # noqa: E402
import phonetics  # noqa: E402
import sync_sssmediacentre as sssmc  # noqa: E402
import sync_youtube as yt_sync  # noqa: E402

ACTION_AUTO_MERGE_TO_CATALOG = "AUTO_MERGE_TO_CATALOG"
ACTION_HYDRATE_AND_QUEUE_REVIEW = "HYDRATE_AND_QUEUE_REVIEW"
ACTION_HYDRATE_IN_PLACE = "HYDRATE_IN_PLACE"
ACTION_REPAIR_STUB_QUEUE_MANUAL = "REPAIR_STUB_QUEUE_MANUAL"
ACTION_ALREADY_COMPLETE = "ALREADY_COMPLETE"

CANONICAL_AUTHORITATIVE_SOURCES = frozenset(
    {
        "sairhythms_verified",
        "sssmediacentre_verified",
        "admin_curated",
    }
)


def _decode_firestore_value(v: Mapping[str, Any]) -> Any:
    if "stringValue" in v:
        return v["stringValue"]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "booleanValue" in v:
        return v["booleanValue"]
    if "nullValue" in v:
        return None
    if "arrayValue" in v:
        return [_decode_firestore_value(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v:
        return {
            k: _decode_firestore_value(val)
            for k, val in v["mapValue"].get("fields", {}).items()
        }
    return None


def _fetch_rest_json(url: str, *, timeout: int = 20) -> dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": sssmc.USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_bhajan_doc_rest(base_url: str, doc_id: str) -> tuple[str, dict[str, Any] | None]:
    safe_id = urllib.parse.quote(doc_id, safe="")
    try:
        raw = _fetch_rest_json(f"{base_url}/bhajans/{safe_id}")
        decoded = _decode_firestore_value({"mapValue": {"fields": raw.get("fields") or {}}})
        if isinstance(decoded, dict):
            decoded.setdefault("id", doc_id)
            return doc_id, decoded
    except Exception:
        return doc_id, None
    return doc_id, None


def _is_special_entry(item: Mapping[str, Any]) -> bool:
    if bool(item.get("isSpecialTrack")):
        return True
    tt = str(item.get("trackType") or "").strip().lower()
    if tt in ("instrumental", "karaoke", "special"):
        return True
    return False


def _is_missing_lyrics_entry(item: Mapping[str, Any]) -> bool:
    mf = item.get("missingFields") or []
    if isinstance(mf, Sequence) and not isinstance(mf, (str, bytes)) and "lyrics" in mf:
        return True
    return bool(item.get("lyricsMissing"))


def _resolve_doc_title(doc: Mapping[str, Any]) -> str:
    raw_title = str(doc.get("title") or "").strip()
    if raw_title:
        return raw_title
    doc_id = str(doc.get("id") or doc.get("slug") or "").strip()
    return cd._derive_fallback_title(doc, doc_id)  # noqa: SLF001


def _resolve_doc_metadata_source(doc: Mapping[str, Any]) -> str:
    explicit = str(doc.get("metadataSource") or "").strip()
    if explicit:
        return explicit
    for rec in list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or []):
        if not isinstance(rec, Mapping):
            continue
        col = str(rec.get("collection") or "").strip()
        if col == "youtube_prasanthi_mandir_live":
            return "youtube_prasanthi_mandir_live"
        if col == "youtube_sss_bhajans":
            return "youtube_sss_bhajans"
        if col == "sssmediacentre_bhajan_a_day":
            return "sssmediacentre_verified"
        if col == "sairhythms_ref":
            return "sairhythms_verified"
    return "local_inferred"


def _resolve_doc_source_url(doc: Mapping[str, Any]) -> str | None:
    existing = str(doc.get("sourceUrl") or "").strip()
    if existing:
        return existing
    for rec in list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or []):
        if not isinstance(rec, Mapping):
            continue
        vid = str(rec.get("youtubeVideoId") or "").strip()
        if vid:
            return f"https://www.youtube.com/watch?v={vid}"
        ext = str(rec.get("externalUrl") or "").strip()
        if ext:
            return ext
    return None


def _has_curated_authentic_lyrics(doc: Mapping[str, Any]) -> bool:
    for lset in doc.get("lyricsSets") or []:
        if not isinstance(lset, Mapping):
            continue
        lang = str(lset.get("language") or "").lower()
        if "title seed" in lang:
            continue
        lines = [str(ln).strip() for ln in (lset.get("lines") or []) if str(ln).strip()]
        cleaned = [ln for ln in lines if "awaiting sai rhythms" not in ln.lower()]
        if len(cleaned) >= 2 or (len(cleaned) == 1 and len(cleaned[0]) >= 6):
            return True
    return False


def _extract_primary_youtube_video_id(doc: Mapping[str, Any]) -> str | None:
    recs = list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or [])
    for pref_col in ("youtube_sss_bhajans", "youtube_prasanthi_mandir_live", "sairhythms_ref", None):
        for rec in recs:
            if not isinstance(rec, Mapping):
                continue
            if pref_col is not None and str(rec.get("collection") or "") != pref_col:
                continue
            vid = str(rec.get("youtubeVideoId") or "").strip()
            if vid:
                return vid
    return None


def _extract_all_youtube_video_ids(doc: Mapping[str, Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for rec in list(doc.get("recordings") or []) + list(doc.get("addedRecordings") or []):
        if not isinstance(rec, Mapping):
            continue
        vid = str(rec.get("youtubeVideoId") or "").strip()
        if vid and vid not in seen:
            seen.add(vid)
            out.append(vid)
    return out


class WatchFallbackRateLimitError(RuntimeError):
    """Raised when public watch-page HTML fallback hits HTTP 429/403 rate limiting."""


def fetch_youtube_description_via_watch_page(
    video_id: str,
    *,
    timeout: int = 10,
    raise_on_rate_limit: bool = False,
) -> str:
    """Fetch a YouTube video's `shortDescription` from its public watch HTML page."""
    if not video_id:
        return ""
    url = f"https://www.youtube.com/watch?v={urllib.parse.quote(video_id)}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            html = resp.read().decode("utf-8", "ignore")
    except urllib.error.HTTPError as exc:
        if raise_on_rate_limit and exc.code in (429, 403):
            raise WatchFallbackRateLimitError(f"YouTube watch fallback HTTP {exc.code}") from exc
        return ""
    except Exception:
        return ""
    m = re.search(r'"shortDescription":"((?:\\.|[^"\\])*)"', html)
    if not m:
        return ""
    try:
        return str(json.loads('"' + m.group(1) + '"') or "")
    except Exception:
        return ""


def fetch_youtube_video_description(
    video_id: str,
    *,
    yt_provenance: Mapping[str, Mapping[str, Any]] | None = None,
    yt_api_client: yt_sync.YouTubeApiClient | None = None,
    allow_watch_fallback: bool = False,
    circuit_state: dict[str, bool] | None = None,
    cache: dict[str, str] | None = None,
    sleep_sec: float = 1.0,
    watch_fetcher: Callable[[str], str] | None = None,
) -> str:
    """Resolve YouTube video description from cache, `youtubeVideos` provenance, API, or opt-in watch fallback."""
    vid = str(video_id or "").strip()
    if not vid:
        return ""
    if cache is not None and vid in cache:
        return cache[vid]

    desc = ""
    if yt_provenance and vid in yt_provenance:
        desc = str(yt_provenance[vid].get("rawDescription") or "")
    if not desc and yt_api_client is not None:
        try:
            rows = yt_api_client.fetch_videos_batch([vid])
            if rows:
                desc = str(rows[0].get("rawDescription") or "")
        except Exception:
            desc = ""
    if not desc and allow_watch_fallback and not (circuit_state and circuit_state.get("tripped")):
        if sleep_sec > 0:
            time.sleep(max(1.0, sleep_sec) if watch_fetcher is None else sleep_sec)
        try:
            if watch_fetcher is not None:
                desc = watch_fetcher(vid)
            else:
                desc = fetch_youtube_description_via_watch_page(vid, raise_on_rate_limit=True)
        except WatchFallbackRateLimitError:
            if circuit_state is not None:
                circuit_state["tripped"] = True
            desc = ""
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 403) and circuit_state is not None:
                circuit_state["tripped"] = True
            desc = ""
        except Exception:
            desc = ""

    if cache is not None and (desc or not allow_watch_fallback or not (circuit_state and circuit_state.get("tripped"))):
        cache[vid] = desc
    return desc


def prefetch_youtube_descriptions_batch(
    video_ids: Sequence[str],
    *,
    yt_provenance: Mapping[str, Mapping[str, Any]] | None = None,
    yt_api_client: yt_sync.YouTubeApiClient | None = None,
    cache: dict[str, str] | None = None,
) -> dict[str, str]:
    """Batch-fetch missing descriptions via YouTube Data API (50 videos per quota unit)."""
    resolved = cache if cache is not None else {}
    pending: list[str] = []
    for raw_vid in video_ids:
        vid = str(raw_vid or "").strip()
        if not vid or vid in resolved:
            continue
        if yt_provenance and vid in yt_provenance:
            d = str(yt_provenance[vid].get("rawDescription") or "")
            if d:
                resolved[vid] = d
                continue
        pending.append(vid)

    if pending and yt_api_client is not None:
        try:
            for row in yt_api_client.fetch_videos_batch(pending):
                rvid = str(row.get("videoId") or "").strip()
                if rvid:
                    resolved[rvid] = str(row.get("rawDescription") or "")
        except Exception:
            pass
    return resolved


def load_sssmc_seed_index(seed_path: Path = DEFAULT_SSSMC_URLS_PATH) -> list[dict[str, Any]]:
    """Load SSS Media Centre Bhajan A Day URL slugs for cross-reference hints."""
    if not seed_path.exists():
        return []
    entries: list[dict[str, Any]] = []
    for raw_line in seed_path.read_text(encoding="utf-8").splitlines():
        url = raw_line.strip()
        if not url or url.startswith("#"):
            continue
        parsed = urllib.parse.urlsplit(url)
        slug = parsed.path.rstrip("/").split("/")[-1]
        clean_slug = re.sub(r"-[a-f0-9]{24}$", "", slug)
        title_guess = re.sub(r"[-_]+", " ", clean_slug).strip()
        skels = tuple(phonetics.indic_phrase_skeleton_tokens(title_guess))
        entries.append(
            {
                "url": url,
                "slug": clean_slug,
                "titleGuess": title_guess,
                "skelTokens": frozenset(skels),
                "flatSkel": "".join(skels),
            }
        )
    return entries


def find_sssmc_seed_candidates(
    title: str,
    seed_entries: Sequence[Mapping[str, Any]],
    *,
    min_score: float = 0.80,
) -> list[dict[str, Any]]:
    if not title or not seed_entries:
        return []
    q_toks = phonetics.indic_phrase_skeleton_tokens(title)
    if not q_toks:
        return []
    q_set = frozenset(q_toks)
    matches: list[dict[str, Any]] = []
    for item in seed_entries:
        c_set = item.get("skelTokens") or frozenset()
        if not (q_set & c_set):
            continue
        score = phonetics.compute_indic_title_similarity(title, str(item.get("titleGuess") or ""))
        if score >= min_score:
            matches.append({"url": item["url"], "slug": item["slug"], "score": round(score, 4)})
    matches.sort(key=lambda m: -float(m["score"]))
    return matches[:3]


def _search_sss_youtube_api(
    yt_api_client: yt_sync.YouTubeApiClient,
    query_title: str,
    *,
    max_results: int = 5,
) -> list[dict[str, Any]]:
    clean_q = phonetics.sanitize_title(query_title) or query_title
    if not clean_q:
        return []
    data = yt_api_client._get_json(  # noqa: SLF001
        "search",
        {
            "part": "snippet",
            "channelId": yt_sync.SSS_BHAJANS_CHANNEL_ID,
            "q": clean_q,
            "type": "video",
            "maxResults": max_results,
        },
        quota_cost=100,
    )
    video_ids = [
        str((item.get("id") or {}).get("videoId") or "").strip()
        for item in (data.get("items") or [])
        if isinstance(item, Mapping)
    ]
    video_ids = [v for v in video_ids if v]
    if not video_ids:
        return []
    return yt_api_client.fetch_videos_batch(video_ids)


def find_sss_youtube_matches(
    title: str,
    ref_lines: Sequence[str],
    *,
    existing_video_ids: Iterable[str] = (),
    sss_provenance_rows: Sequence[Mapping[str, Any]] = (),
    yt_api_client: yt_sync.YouTubeApiClient | None = None,
    search_budget: dict[str, int] | None = None,
    desc_cache: dict[str, str] | None = None,
    allow_watch_fallback: bool = False,
    circuit_state: dict[str, bool] | None = None,
    watch_fetcher: Callable[[str], str] | None = None,
) -> list[dict[str, Any]]:
    """Find SSS Bhajans YouTube recordings matching `title` and confirmed by lyrics proximity."""
    if not title:
        return []
    existing_vids = {str(v).strip() for v in existing_video_ids if str(v).strip()}
    q_toks = set(phonetics.indic_phrase_skeleton_tokens(title))
    if not q_toks:
        return []

    candidate_rows: dict[str, dict[str, Any]] = {}
    for row in sss_provenance_rows:
        vid = str(row.get("videoId") or "").strip()
        if not vid or vid in existing_vids:
            continue
        if str(row.get("classification") or "single") == "volume":
            continue
        raw_t = str(row.get("cleanedTitle") or row.get("rawTitle") or "").strip()
        if not raw_t:
            continue
        t_toks = set(phonetics.indic_phrase_skeleton_tokens(raw_t))
        if not (q_toks & t_toks):
            continue
        t_sim = max(
            phonetics.compute_title_similarity(title, raw_t),
            phonetics.compute_indic_title_similarity(title, raw_t),
        )
        if t_sim >= 0.72:
            candidate_rows[vid] = dict(row)

    # Optional targeted API search only when provenance didn't surface a hit and budget remains
    if not candidate_rows and yt_api_client is not None and search_budget is not None:
        if search_budget.get("remaining", 0) > 0:
            search_budget["remaining"] -= 1
            try:
                for row in _search_sss_youtube_api(yt_api_client, title):
                    vid = str(row.get("videoId") or "").strip()
                    if not vid or vid in existing_vids:
                        continue
                    cls = yt_sync.classify_youtube_video(
                        str(row.get("rawTitle") or ""),
                        str(row.get("rawDescription") or ""),
                        int(row.get("durationSec") or 0),
                    )
                    if cls["classification"] == "volume" or cls["trackType"] != "bhajan":
                        continue
                    candidate_rows[vid] = {**row, "cleanedTitle": cls["cleanedTitle"]}
            except Exception:
                pass

    verified: list[dict[str, Any]] = []
    for vid, row in candidate_rows.items():
        cleaned_t = str(
            row.get("cleanedTitle")
            or yt_sync.clean_youtube_display_title(str(row.get("rawTitle") or ""))
            or title
        ).strip()
        tt = yt_sync.classify_track_type(cleaned_t, str(row.get("rawDescription") or ""))
        if tt != "bhajan":
            continue
        desc = str(row.get("rawDescription") or "")
        if not desc:
            desc = fetch_youtube_video_description(
                vid,
                yt_api_client=yt_api_client,
                allow_watch_fallback=allow_watch_fallback,
                circuit_state=circuit_state,
                cache=desc_cache,
                watch_fetcher=watch_fetcher,
            )
        sss_lines = yt_sync.extract_mandir_lyrics(desc)
        t_sim = max(
            phonetics.compute_title_similarity(title, cleaned_t),
            phonetics.compute_indic_title_similarity(title, cleaned_t),
        )
        if len(sss_lines) < 2 or len(ref_lines) < 2:
            continue
        lyr_indic = phonetics.compute_indic_lyrics_similarity(ref_lines[:24], sss_lines[:24])
        lyr_std = phonetics.compute_lyrics_overlap(ref_lines[:24], sss_lines[:24])
        lyr_sim = max(lyr_indic, lyr_std)
        if lyr_sim >= 0.70 or (lyr_sim >= 0.65 and t_sim >= 0.88):
            recording = {
                "id": f"yt_{vid}",
                "label": f"SSS Bhajans: {cleaned_t}",
                "collection": "youtube_sss_bhajans",
                "externalUrl": f"https://www.youtube.com/watch?v={vid}",
                "youtubeVideoId": vid,
                "embeddable": bool(row.get("embeddable", True)),
                "channelId": str(row.get("channelId") or yt_sync.SSS_BHAJANS_CHANNEL_ID),
                "durationSec": int(row.get("durationSec") or 0),
                "matchScore": round(lyr_sim, 4),
                "matchMethod": "sss_youtube_lyrics_proximity",
                "lastVerifiedAt": yt_sync.utc_now_iso(),
            }
            verified.append(
                {
                    "recording": recording,
                    "lyricsSim": round(lyr_sim, 4),
                    "titleSim": round(t_sim, 4),
                    "linesCount": len(sss_lines),
                    "meaning": yt_sync.extract_youtube_meaning(desc),
                }
            )
    verified.sort(key=lambda item: (-float(item["lyricsSim"]), -float(item["titleSim"])))
    return verified


def _extract_first_line_from_index_entry(entry: Mapping[str, Any]) -> str:
    # shard searchText starts with title + deity + raga + lyric lines; using title + searchText helps shortlist
    return str(entry.get("searchText") or "").strip()


_SHORTLIST_STOPWORDS = frozenset(
    {
        "sai",
        "ram",
        "rama",
        "sri",
        "hari",
        "om",
        "baba",
        "jaya",
        "jai",
        "siva",
        "shiva",
        "krsna",
        "krishna",
        "devi",
        "guru",
        "nama",
        "namah",
        "bolo",
        "bajo",
        "bhajo",
        "sathya",
        "satya",
        "ma",
        "mata",
        "he",
        "hey",
    }
)


class _CatalogShortlister:
    """Fast Indic-skeleton shortlister against all vocal lyrics-bearing catalog entries."""

    def __init__(self, entries: Sequence[Mapping[str, Any]]) -> None:
        self.rows: list[tuple[dict[str, Any], str, frozenset[str], frozenset[str]]] = []
        for raw in entries:
            e = dict(raw)
            title = str(e.get("title") or "").strip()
            if not title:
                continue
            skels = phonetics.indic_phrase_skeleton_tokens(title)
            flat = "".join(skels)
            tset = frozenset(skels)
            search_skels = frozenset(
                tok
                for tok in phonetics.indic_phrase_skeleton_tokens(_extract_first_line_from_index_entry(e)[:260])
                if len(tok) >= 4 and tok not in _SHORTLIST_STOPWORDS
            )
            self.rows.append((e, flat, tset, search_skels))

    def shortlist(self, query_title: str, *, exclude_id: str = "", limit: int = 8) -> list[dict[str, Any]]:
        q_toks = phonetics.indic_phrase_skeleton_tokens(query_title)
        if not q_toks:
            return []
        q_set = frozenset(q_toks)
        q_inf = frozenset(t for t in q_toks if len(t) >= 4 and t not in _SHORTLIST_STOPWORDS)
        q_flat = "".join(q_toks)
        scored: list[tuple[float, int, dict[str, Any]]] = []

        for entry, c_flat, c_tset, c_search_inf in self.rows:
            cid = str(entry.get("id") or "")
            if not cid or cid == exclude_id:
                continue
            shared_title = len(q_set & c_tset)
            shared_inf = len(q_inf & c_search_inf) if q_inf else 0
            jacc = shared_title / max(1, len(q_set | c_tset))
            prefix_hit = (
                bool(q_flat and c_flat)
                and (q_flat.startswith(c_flat) or c_flat.startswith(q_flat) or c_flat in q_flat or q_flat in c_flat)
                and min(len(q_flat), len(c_flat)) >= 8
            )
            if jacc < 0.30 and not prefix_hit and shared_inf < 3:
                continue
            best_t = phonetics.compute_indic_title_similarity(query_title, str(entry.get("title") or ""))
            if prefix_hit:
                best_t = max(best_t, 0.72)
            if shared_inf >= 3:
                best_t = max(best_t, 0.62)
            if best_t < 0.58:
                continue
            auth_bonus = 1 if str(entry.get("metadataSource") or "") in CANONICAL_AUTHORITATIVE_SOURCES else 0
            scored.append((best_t, auth_bonus, entry))

        scored.sort(key=lambda item: (-item[0], -item[1], str(item[2].get("id") or "")))
        return [{**item[2], "_shortlistScore": round(item[0], 4)} for item in scored[:limit]]


def _source_outranked_by_target(source_doc: Mapping[str, Any], target_doc: Mapping[str, Any]) -> bool:
    """Ensure canonical Sai Rhythms / SSSMC / richer targets outrank YouTube stubs."""
    canon_doc, _ = cd.choose_canonical_target(source_doc, target_doc)
    canon_id = str(canon_doc.get("id") or canon_doc.get("slug") or "")
    tgt_id = str(target_doc.get("id") or target_doc.get("slug") or "")
    if canon_id == tgt_id:
        return True
    src_meta = str(source_doc.get("metadataSource") or "")
    tgt_meta = str(target_doc.get("metadataSource") or "")
    return tgt_meta in CANONICAL_AUTHORITATIVE_SOURCES and src_meta not in CANONICAL_AUTHORITATIVE_SOURCES


def _build_in_place_hydration_patch(
    source_doc: Mapping[str, Any],
    *,
    resolved_title: str,
    yt_lines: Sequence[str],
    yt_meaning: str | None,
    discovered_sss_recordings: Sequence[Mapping[str, Any]],
    match_status: str,
    match_candidates: Sequence[Mapping[str, Any]],
    now_iso: str,
) -> tuple[dict[str, Any], str | None, str]:
    src_id = str(source_doc.get("id") or source_doc.get("slug") or "").strip()
    existing_recs = list(source_doc.get("recordings") or []) + list(source_doc.get("addedRecordings") or [])
    ordered_recs, default_rec_id, rec_tier = ard.dedupe_and_order_recordings(
        existing_recs, list(discovered_sss_recordings)
    )

    patch: dict[str, Any] = {
        "updatedAt": now_iso,
        "matchStatus": match_status,
        "matchCandidates": list(match_candidates)[:3],
    }

    if not str(source_doc.get("title") or "").strip() and resolved_title:
        patch["title"] = resolved_title
    effective_title = str(patch.get("title") or source_doc.get("title") or resolved_title).strip()

    if not str(source_doc.get("slug") or "").strip() and src_id:
        patch["slug"] = src_id
    if not str(source_doc.get("deity") or "").strip() and effective_title:
        patch["deity"] = crawler.infer_deity(effective_title)
    if not str(source_doc.get("metadataSource") or "").strip():
        patch["metadataSource"] = _resolve_doc_metadata_source(source_doc)
    if not str(source_doc.get("sourceUrl") or "").strip():
        surl = _resolve_doc_source_url(source_doc)
        if surl:
            patch["sourceUrl"] = surl
    if not str(source_doc.get("trackType") or "").strip():
        patch["trackType"] = "bhajan"

    # Never overwrite existing authentic human-curated lyrics
    if not _has_curated_authentic_lyrics(source_doc) and len(yt_lines) >= 2:
        script = crawler.infer_script_kind(list(yt_lines), "Roman")
        patch["lyricsSets"] = [
            {
                "language": "Roman",
                "script": script,
                "lines": list(yt_lines),
            }
        ]
        patch["lyricsMissing"] = False
    elif not _has_curated_authentic_lyrics(source_doc):
        patch["lyricsMissing"] = True

    if not str(source_doc.get("meaning") or "").strip() and yt_meaning:
        patch["meaning"] = yt_meaning

    if ordered_recs:
        patch["recordings"] = ordered_recs
        patch["addedRecordings"] = []
        if default_rec_id:
            patch["defaultRecordingId"] = default_rec_id

    preview = {**source_doc, **patch}
    patch["missingFields"] = crawler.compute_missing_bhajan_fields(preview)
    return patch, default_rec_id, rec_tier


def evaluate_missing_lyrics_entry(
    source_doc: Mapping[str, Any],
    *,
    yt_description: str = "",
    candidate_docs: Sequence[Mapping[str, Any]] = (),
    do_not_merge_pairs: set[str] | frozenset[str] = frozenset(),
    sss_provenance_rows: Sequence[Mapping[str, Any]] = (),
    yt_api_client: yt_sync.YouTubeApiClient | None = None,
    search_budget: dict[str, int] | None = None,
    desc_cache: dict[str, str] | None = None,
    allow_watch_fallback: bool = False,
    circuit_state: dict[str, bool] | None = None,
    watch_fetcher: Callable[[str], str] | None = None,
    sssmc_seed_entries: Sequence[Mapping[str, Any]] = (),
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Evaluate one missing-lyrics bhajan for multi-source merge or in-place hydration."""
    ts_now = now_iso or crawler.utc_now_iso()
    src_id = str(source_doc.get("id") or source_doc.get("slug") or "").strip()
    resolved_title = _resolve_doc_title(source_doc)
    src_meta = _resolve_doc_metadata_source(source_doc)
    was_headless = not str(source_doc.get("title") or "").strip()

    if _has_curated_authentic_lyrics(source_doc):
        return {
            "action": ACTION_ALREADY_COMPLETE,
            "reason": "already_has_authentic_lyrics",
            "sourceId": src_id,
            "sourceTitle": resolved_title,
        }

    yt_lines = yt_sync.extract_mandir_lyrics(yt_description)
    yt_meaning = yt_sync.extract_youtube_meaning(yt_description)
    sssmc_seeds = find_sssmc_seed_candidates(resolved_title, sssmc_seed_entries)

    # Check SSS Bhajans YouTube for matching videos when we have lyrics to verify proximity against
    discovered_sss_recs: list[dict[str, Any]] = []
    if len(yt_lines) >= 2 and (sss_provenance_rows or (yt_api_client is not None and search_budget)):
        sss_hits = find_sss_youtube_matches(
            resolved_title,
            yt_lines,
            existing_video_ids=_extract_all_youtube_video_ids(source_doc),
            sss_provenance_rows=sss_provenance_rows,
            yt_api_client=yt_api_client,
            search_budget=search_budget,
            desc_cache=desc_cache,
            allow_watch_fallback=allow_watch_fallback,
            circuit_state=circuit_state,
            watch_fetcher=watch_fetcher,
        )
        for hit in sss_hits[:2]:
            discovered_sss_recs.append(hit["recording"])
            if not yt_meaning and hit.get("meaning"):
                yt_meaning = hit["meaning"]

    # Build a clean virtual representation of the source for comparison & patching
    virtual_src: dict[str, Any] = {
        **dict(source_doc),
        "id": src_id,
        "slug": str(source_doc.get("slug") or src_id).strip() or src_id,
        "title": resolved_title,
        "metadataSource": src_meta,
        "recordings": list(source_doc.get("recordings") or []) + discovered_sss_recs,
    }
    if not str(virtual_src.get("sourceUrl") or "").strip():
        surl = _resolve_doc_source_url(source_doc)
        if surl:
            virtual_src["sourceUrl"] = surl
    if len(yt_lines) >= 2:
        virtual_src["lyricsSets"] = [
            {
                "language": "Roman",
                "script": crawler.infer_script_kind(yt_lines, "Roman"),
                "lines": yt_lines,
            }
        ]
        virtual_src["lyricsMissing"] = False
    if yt_meaning and not str(virtual_src.get("meaning") or "").strip():
        virtual_src["meaning"] = yt_meaning

    # Score against every eligible candidate catalog doc
    prep_src = cd.prepare_bhajan(virtual_src)
    scored_cands: list[dict[str, Any]] = []
    if prep_src is not None:
        src_raga_raw = str((virtual_src.get("raga") or {}).get("name") or "").strip() if isinstance(virtual_src.get("raga"), Mapping) else ""
        src_lang = ard._infer_doc_language(virtual_src)  # noqa: SLF001
        for cand_doc in candidate_docs:
            tgt_id = str(cand_doc.get("id") or cand_doc.get("slug") or "").strip()
            if not tgt_id or tgt_id == src_id:
                continue
            dnm_key = phonetics.make_do_not_merge_key(src_id, tgt_id)
            if dnm_key in do_not_merge_pairs:
                continue
            if src_id in set(cand_doc.get("doNotMergeWith") or []) or tgt_id in set(source_doc.get("doNotMergeWith") or []):
                continue
            if ard._resolve_track_type(cand_doc) != "bhajan":  # noqa: SLF001
                continue
            prep_tgt = cd.prepare_bhajan(cand_doc)
            if prep_tgt is None or len(prep_tgt.roman_lines) == 0:
                continue

            metrics = ard._compute_lyrics_and_title_metrics(  # noqa: SLF001
                prep_src, prep_tgt, source_doc=virtual_src, target_doc=cand_doc
            )
            lyr_sim = metrics["lyricsSim"]
            body_sim = metrics["bodyLyricsSim"]
            title_prox = float(metrics["titleProx"] or 0.0)
            src_cnt = int(metrics["srcLinesCount"] or 0)
            tgt_cnt = int(metrics["tgtLinesCount"] or 0)

            raga_ok = cd._are_ragas_compatible(prep_src.raga_key, prep_tgt.raga_key)  # noqa: SLF001
            tgt_lang = ard._infer_doc_language(cand_doc)  # noqa: SLF001
            lang_ok = ard._are_languages_compatible(src_lang, tgt_lang)  # noqa: SLF001

            is_namavali_mismatch = (
                not metrics.get("oneLineRepeatMatch")
                and ((src_cnt == 1 and tgt_cnt >= 3) or (tgt_cnt == 1 and src_cnt >= 3))
            )
            if is_namavali_mismatch:
                continue

            body_ok = (body_sim is None) or (body_sim >= 0.45)
            # Composite ranking score prioritizes verified full-lyrics proximity when lyrics exist
            rank_score = (
                (0.75 * float(lyr_sim) + 0.25 * title_prox)
                if lyr_sim is not None
                else title_prox
            )
            scored_cands.append(
                {
                    "targetId": tgt_id,
                    "targetTitle": str(cand_doc.get("title") or tgt_id),
                    "targetDoc": cand_doc,
                    "targetSource": str(cand_doc.get("metadataSource") or ""),
                    "lyricsSim": lyr_sim,
                    "bodyLyricsSim": body_sim,
                    "titleProx": title_prox,
                    "srcLines": src_cnt,
                    "tgtLines": tgt_cnt,
                    "ragaOk": raga_ok,
                    "langOk": lang_ok,
                    "bodyOk": body_ok,
                    "oneLineRepeat": bool(metrics.get("oneLineRepeatMatch")),
                    "rankScore": round(rank_score, 4),
                    "srcRagaRaw": src_raga_raw,
                }
            )

    scored_cands.sort(key=lambda c: (-float(c["rankScore"]), -float(c["titleProx"]), c["targetId"]))

    # Case A: We have lyrics from YouTube description (>= 2 lines)
    if len(yt_lines) >= 2:
        auto_eligible = [
            c
            for c in scored_cands
            if c["lyricsSim"] is not None
            and c["ragaOk"]
            and c["langOk"]
            and c["bodyOk"]
            and _source_outranked_by_target(virtual_src, c["targetDoc"])
            and (
                float(c["lyricsSim"]) >= 0.72
                or (float(c["lyricsSim"]) >= 0.65 and float(c["titleProx"]) >= 0.88)
            )
        ]

        if auto_eligible:
            winner = auto_eligible[0]
            runner_up = auto_eligible[1] if len(auto_eligible) > 1 else None
            ambiguous_multi = bool(
                runner_up is not None
                and abs(float(winner["rankScore"]) - float(runner_up["rankScore"])) < 0.12
            )
            if not ambiguous_multi:
                tgt_doc = winner["targetDoc"]
                tgt_id = winner["targetId"]
                target_patch, default_rec_id, rec_tier, alias_doc = ard._build_merged_target_patch(  # noqa: SLF001
                    virtual_src, tgt_doc, now_iso=ts_now
                )
                # Ensure all discovered recordings + SSS defaults follow priority strictly
                lyr_val = float(winner["lyricsSim"])
                title_val = float(winner["titleProx"])
                lyr_note = (
                    f"lyrics={lyr_val:.2f} ({winner['srcLines']}L/{winner['tgtLines']}L), "
                    f"title={title_val:.2f}"
                )
                return {
                    "action": ACTION_AUTO_MERGE_TO_CATALOG,
                    "reason": "youtube_sairhythms_lyrics_proximity_merge",
                    "sourceId": src_id,
                    "sourceTitle": resolved_title,
                    "wasHeadless": was_headless,
                    "extractedLinesCount": len(yt_lines),
                    "targetId": tgt_id,
                    "targetTitle": str(target_patch.get("title") or winner["targetTitle"]),
                    "targetSource": winner["targetSource"],
                    "lyricsSim": lyr_val,
                    "bodyLyricsSim": winner["bodyLyricsSim"],
                    "titleProx": title_val,
                    "defaultRecordingId": default_rec_id,
                    "defaultRecordingTier": rec_tier,
                    "discoveredSssVideos": [r["youtubeVideoId"] for r in discovered_sss_recs if r.get("youtubeVideoId")],
                    "sssmcSeeds": sssmc_seeds,
                    "targetPatch": target_patch,
                    "aliasDoc": alias_doc,
                    "resolutionSummary": f"Merge -> `{tgt_id}` ({lyr_note}; default={rec_tier}: `{default_rec_id}`)",
                    "logEntry": {
                        "id": f"enrich_merge_{src_id}_{tgt_id}",
                        "decision": "merged",
                        "sourceBhajanId": src_id,
                        "sourceTitle": resolved_title,
                        "targetBhajanId": tgt_id,
                        "targetTitle": str(target_patch.get("title") or winner["targetTitle"]),
                        "candidateScore": lyr_val,
                        "candidateReason": "youtube_sairhythms_lyrics_proximity",
                        "defaultRecordingId": default_rec_id,
                        "combinedRecordingCount": len(target_patch.get("recordings") or []),
                        "adminNote": f"Missing-lyrics auto-reconcile ({lyr_note}; default={rec_tier})",
                        "reviewerEmail": AUTO_REVIEWER_EMAIL,
                        "decidedAt": ts_now,
                        "storageSource": "missing_lyrics_enricher",
                    },
                }

        # Borderline proximity or multiple competing high-proximity targets -> hydrate lyrics AND queue review
        review_cands = [
            c
            for c in scored_cands
            if c["langOk"]
            and (
                (
                    c["lyricsSim"] is not None
                    and float(c["lyricsSim"]) >= 0.45
                    and (float(c["titleProx"]) >= 0.65 or float(c["lyricsSim"]) >= 0.72)
                )
            )
        ]
        if review_cands:
            match_cands = [
                {
                    "targetBhajanId": c["targetId"],
                    "targetTitle": c["targetTitle"],
                    "score": float(c["lyricsSim"] if c["lyricsSim"] is not None else c["titleProx"]),
                    "reason": (
                        "different_raga"
                        if not c["ragaOk"]
                        else ("multiple_high_proximity_targets" if len(auto_eligible) > 1 else "moderate_lyrics_proximity")
                    ),
                }
                for c in review_cands[:3]
            ]
            patch, default_rec_id, rec_tier = _build_in_place_hydration_patch(
                source_doc,
                resolved_title=resolved_title,
                yt_lines=yt_lines,
                yt_meaning=yt_meaning,
                discovered_sss_recordings=discovered_sss_recs,
                match_status="needs_verification",
                match_candidates=match_cands,
                now_iso=ts_now,
            )
            top = review_cands[0]
            return {
                "action": ACTION_HYDRATE_AND_QUEUE_REVIEW,
                "reason": match_cands[0]["reason"],
                "sourceId": src_id,
                "sourceTitle": resolved_title,
                "wasHeadless": was_headless,
                "extractedLinesCount": len(yt_lines),
                "targetId": top["targetId"],
                "targetTitle": top["targetTitle"],
                "lyricsSim": top["lyricsSim"],
                "titleProx": top["titleProx"],
                "defaultRecordingId": default_rec_id,
                "defaultRecordingTier": rec_tier,
                "discoveredSssVideos": [r["youtubeVideoId"] for r in discovered_sss_recs if r.get("youtubeVideoId")],
                "sssmcSeeds": sssmc_seeds,
                "sourcePatch": patch,
                "resolutionSummary": f"Hydrate {len(yt_lines)}L + Queue Review vs `{top['targetId']}` (lyrics={top['lyricsSim']})",
            }

        # Distinct new bhajan -> hydrate lyrics/meaning/title/default in place
        patch, default_rec_id, rec_tier = _build_in_place_hydration_patch(
            source_doc,
            resolved_title=resolved_title,
            yt_lines=yt_lines,
            yt_meaning=yt_meaning,
            discovered_sss_recordings=discovered_sss_recs,
            match_status="verified",
            match_candidates=[],
            now_iso=ts_now,
        )
        return {
            "action": ACTION_HYDRATE_IN_PLACE,
            "reason": "hydrated_from_youtube_description",
            "sourceId": src_id,
            "sourceTitle": resolved_title,
            "wasHeadless": was_headless,
            "extractedLinesCount": len(yt_lines),
            "defaultRecordingId": default_rec_id,
            "defaultRecordingTier": rec_tier,
            "discoveredSssVideos": [r["youtubeVideoId"] for r in discovered_sss_recs if r.get("youtubeVideoId")],
            "sssmcSeeds": sssmc_seeds,
            "sourcePatch": patch,
            "resolutionSummary": f"Hydrate in-place ({len(yt_lines)}L; default={rec_tier}: `{default_rec_id}`)",
        }

    # Case B: No lyrics extractable -> never auto-merge blindly; repair headless fields & optionally queue review
    strong_title_cands = [
        c
        for c in scored_cands
        if c["langOk"] and float(c["titleProx"]) >= 0.85
    ]
    match_status = "needs_verification" if strong_title_cands else str(source_doc.get("matchStatus") or "unmatched")
    match_cands = [
        {
            "targetBhajanId": c["targetId"],
            "targetTitle": c["targetTitle"],
            "score": float(c["titleProx"]),
            "reason": "title_match_source_no_lyrics",
        }
        for c in strong_title_cands[:3]
    ]
    patch, default_rec_id, rec_tier = _build_in_place_hydration_patch(
        source_doc,
        resolved_title=resolved_title,
        yt_lines=(),
        yt_meaning=yt_meaning,
        discovered_sss_recordings=(),
        match_status=match_status,
        match_candidates=match_cands,
        now_iso=ts_now,
    )
    return {
        "action": ACTION_REPAIR_STUB_QUEUE_MANUAL,
        "reason": "title_candidate_needs_review" if strong_title_cands else "no_external_lyrics_found",
        "sourceId": src_id,
        "sourceTitle": resolved_title,
        "wasHeadless": was_headless,
        "extractedLinesCount": 0,
        "targetId": strong_title_cands[0]["targetId"] if strong_title_cands else None,
        "targetTitle": strong_title_cands[0]["targetTitle"] if strong_title_cands else None,
        "titleProx": strong_title_cands[0]["titleProx"] if strong_title_cands else None,
        "defaultRecordingId": default_rec_id,
        "defaultRecordingTier": rec_tier,
        "sssmcSeeds": sssmc_seeds,
        "sourcePatch": patch,
        "resolutionSummary": (
            f"Repair stub + Review vs `{strong_title_cands[0]['targetId']}` (title={strong_title_cands[0]['titleProx']:.2f})"
            if strong_title_cands
            else "No external lyrics; repaired stub metadata for manual/community entry"
        ),
    }


def _doc_needs_patch(doc: Mapping[str, Any], patch: Mapping[str, Any]) -> bool:
    for k, v in patch.items():
        if k == "updatedAt":
            continue
        if doc.get(k) != v:
            return True
    return False


def apply_decisions_firestore(
    fs_client: Any,
    decisions: Sequence[Mapping[str, Any]],
    *,
    existing_docs: Mapping[str, Mapping[str, Any]] | None = None,
    max_writes: int = DEFAULT_MAX_WRITES,
    clearance_log_path: Path = DEFAULT_CLEARANCE_LOG_PATH,
) -> dict[str, Any]:
    """Commit reconciliation/hydration decisions to Firestore and duplicate-clearance-log.jsonl."""
    writes = 0
    merged = 0
    hydrated_verified = 0
    hydrated_review = 0
    repaired_manual = 0
    skipped_unchanged = 0
    log_entries: list[dict[str, Any]] = []

    merged_source_ids = {
        str(d["sourceId"])
        for d in decisions
        if d.get("action") == ACTION_AUTO_MERGE_TO_CATALOG and d.get("sourceId")
    }

    batch = fs_client.batch()
    batch_ops = 0

    def _commit_if_needed(force: bool = False) -> None:
        nonlocal batch, batch_ops
        if batch_ops >= 350 or (force and batch_ops > 0):
            batch.commit()
            batch = fs_client.batch()
            batch_ops = 0

    for item in decisions:
        if writes >= max_writes:
            break
        action = str(item.get("action") or "")
        src_id = str(item.get("sourceId") or "").strip()
        if not src_id or action == ACTION_ALREADY_COMPLETE:
            continue

        if action == ACTION_AUTO_MERGE_TO_CATALOG:
            tgt_id = str(item.get("targetId") or "").strip()
            if not tgt_id or tgt_id in merged_source_ids:
                continue
            batch.set(
                fs_client.collection("bhajans").document(tgt_id),
                dict(item["targetPatch"]),
                merge=True,
            )
            batch_ops += 1
            writes += 1

            alias_doc = item.get("aliasDoc")
            if isinstance(alias_doc, Mapping) and alias_doc.get("id"):
                batch.set(
                    fs_client.collection("entityAliases").document(str(alias_doc["id"])),
                    dict(alias_doc),
                    merge=True,
                )
                batch_ops += 1
                writes += 1

            batch.delete(fs_client.collection("bhajans").document(src_id))
            batch_ops += 1
            writes += 1
            merged += 1
            if isinstance(item.get("logEntry"), Mapping):
                log_entries.append(dict(item["logEntry"]))
            _commit_if_needed()
        elif action in (
            ACTION_HYDRATE_IN_PLACE,
            ACTION_HYDRATE_AND_QUEUE_REVIEW,
            ACTION_REPAIR_STUB_QUEUE_MANUAL,
        ):
            patch = item.get("sourcePatch")
            if not isinstance(patch, Mapping):
                continue
            orig_doc = (existing_docs or {}).get(src_id)
            if orig_doc is not None and not _doc_needs_patch(orig_doc, patch):
                skipped_unchanged += 1
                continue
            batch.set(
                fs_client.collection("bhajans").document(src_id),
                dict(patch),
                merge=True,
            )
            batch_ops += 1
            writes += 1
            if action == ACTION_HYDRATE_IN_PLACE:
                hydrated_verified += 1
            elif action == ACTION_HYDRATE_AND_QUEUE_REVIEW:
                hydrated_review += 1
            else:
                repaired_manual += 1
            _commit_if_needed()

    _commit_if_needed(force=True)

    appended_logs = 0
    if log_entries and clearance_log_path:
        clearance_log_path.parent.mkdir(parents=True, exist_ok=True)
        existing_ids: set[str] = set()
        if clearance_log_path.exists():
            for raw in clearance_log_path.read_text(encoding="utf-8").splitlines():
                line = raw.strip()
                if not line:
                    continue
                try:
                    existing_ids.add(str(json.loads(line).get("id") or ""))
                except Exception:
                    pass
        with clearance_log_path.open("a", encoding="utf-8") as fh:
            for entry in log_entries:
                eid = str(entry.get("id") or "")
                if eid and eid in existing_ids:
                    continue
                fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
                appended_logs += 1

    return {
        "writes": writes,
        "merged": merged,
        "hydratedVerified": hydrated_verified,
        "hydratedReview": hydrated_review,
        "repairedManual": repaired_manual,
        "skippedUnchanged": skipped_unchanged,
        "clearanceLogsAppended": appended_logs,
    }


def _load_dataset_rest(
    *,
    project_id: str,
    limit: int = 0,
    search_sss_youtube: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], dict[str, dict[str, Any]], set[str], list[dict[str, Any]]]:
    base_url = f"https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents"
    meta_raw = _fetch_rest_json(f"{base_url}/catalogMeta/latest")
    meta = _decode_firestore_value({"mapValue": {"fields": meta_raw.get("fields") or {}}}) or {}
    shard_ids = list(meta.get("shardIds") or [])

    all_index_entries: list[dict[str, Any]] = []
    for sid in shard_ids:
        raw_shard = _fetch_rest_json(f"{base_url}/catalogIndexShards/{urllib.parse.quote(sid, safe='')}")
        shard = _decode_firestore_value({"mapValue": {"fields": raw_shard.get("fields") or {}}}) or {}
        all_index_entries.extend(shard.get("entries") or [])

    missing_entries = [
        e for e in all_index_entries if _is_missing_lyrics_entry(e) and not _is_special_entry(e)
    ]
    missing_entries.sort(key=lambda e: str(e.get("id") or ""))
    if limit > 0:
        missing_entries = missing_entries[:limit]

    with_lyrics_entries = [
        e for e in all_index_entries if not _is_missing_lyrics_entry(e) and not _is_special_entry(e)
    ]

    shortlister = _CatalogShortlister(with_lyrics_entries)
    shortlisted_by_source: dict[str, list[str]] = {}
    doc_ids_to_fetch: list[str] = []
    seen_ids: set[str] = set()

    for m in missing_entries:
        mid = str(m.get("id") or "").strip()
        if not mid:
            continue
        if mid not in seen_ids:
            seen_ids.add(mid)
            doc_ids_to_fetch.append(mid)
        cands = shortlister.shortlist(str(m.get("title") or mid), exclude_id=mid, limit=6)
        shortlisted_by_source[mid] = [str(c["id"]) for c in cands]
        for c in cands:
            cid = str(c["id"])
            if cid not in seen_ids:
                seen_ids.add(cid)
                doc_ids_to_fetch.append(cid)

    hydrated_docs: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=10) as ex:
        for did, doc in ex.map(lambda i: _fetch_bhajan_doc_rest(base_url, i), doc_ids_to_fetch):
            if doc is not None:
                hydrated_docs[did] = doc

    candidates_by_source: dict[str, list[dict[str, Any]]] = {}
    for mid, cids in shortlisted_by_source.items():
        candidates_by_source[mid] = [hydrated_docs[cid] for cid in cids if cid in hydrated_docs]

    dnm_pairs = ard._fetch_do_not_merge_pairs_rest(project_id)  # noqa: SLF001

    sss_provenance_rows: list[dict[str, Any]] = []
    if search_sss_youtube:
        for e in with_lyrics_entries:
            # Index entries can't provide youtube provenance directly; REST mode falls back to API/watch if requested
            pass

    missing_docs = [hydrated_docs[str(m["id"])] for m in missing_entries if str(m["id"]) in hydrated_docs]
    return missing_docs, hydrated_docs, candidates_by_source, dnm_pairs, sss_provenance_rows


def _load_dataset_firestore(
    fs_client: Any,
    *,
    limit: int = 0,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]], set[str], list[dict[str, Any]], dict[str, dict[str, Any]]]:
    all_docs: dict[str, dict[str, Any]] = {}
    for snap in fs_client.collection("bhajans").stream():
        if not snap.exists:
            continue
        d = snap.to_dict() or {}
        d.setdefault("id", snap.id)
        all_docs[snap.id] = d

    dnm_pairs: set[str] = set()
    for snap in fs_client.collection("doNotMergePairs").stream():
        d = snap.to_dict() or {}
        a = str(d.get("entityA") or "").strip()
        b = str(d.get("entityB") or "").strip()
        if a and b:
            dnm_pairs.add(phonetics.make_do_not_merge_key(a, b))

    yt_provenance: dict[str, dict[str, Any]] = {}
    sss_provenance_rows: list[dict[str, Any]] = []
    for snap in fs_client.collection("youtubeVideos").stream():
        if not snap.exists:
            continue
        yd = snap.to_dict() or {}
        vid = str(yd.get("videoId") or snap.id).strip()
        if not vid:
            continue
        yd.setdefault("videoId", vid)
        yt_provenance[vid] = yd
        if str(yd.get("channelId") or "") == yt_sync.SSS_BHAJANS_CHANNEL_ID:
            sss_provenance_rows.append(yd)

    missing_docs: list[dict[str, Any]] = []
    with_lyrics_index: list[dict[str, Any]] = []
    for doc_id, doc in all_docs.items():
        if ard._resolve_track_type(doc) != "bhajan":  # noqa: SLF001
            continue
        if _has_curated_authentic_lyrics(doc):
            title = _resolve_doc_title(doc)
            first_line = " ".join(sssmc._extract_roman_lines(doc)[:3])  # noqa: SLF001
            with_lyrics_index.append(
                {
                    "id": doc_id,
                    "title": title,
                    "searchText": f"{title} {first_line}",
                    "metadataSource": _resolve_doc_metadata_source(doc),
                }
            )
        else:
            missing_docs.append(doc)

    missing_docs.sort(key=lambda d: str(d.get("id") or ""))
    if limit > 0:
        missing_docs = missing_docs[:limit]

    shortlister = _CatalogShortlister(with_lyrics_index)
    candidates_by_source: dict[str, list[dict[str, Any]]] = {}
    for m in missing_docs:
        mid = str(m["id"])
        cands = shortlister.shortlist(_resolve_doc_title(m), exclude_id=mid, limit=6)
        candidates_by_source[mid] = [all_docs[str(c["id"])] for c in cands if str(c["id"]) in all_docs]

    return missing_docs, all_docs, candidates_by_source, dnm_pairs, sss_provenance_rows, yt_provenance


def run_enrichment(
    *,
    source: str = "rest",
    project_id: str = DEFAULT_FIRESTORE_PROJECT_ID,
    fetch_youtube_descriptions: bool = True,
    allow_watch_fallback: bool = False,
    search_sss_youtube: bool = False,
    max_yt_searches: int = 40,
    limit: int = 0,
    apply_changes: bool = False,
    publish_firestore: bool = False,
    max_writes: int = DEFAULT_MAX_WRITES,
    sssmc_urls_path: Path = DEFAULT_SSSMC_URLS_PATH,
    clearance_log_path: Path = DEFAULT_CLEARANCE_LOG_PATH,
) -> dict[str, Any]:
    """Run read-only `--dry-run` or live `--apply --publish-firestore` missing-lyrics reconciliation."""
    fs_client = None
    yt_provenance: dict[str, dict[str, Any]] = {}
    if source == "firestore" or publish_firestore:
        fs_client = yt_sync._init_firestore_client()  # noqa: SLF001
        missing_docs, existing_docs, candidates_by_source, dnm_pairs, sss_provenance_rows, yt_provenance = (
            _load_dataset_firestore(fs_client, limit=limit)
        )
    else:
        missing_docs, existing_docs, candidates_by_source, dnm_pairs, sss_provenance_rows = (
            _load_dataset_rest(
                project_id=project_id,
                limit=limit,
                search_sss_youtube=search_sss_youtube,
            )
        )

    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    yt_api_client = yt_sync.YouTubeApiClient(api_key) if api_key else None
    desc_cache: dict[str, str] = {}
    circuit_state: dict[str, bool] = {"tripped": False}
    if fetch_youtube_descriptions:
        vids = [
            vid
            for doc in missing_docs
            for vid in (_extract_primary_youtube_video_id(doc),)
            if vid
        ]
        prefetch_youtube_descriptions_batch(
            vids, yt_provenance=yt_provenance, yt_api_client=yt_api_client, cache=desc_cache
        )

    sssmc_seed_entries = load_sssmc_seed_index(sssmc_urls_path)
    search_budget = {"remaining": max(0, int(max_yt_searches)) if search_sss_youtube else 0}

    now_iso = crawler.utc_now_iso()
    decisions: list[dict[str, Any]] = []
    yt_descriptions_fetched = 0
    yt_lyrics_extracted = 0

    for doc in missing_docs:
        src_id = str(doc.get("id") or "")
        primary_vid = _extract_primary_youtube_video_id(doc)
        desc = ""
        if fetch_youtube_descriptions and primary_vid:
            desc = fetch_youtube_video_description(
                primary_vid,
                yt_provenance=yt_provenance,
                yt_api_client=yt_api_client,
                allow_watch_fallback=allow_watch_fallback,
                circuit_state=circuit_state,
                cache=desc_cache,
            )
            if desc:
                yt_descriptions_fetched += 1
        decision = evaluate_missing_lyrics_entry(
            doc,
            yt_description=desc,
            candidate_docs=candidates_by_source.get(src_id, ()),
            do_not_merge_pairs=dnm_pairs,
            sss_provenance_rows=sss_provenance_rows,
            yt_api_client=yt_api_client if search_sss_youtube else None,
            search_budget=search_budget,
            desc_cache=desc_cache,
            allow_watch_fallback=bool(fetch_youtube_descriptions and allow_watch_fallback),
            circuit_state=circuit_state,
            sssmc_seed_entries=sssmc_seed_entries,
            now_iso=now_iso,
        )
        if int(decision.get("extractedLinesCount") or 0) >= 2:
            yt_lyrics_extracted += 1
        decisions.append(decision)

    counts = Counter(str(d.get("action") or "") for d in decisions)
    reduced_missing_count = (
        counts[ACTION_AUTO_MERGE_TO_CATALOG]
        + counts[ACTION_HYDRATE_IN_PLACE]
        + counts[ACTION_HYDRATE_AND_QUEUE_REVIEW]
    )
    headless_repaired_count = sum(1 for d in decisions if d.get("wasHeadless"))
    title_cands_matched_count = sum(1 for d in decisions if d.get("targetId"))

    apply_summary: dict[str, Any] | None = None
    if apply_changes and publish_firestore and fs_client is not None:
        apply_summary = apply_decisions_firestore(
            fs_client,
            decisions,
            existing_docs=existing_docs,
            max_writes=max_writes,
            clearance_log_path=clearance_log_path,
        )

    return {
        "mode": "apply" if (apply_changes and publish_firestore) else "dry_run",
        "source": source,
        "totalMissingScanned": len(missing_docs),
        "headlessStubsDetected": headless_repaired_count,
        "titleCandidatesMatched": title_cands_matched_count,
        "ytDescriptionsFetched": yt_descriptions_fetched,
        "ytLyricsExtracted": yt_lyrics_extracted,
        "watchFallbackEnabled": allow_watch_fallback,
        "watchFallbackCircuitTripped": bool(circuit_state.get("tripped")),
        "missingLyricsResolvedCount": reduced_missing_count,
        "remainingMissingCount": counts[ACTION_REPAIR_STUB_QUEUE_MANUAL],
        "counts": dict(counts),
        "youtubeApiQuotaUsed": yt_api_client.quota_units_used if yt_api_client else 0,
        "applied": apply_summary,
        "decisions": decisions,
    }


def format_markdown_report(result: Mapping[str, Any], *, max_rows: int = 35) -> str:
    counts = result.get("counts") or {}
    lines = [
        "# Missing-Lyrics Multi-Source Enrichment Report",
        "",
        f"- **Mode**: `{result.get('mode')}` (`--source {result.get('source')}`)",
        f"- **Total Missing-Lyrics Vocal Scanned**: {result.get('totalMissingScanned', 0)}",
        f"- **YouTube Descriptions Fetched**: {result.get('ytDescriptionsFetched', 0)}",
        f"- **YouTube Lyrics Extracted**: {result.get('ytLyricsExtracted', 0)}",
        f"- **Total Missing-Lyrics Entries Resolved**: **{result.get('missingLyricsResolvedCount', 0)}**",
        f"- **Remaining Missing-Lyrics Entries**: {result.get('remainingMissingCount', 0)}",
        "",
        "| Action | Count |",
        "| :--- | ---: |",
        f"| `AUTO_MERGE_TO_CATALOG` | {counts.get(ACTION_AUTO_MERGE_TO_CATALOG, 0)} |",
        f"| `HYDRATE_IN_PLACE` | {counts.get(ACTION_HYDRATE_IN_PLACE, 0)} |",
        f"| `HYDRATE_AND_QUEUE_REVIEW` | {counts.get(ACTION_HYDRATE_AND_QUEUE_REVIEW, 0)} |",
        f"| `REPAIR_STUB_QUEUE_MANUAL` | {counts.get(ACTION_REPAIR_STUB_QUEUE_MANUAL, 0)} |",
        "",
        "## Sample Decisions",
        "",
        "| Source Id | Title | Action | Lyrics / Title Prox | Summary |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]
    for item in (result.get("decisions") or [])[:max_rows]:
        src_id = str(item.get("sourceId") or "")
        title = str(item.get("sourceTitle") or "").replace("|", "/")
        act = str(item.get("action") or "")
        lsim = item.get("lyricsSim")
        tsim = item.get("titleProx")
        prox = f"L={lsim:.2f}" if isinstance(lsim, (int, float)) else "-"
        if isinstance(tsim, (int, float)):
            prox += f" / T={tsim:.2f}"
        summary = str(item.get("resolutionSummary") or "").replace("|", "/")
        lines.append(f"| `{src_id}` | {title} | `{act}` | {prox} | {summary} |")
    return "\n".join(lines) + "\n"


def _json_safe_summary(result: Mapping[str, Any]) -> dict[str, Any]:
    """Strip large patch dicts when serializing summary reports."""
    compact_decisions: list[dict[str, Any]] = []
    for d in result.get("decisions") or []:
        compact_decisions.append(
            {
                k: v
                for k, v in d.items()
                if k not in ("targetPatch", "sourcePatch", "aliasDoc", "logEntry")
            }
        )
    return {**dict(result), "decisions": compact_decisions}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Reconcile & enrich missing-lyrics vocal bhajans via YouTube/Sai Rhythms/SSSMC lyrics proximity."
    )
    parser.add_argument("--source", choices=("rest", "firestore"), default="rest")
    parser.add_argument("--project-id", default=DEFAULT_FIRESTORE_PROJECT_ID)
    parser.add_argument(
        "--fetch-youtube-descriptions",
        dest="fetch_youtube_descriptions",
        action="store_true",
        default=True,
    )
    parser.add_argument(
        "--no-fetch-youtube-descriptions",
        dest="fetch_youtube_descriptions",
        action="store_false",
    )
    parser.add_argument(
        "--allow-watch-fallback",
        action="store_true",
        default=False,
        help="Opt-in sequential YouTube watch-page HTML fallback with HTTP 429/403 circuit breaker when YOUTUBE_API_KEY & provenance are absent.",
    )
    parser.add_argument("--search-sss-youtube", action="store_true", default=False)
    parser.add_argument("--max-yt-searches", type=int, default=40)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--max-writes", type=int, default=DEFAULT_MAX_WRITES)
    parser.add_argument("--dry-run", action="store_true", default=True)
    parser.add_argument("--apply", action="store_true", default=False)
    parser.add_argument("--publish-firestore", action="store_true", default=False)
    parser.add_argument("--report-json", type=Path, default=None)
    parser.add_argument("--report-md", type=Path, default=None)
    parser.add_argument("--format", choices=("summary", "markdown", "json"), default="summary")
    args = parser.parse_args(argv)

    result = run_enrichment(
        source=args.source,
        project_id=args.project_id,
        fetch_youtube_descriptions=args.fetch_youtube_descriptions,
        allow_watch_fallback=args.allow_watch_fallback,
        search_sss_youtube=args.search_sss_youtube,
        max_yt_searches=args.max_yt_searches,
        limit=args.limit,
        apply_changes=args.apply,
        publish_firestore=args.publish_firestore,
        max_writes=args.max_writes,
    )

    if args.report_json is not None:
        args.report_json.parent.mkdir(parents=True, exist_ok=True)
        args.report_json.write_text(
            json.dumps(_json_safe_summary(result), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    if args.report_md is not None:
        args.report_md.parent.mkdir(parents=True, exist_ok=True)
        args.report_md.write_text(format_markdown_report(result, max_rows=160), encoding="utf-8")

    if args.format == "json":
        print(json.dumps(_json_safe_summary(result), indent=2, ensure_ascii=False))
    elif args.format == "markdown":
        print(format_markdown_report(result))
    else:
        counts = result["counts"]
        print(
            f"[missing-lyrics-enricher] mode={result['mode']} scanned={result['totalMissingScanned']} "
            f"headless={result.get('headlessStubsDetected', 0)} titleMatched={result.get('titleCandidatesMatched', 0)} "
            f"ytDesc={result['ytDescriptionsFetched']} ytLyrics={result['ytLyricsExtracted']} "
            f"resolved={result['missingLyricsResolvedCount']} remaining={result['remainingMissingCount']} "
            f"watchCircuitTripped={result.get('watchFallbackCircuitTripped', False)}"
        )
        if result["ytDescriptionsFetched"] == 0 and not os.environ.get("YOUTUBE_API_KEY"):
            print(
                "  [info] Running in local --source rest mode without YOUTUBE_API_KEY or firestore youtubeVideos access; "
                "full YouTube lyrics-proximity auto-merges activate when run with --source firestore + YOUTUBE_API_KEY (as in daily-catalog-sync.yml)."
            )
        for act in (
            ACTION_AUTO_MERGE_TO_CATALOG,
            ACTION_HYDRATE_IN_PLACE,
            ACTION_HYDRATE_AND_QUEUE_REVIEW,
            ACTION_REPAIR_STUB_QUEUE_MANUAL,
        ):
            print(f"  - {act}: {counts.get(act, 0)}")
        if result.get("applied"):
            print(f"  - applied: {json.dumps(result['applied'])}")
        for d in result["decisions"][:15]:
            print(f"  * {d.get('sourceId')} ({d.get('sourceTitle')}): {d.get('action')} -> {d.get('resolutionSummary')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
