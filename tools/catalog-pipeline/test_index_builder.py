import hashlib
import unittest
from pathlib import Path
import sys

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import index_builder  # noqa: E402


class TestIndexBuilderHash(unittest.TestCase):
    def test_compute_index_hash_matches_canonical_sha256_vector(self) -> None:
        entries = [
            {
                "id": "b-two",
                "title": "Shiva Shambho",
                "ragaName": "Bowli",
                "tempo": "Fast",
                "updatedAt": "2026-12-05T12:00:00Z",
            },
            {
                "id": "a-one",
                "title": "Aao Aao Nandalala",
                "ragaName": "Bhimpalasi",
                "tempo": "Medium",
                "updatedAt": "2026-12-05T10:00:00Z",
            },
        ]
        expected_canonical = (
            "a-one|Aao Aao Nandalala|Bhimpalasi|Medium|2026-12-05T10:00:00Z\n"
            "b-two|Shiva Shambho|Bowli|Fast|2026-12-05T12:00:00Z\n"
        )
        expected_hash = hashlib.sha256(expected_canonical.encode("utf-8")).hexdigest()[:16]

        actual = index_builder.compute_index_hash(entries)
        actual_reversed = index_builder.compute_index_hash(list(reversed(entries)))
        self.assertEqual(len(actual), 16)
        self.assertEqual(actual, expected_hash)
        self.assertEqual(actual_reversed, expected_hash)


if __name__ == "__main__":
    unittest.main()
