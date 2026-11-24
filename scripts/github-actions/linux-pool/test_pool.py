from pathlib import Path
import runpy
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


class JobHookTests(unittest.TestCase):
    def test_guards_exact_workflow_head_and_slot(self):
        namespace = runpy.run_path(str(Path(__file__).with_name("job-guard.py")))
        validate = namespace["validate"]
        policy = {
            "repository": "getyak/tormie", "workflow": ".github/workflows/check.yml",
            "run": 42, "attempt": 3, "slot": "check", "event": "pull_request", "head": "a" * 40,
        }
        repo = {"full_name": policy["repository"], "private": True}
        event = {
            "repository": repo,
            "pull_request": {"number": 15, "head": {"sha": policy["head"], "repo": repo},
                             "base": {"repo": repo}},
        }
        env = {
            "GITHUB_REPOSITORY": policy["repository"], "GITHUB_RUN_ID": "42",
            "GITHUB_RUN_ATTEMPT": "3", "GITHUB_JOB": "check", "GITHUB_EVENT_NAME": "pull_request",
            "GITHUB_REF": "refs/pull/15/merge",
            "GITHUB_WORKFLOW_REF": "getyak/tormie/.github/workflows/check.yml@refs/pull/15/merge",
        }
        validate(policy, event, env)
        for key in ("GITHUB_RUN_ATTEMPT", "GITHUB_JOB", "GITHUB_WORKFLOW_REF"):
            with self.subTest(key=key), self.assertRaises(SystemExit):
                validate(policy, event, {**env, key: "wrong"})
        approved = {**policy, "pr": 15, "base": "b" * 40, "workflow_sha": "c" * 40}
        event["number"] = 15
        event["pull_request"]["base"].update(ref="main", sha=approved["base"])
        approved_env = {**env, "GITHUB_SHA": "c" * 40, "GITHUB_WORKFLOW_SHA": "c" * 40}
        validate(approved, event, approved_env)
        with self.assertRaises(SystemExit):
            validate(approved, event, {**approved_env, "GITHUB_WORKFLOW_SHA": "d" * 40})
        event["pull_request"]["base"]["sha"] = "d" * 40
        with self.assertRaises(SystemExit):
            validate(approved, event, approved_env)
        validate({**approved, "merge_base": "d" * 40}, event, approved_env)
        event["pull_request"]["head"]["sha"] = "b" * 40
        with self.assertRaises(SystemExit):
            validate(policy, event, env)


if __name__ == "__main__":
    unittest.main()
