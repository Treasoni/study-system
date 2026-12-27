import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"src"))
import candidate
sys.path.pop(0)


class ReviewedSource(unittest.TestCase):
    def test_snapshot_must_be_whole_and_match_separately_reviewed_digest(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(candidate, "ROOT_FILES", {"demo"}):
            root = Path(temp)
            tree = root/"source"
            tree.mkdir()
            sample = tree/"demo"
            sample.write_bytes(b"v1")
            manifest = root/"manifest.json"
            candidate.save(manifest, dict(count=1, files=[dict(
                path="demo", sha256=candidate.digest(sample), executable=False)]))
            expected = hashlib.sha256(manifest.read_bytes()).hexdigest()
            candidate.verified(root, expected, root/"copy")
            self.assertEqual((root/"copy"/"demo").read_bytes(), b"v1")
            with self.assertRaises(ValueError):
                candidate.verified(root, "0"*64)
            (tree/".env").write_bytes(b"extra")
            with self.assertRaises(ValueError):
                candidate.verified(root, expected)
            (tree/".env").unlink()
            sample.write_bytes(b"v2")
            with self.assertRaises(ValueError):
                candidate.verified(root, expected)
            sample.unlink()
            with self.assertRaises(ValueError):
                candidate.verified(root, expected)
            manifest.write_text(json.dumps({}))
            with self.assertRaises(ValueError):
                candidate.verified(root, expected)
