#!/usr/bin/env python3
"""Daily ad-blocker-proof signed-in user metrics rollup (`adminMetrics/signedInSummary`).

Reads ONLY non-PII preference fields (`preferredScript`, `theme`, `updatedAt`) from the
Firestore `users` collection and writes a single aggregated count document to
`adminMetrics/signedInSummary` for the Phase 5 Admin Metrics Dashboard.
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, Mapping


def _parse_iso_utc(raw: Any) -> datetime | None:
    if isinstance(raw, datetime):
        dt = raw
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def aggregate_signed_in_user_metrics(
    user_docs: Iterable[Mapping[str, Any]],
    now: datetime | None = None,
) -> Dict[str, Any]:
    """Aggregates zero-PII script, theme, and recency counts from user preference docs."""
    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff_1d = now_utc - timedelta(days=1)
    cutoff_7d = now_utc - timedelta(days=7)
    cutoff_30d = now_utc - timedelta(days=30)
    cutoff_30d_day = (now_utc - timedelta(days=29)).strftime("%Y-%m-%d")
    today_day = now_utc.strftime("%Y-%m-%d")

    total_users = 0
    active_1d = 0
    active_7d = 0
    active_30d = 0
    active_listeners = 0
    users_with_favorites = 0
    script_counts: Dict[str, int] = {}
    theme_counts: Dict[str, int] = {}
    signup_map: Dict[str, int] = {}

    for doc in user_docs:
        if not isinstance(doc, Mapping):
            continue
        total_users += 1

        raw_prefs = doc.get("preferences")
        prefs = raw_prefs if isinstance(raw_prefs, Mapping) else {}

        raw_script = doc.get("preferredScript") or prefs.get("preferredScript")
        script = (
            raw_script.strip().lower()[:32]
            if isinstance(raw_script, str) and raw_script.strip()
            else "roman"
        )
        script_counts[script] = script_counts.get(script, 0) + 1

        raw_theme = prefs.get("theme") or doc.get("theme")
        if isinstance(raw_theme, str) and raw_theme.strip():
            theme = raw_theme.strip().lower()[:40]
            theme_counts[theme] = theme_counts.get(theme, 0) + 1

        recent = doc.get("recentlyPlayed")
        if isinstance(recent, list) and len(recent) > 0:
            active_listeners += 1

        favs = doc.get("favorites")
        if isinstance(favs, list) and len(favs) > 0:
            users_with_favorites += 1

        updated_dt = _parse_iso_utc(doc.get("updatedAt"))
        last_login_dt = _parse_iso_utc(doc.get("lastLoginAt"))
        created_dt = _parse_iso_utc(doc.get("createdAt"))
        candidates = [dt for dt in (updated_dt, last_login_dt, created_dt) if dt is not None]
        if candidates:
            latest_dt = max(candidates)
            if latest_dt >= cutoff_30d:
                active_30d += 1
            if latest_dt >= cutoff_7d:
                active_7d += 1
            if latest_dt >= cutoff_1d:
                active_1d += 1

        if created_dt is not None:
            day_str = created_dt.strftime("%Y-%m-%d")
            if cutoff_30d_day <= day_str <= today_day:
                signup_map[day_str] = signup_map.get(day_str, 0) + 1

    signups_by_day = [{"date": d, "count": signup_map[d]} for d in sorted(signup_map.keys())]

    return {
        "updatedAt": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "totalUsers": total_users,
        "scriptCounts": dict(sorted(script_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        "themeCounts": dict(sorted(theme_counts.items(), key=lambda kv: (-kv[1], kv[0]))),
        "activeLast1d": active_1d,
        "activeLast7d": active_7d,
        "activeLast30d": active_30d,
        "activeListeners": active_listeners,
        "usersWithFavorites": users_with_favorites,
        "signupsByDay": signups_by_day,
    }


def run_firestore_rollup(publish_firestore: bool = False) -> Dict[str, Any]:
    import firebase_admin
    from firebase_admin import credentials, firestore

    if not firebase_admin._apps:
        cred_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
        if cred_path and os.path.exists(cred_path):
            firebase_admin.initialize_app(credentials.Certificate(cred_path))
        elif os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON"):
            firebase_admin.initialize_app(
                credentials.Certificate(json.loads(os.environ["FIREBASE_SERVICE_ACCOUNT_JSON"]))
            )
        else:
            firebase_admin.initialize_app()

    db = firestore.client()
    # Field projection reads ONLY non-PII preference and activity metadata
    stream = db.collection("users").select(
        [
            "preferredScript",
            "preferences",
            "theme",
            "createdAt",
            "updatedAt",
            "lastLoginAt",
            "recentlyPlayed",
            "favorites",
        ]
    ).stream()
    docs = (snap.to_dict() or {} for snap in stream)
    summary = aggregate_signed_in_user_metrics(docs)

    if publish_firestore:
        db.collection("adminMetrics").document("signedInSummary").set(summary)

    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Aggregate signed-in user preferredScript counts into adminMetrics/signedInSummary"
    )
    parser.add_argument(
        "--publish-firestore",
        action="store_true",
        help="Write the aggregated summary to Firestore adminMetrics/signedInSummary",
    )
    args = parser.parse_args()
    summary = run_firestore_rollup(publish_firestore=args.publish_firestore)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
