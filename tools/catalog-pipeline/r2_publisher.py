"""Zero-dependency Cloudflare R2 S3-compatible AWS SigV4 publisher for the catalog pipeline.

Implements the Phase 3 publish-before-manifest flow:
  1. Upload individual Bhajan JSONs (`bhajans/{id}.v{N}.json` + `bhajans/{id}.json`).
  2. Upload immutable `catalog/v{N}/index.json` and `catalog/v{N}/deva.json`.
  3. Verify HTTP 200 `HEAD` on `catalog/v{N}/index.json` and `catalog/v{N}/deva.json`.
  4. Atomically publish `meta.json` (`Cache-Control: public, max-age=30, s-maxage=30, stale-while-revalidate=60`).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Any, Mapping, Sequence


DEFAULT_R2_BUCKET = "bhajami-cdn"
IMMUTABLE_CC = "public, max-age=31536000, immutable"
META_CC = "public, max-age=30, s-maxage=30, stale-while-revalidate=60"
BHAJAN_LATEST_CC = "public, max-age=60, s-maxage=300, stale-while-revalidate=600"


@dataclass(frozen=True)
class R2Config:
    account_id: str
    access_key_id: str
    secret_access_key: str
    bucket_name: str = DEFAULT_R2_BUCKET
    public_base_url: str = "https://cdn.bhajamisai.app"

    @property
    def endpoint_host(self) -> str:
        return f"{self.account_id}.r2.cloudflarestorage.com"


def load_r2_config_from_env() -> R2Config | None:
    if os.environ.get("DISABLE_CLOUD_FIRESTORE_SYNC") == "1":
        return None
    account_id = os.environ.get("R2_ACCOUNT_ID", "").strip()
    access_key_id = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
    secret_access_key = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
    if not (account_id and access_key_id and secret_access_key):
        return None
    bucket = os.environ.get("R2_BUCKET_NAME", DEFAULT_R2_BUCKET).strip() or DEFAULT_R2_BUCKET
    public_url = (
        os.environ.get("NEXT_PUBLIC_CDN_BASE_URL")
        or os.environ.get("R2_PUBLIC_BASE_URL")
        or "https://cdn.bhajamisai.app"
    ).strip().rstrip("/")
    return R2Config(
        account_id=account_id,
        access_key_id=access_key_id,
        secret_access_key=secret_access_key,
        bucket_name=bucket,
        public_base_url=public_url,
    )


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _normalize_key(key: str) -> str:
    parts = [p for p in key.strip().lstrip("/").split("/") if p]
    return "/".join(parts)


def _json_default(obj: Any) -> Any:
    """Serialize Firestore DatetimeWithNanoseconds / datetime objects cleanly to ISO-8601 UTC."""
    if isinstance(obj, dt.datetime):
        if obj.tzinfo is None:
            return obj.replace(tzinfo=dt.timezone.utc).isoformat().replace("+00:00", "Z")
        return obj.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(obj, dt.date):
        return obj.isoformat()
    if hasattr(obj, "isoformat"):
        return str(obj.isoformat())
    return str(obj)


def _encode_object_path(bucket: str, key: str) -> str:
    segments = [bucket] + [p for p in _normalize_key(key).split("/") if p]
    return "/" + "/".join(urllib.parse.quote(seg, safe="-_.~") for seg in segments)


def sign_r2_request(
    *,
    method: str,
    key: str,
    config: R2Config,
    body: bytes = b"",
    content_type: str | None = None,
    cache_control: str | None = None,
    now: dt.datetime | None = None,
) -> tuple[str, dict[str, str]]:
    """Sign an S3-compatible Cloudflare R2 request using AWS SigV4."""
    ts = (now or dt.datetime.now(dt.timezone.utc)).astimezone(dt.timezone.utc)
    amz_date = ts.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = ts.strftime("%Y%m%d")
    region = "auto"
    service = "s3"

    payload_hash = _sha256_hex(body)
    canonical_uri = _encode_object_path(config.bucket_name, key)

    headers_to_sign: dict[str, str] = {
        "host": config.endpoint_host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    if content_type:
        headers_to_sign["content-type"] = content_type
    if cache_control:
        headers_to_sign["cache-control"] = cache_control

    sorted_keys = sorted(headers_to_sign.keys())
    canonical_headers = "".join(f"{k}:{headers_to_sign[k].strip()}\n" for k in sorted_keys)
    signed_headers = ";".join(sorted_keys)

    canonical_request = "\n".join(
        [
            method.upper(),
            canonical_uri,
            "",
            canonical_headers,
            signed_headers,
            payload_hash,
        ]
    )
    credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            credential_scope,
            _sha256_hex(canonical_request.encode("utf-8")),
        ]
    )

    k_date = _hmac_sha256(f"AWS4{config.secret_access_key}".encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    k_signing = _hmac_sha256(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    authorization = (
        f"AWS4-HMAC-SHA256 Credential={config.access_key_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )

    out_headers = {
        "Authorization": authorization,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    if content_type:
        out_headers["Content-Type"] = content_type
    if cache_control:
        out_headers["Cache-Control"] = cache_control

    url = f"https://{config.endpoint_host}{canonical_uri}"
    return url, out_headers


def _send_r2_request(
    *,
    method: str,
    key: str,
    config: R2Config,
    body: bytes = b"",
    content_type: str | None = None,
    cache_control: str | None = None,
    timeout: float = 20.0,
    max_attempts: int = 4,
) -> int:
    last_exc: Exception | None = None
    for attempt in range(max(1, max_attempts)):
        url, headers = sign_r2_request(
            method=method,
            key=key,
            config=config,
            body=body,
            content_type=content_type,
            cache_control=cache_control,
        )
        req = urllib.request.Request(
            url,
            data=body if method.upper() == "PUT" else None,
            headers=headers,
            method=method.upper(),
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = int(resp.status)
                if status in (429, 500, 502, 503, 504) and attempt + 1 < max_attempts:
                    time.sleep(0.5 * (2**attempt))
                    continue
                return status
        except urllib.error.HTTPError as exc:
            status = int(exc.code)
            if status in (429, 500, 502, 503, 504) and attempt + 1 < max_attempts:
                time.sleep(0.5 * (2**attempt))
                continue
            return status
        except (urllib.error.URLError, OSError, TimeoutError) as exc:
            last_exc = exc
            if attempt + 1 < max_attempts:
                time.sleep(0.5 * (2**attempt))
                continue
            raise
    if last_exc is not None:
        raise last_exc
    return 500


def put_r2_object(
    key: str,
    body: bytes,
    content_type: str,
    cache_control: str,
    config: R2Config,
    timeout: float = 30.0,
) -> int:
    return _send_r2_request(
        method="PUT",
        key=key,
        config=config,
        body=body,
        content_type=content_type,
        cache_control=cache_control,
        timeout=timeout,
    )


def head_r2_object(key: str, config: R2Config, timeout: float = 15.0) -> int:
    return _send_r2_request(method="HEAD", key=key, config=config, timeout=timeout)


def delete_r2_object(key: str, config: R2Config, timeout: float = 20.0) -> int:
    return _send_r2_request(method="DELETE", key=key, config=config, timeout=timeout)


def get_r2_object(
    key: str,
    config: R2Config,
    timeout: float = 25.0,
    max_attempts: int = 4,
) -> tuple[int, bytes]:
    last_exc: Exception | None = None
    for attempt in range(max(1, max_attempts)):
        url, headers = sign_r2_request(method="GET", key=key, config=config)
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = int(resp.status)
                data = resp.read()
                if status in (429, 500, 502, 503, 504) and attempt + 1 < max_attempts:
                    time.sleep(0.5 * (2**attempt))
                    continue
                return status, data
        except urllib.error.HTTPError as exc:
            status = int(exc.code)
            if status in (429, 500, 502, 503, 504) and attempt + 1 < max_attempts:
                time.sleep(0.5 * (2**attempt))
                continue
            return status, b""
        except (urllib.error.URLError, OSError, TimeoutError) as exc:
            last_exc = exc
            if attempt + 1 < max_attempts:
                time.sleep(0.5 * (2**attempt))
                continue
            raise
    if last_exc is not None:
        raise last_exc
    return 500, b""


def extract_devanagari_pack_from_bhajans(
    bhajans: Sequence[Mapping[str, Any]],
) -> dict[str, list[str]]:
    """Build compact `bhajanId -> curated Devanagari lines` Tier-A2 lookup."""
    entries: dict[str, list[str]] = {}
    for bhajan in bhajans:
        bid = str(bhajan.get("id") or "").strip()
        if not bid or bhajan.get("lyricsMissing") is True:
            continue
        for lset in bhajan.get("lyricsSets") or []:
            if not isinstance(lset, Mapping):
                continue
            script = str(lset.get("script") or "").strip().lower()
            lines = [str(ln or "").strip() for ln in (lset.get("lines") or []) if str(ln or "").strip()]
            if not lines:
                continue
            has_deva = any("\u0900" <= ch <= "\u097F" for ln in lines for ch in ln)
            if script == "devanagari" or has_deva:
                entries[bid] = lines[:120]
                break
    return entries


def publish_catalog_to_r2(
    *,
    config: R2Config,
    version: int,
    updated_at: str,
    entries: Sequence[Mapping[str, Any]],
    bhajans: Sequence[Mapping[str, Any]],
    meta: Mapping[str, Any],
    upload_bhajans: bool = True,
    max_workers: int = 12,
    request_fn=_send_r2_request,
) -> dict[str, Any]:
    """Publish Tier-A1 index, Tier-A2 deva pack, individual bhajans, verify 200, then write meta.json."""
    index_key = f"catalog/v{version}/index.json"
    deva_entries = extract_devanagari_pack_from_bhajans(bhajans)
    deva_key = f"catalog/v{version}/deva.json" if deva_entries else None
    meta_key = "meta.json"

    bhajans_uploaded = 0
    if upload_bhajans and bhajans:
        def _upload_one(doc: Mapping[str, Any]) -> None:
            bid = str(doc.get("id") or "").strip()
            if not bid:
                return
            payload_bytes = json.dumps(
                {"bhajan": doc},
                ensure_ascii=False,
                separators=(",", ":"),
                default=_json_default,
            ).encode("utf-8")
            st = request_fn(
                method="PUT",
                key=f"bhajans/{bid}.v{version}.json",
                config=config,
                body=payload_bytes,
                content_type="application/json; charset=utf-8",
                cache_control=IMMUTABLE_CC,
            )
            if st < 200 or st >= 300:
                raise RuntimeError(f"R2 upload failed for bhajans/{bid}.v{version}.json (HTTP {st})")
            request_fn(
                method="PUT",
                key=f"bhajans/{bid}.json",
                config=config,
                body=payload_bytes,
                content_type="application/json; charset=utf-8",
                cache_control=BHAJAN_LATEST_CC,
            )

        with ThreadPoolExecutor(max_workers=max(1, max_workers)) as pool:
            futures = [pool.submit(_upload_one, b) for b in bhajans]
            for fut in as_completed(futures):
                fut.result()
                bhajans_uploaded += 1

    index_payload = {
        "generatedAt": updated_at,
        "version": version,
        "stats": meta.get("stats", {}),
        "entries": list(entries),
    }
    index_bytes = json.dumps(
        index_payload,
        ensure_ascii=False,
        separators=(",", ":"),
        default=_json_default,
    ).encode("utf-8")
    idx_status = request_fn(
        method="PUT",
        key=index_key,
        config=config,
        body=index_bytes,
        content_type="application/json; charset=utf-8",
        cache_control=IMMUTABLE_CC,
    )
    if idx_status < 200 or idx_status >= 300:
        raise RuntimeError(f"R2 upload failed for {index_key} (HTTP {idx_status})")

    if deva_key:
        deva_payload = {
            "version": version,
            "generatedAt": updated_at,
            "entries": deva_entries,
        }
        deva_bytes = json.dumps(
            deva_payload,
            ensure_ascii=False,
            separators=(",", ":"),
            default=_json_default,
        ).encode("utf-8")
        deva_status = request_fn(
            method="PUT",
            key=deva_key,
            config=config,
            body=deva_bytes,
            content_type="application/json; charset=utf-8",
            cache_control=IMMUTABLE_CC,
        )
        if deva_status < 200 or deva_status >= 300:
            raise RuntimeError(f"R2 upload failed for {deva_key} (HTTP {deva_status})")

    # Verify HEAD 200 BEFORE publishing meta.json
    head_idx = request_fn(method="HEAD", key=index_key, config=config)
    if head_idx < 200 or head_idx >= 300:
        raise RuntimeError(f"R2 verify HEAD failed for {index_key} (HTTP {head_idx})")
    if deva_key:
        head_deva = request_fn(method="HEAD", key=deva_key, config=config)
        if head_deva < 200 or head_deva >= 300:
            raise RuntimeError(f"R2 verify HEAD failed for {deva_key} (HTTP {head_deva})")

    meta_payload = {
        "version": version,
        "totalBhajans": len(entries),
        "indexHash": meta.get("indexHash", ""),
        "stats": meta.get("stats", {}),
        "changedBhajanIds": list(meta.get("changedBhajanIds") or [])[:200],
        "updatedAt": updated_at,
        "hasDevaPack": bool(deva_key),
        "indexPath": f"/{index_key}",
        **({"devaPath": f"/{deva_key}"} if deva_key else {}),
    }
    meta_bytes = json.dumps(
        meta_payload,
        ensure_ascii=False,
        separators=(",", ":"),
        default=_json_default,
    ).encode("utf-8")
    meta_status = request_fn(
        method="PUT",
        key=meta_key,
        config=config,
        body=meta_bytes,
        content_type="application/json; charset=utf-8",
        cache_control=META_CC,
    )
    if meta_status < 200 or meta_status >= 300:
        raise RuntimeError(f"R2 upload failed for {meta_key} (HTTP {meta_status})")

    return {
        "ok": True,
        "version": version,
        "bhajansUploaded": bhajans_uploaded,
        "indexKey": index_key,
        "devaKey": deva_key,
        "metaKey": meta_key,
        "devaCount": len(deva_entries),
    }
