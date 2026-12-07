import unittest
from datetime import datetime, timezone

from rollup_admin_metrics import aggregate_signed_in_user_metrics


class RollupAdminMetricsTests(unittest.TestCase):
    def test_aggregates_scripts_themes_and_recency_without_pii(self) -> None:
        now = datetime(2026, 12, 6, 12, 0, 0, tzinfo=timezone.utc)
        docs = [
            {
                "preferredScript": "telugu",
                "theme": "sacred-parchment",
                "updatedAt": "2026-12-05T10:00:00Z",
                "email": "should-never-appear@example.com",
                "uid": "uid-secret-1",
            },
            {
                "preferredScript": "Devanagari",
                "theme": "evening-sanctuary",
                "updatedAt": "2026-11-20T10:00:00Z",
            },
            {
                # Missing preferredScript defaults cleanly to 'roman'
                "theme": "sacred-parchment",
                "updatedAt": "2026-09-01T00:00:00Z",
            },
            {
                "preferredScript": "telugu",
                "updatedAt": "2026-12-06T11:30:00Z",
            },
        ]

        summary = aggregate_signed_in_user_metrics(docs, now=now)
        self.assertEqual(summary["updatedAt"], "2026-12-06T12:00:00Z")
        self.assertEqual(summary["totalUsers"], 4)
        self.assertEqual(summary["scriptCounts"], {"telugu": 2, "devanagari": 1, "roman": 1})
        self.assertEqual(
            summary["themeCounts"], {"sacred-parchment": 2, "evening-sanctuary": 1}
        )
        self.assertEqual(summary["activeLast7d"], 2)
        self.assertEqual(summary["activeLast30d"], 3)

        serialized = str(summary)
        self.assertNotIn("should-never-appear@example.com", serialized)
        self.assertNotIn("uid-secret-1", serialized)


if __name__ == "__main__":
    unittest.main()
