import unittest

from pool import choose_job


class QueueSelectionTests(unittest.TestCase):
    def setUp(self):
        self.run = {
            "id": 9001,
            "run_attempt": 2,
            "path": ".github/workflows/check.yml",
            "event": "pull_request",
            "head_branch": "feature",
            "head_sha": "a" * 40,
            "head_repository": {"full_name": "getyak/tormie", "private": True},
        }
        self.job = {
            "id": 9002,
            "status": "queued",
            "labels": ["getyak-linux-9001-2-check"],
            "created_at": "2026-11-24T13:00:00Z",
        }

    def pick(self):
        return choose_job("tormie", self.run, [self.job], {"check.yml": {"check"}})

    def test_matches_exact_attempt(self):
        self.assertEqual(self.pick().job, 9002)
        self.run["run_attempt"] += 1
        self.assertIsNone(self.pick())

    def test_rejects_fork_and_generic_labels(self):
        self.run["head_repository"]["full_name"] = "fork/tormie"
        self.assertIsNone(self.pick())
        self.run["head_repository"]["full_name"] = "getyak/tormie"
        self.job["labels"] = ["self-hosted"]
        self.assertIsNone(self.pick())

    def test_rejects_release_workflow_and_branch_push(self):
        self.run["path"] = ".github/workflows/testflight.yml"
        self.assertIsNone(self.pick())
        self.run["path"] = ".github/workflows/check.yml"
        self.run["event"] = "push"
        self.assertIsNone(self.pick())
        self.run["head_branch"] = "main"
        self.assertEqual(self.pick().job, 9002)


if __name__ == "__main__":
    unittest.main()
