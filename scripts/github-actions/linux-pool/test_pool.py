from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

from pool import Job, choose_job, queued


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

    def test_discovers_pending_run_with_a_queued_job(self):
        root = "repos/getyak/tormie/actions/runs"
        responses = {
            f"{root}?status=queued&per_page=35": {"workflow_runs": []},
            f"{root}?status=pending&per_page=35": {"workflow_runs": [self.run]},
            f"{root}?status=in_progress&per_page=35": {"workflow_runs": []},
            f"{root}/9001/attempts/2/jobs": {"jobs": [self.job]},
        }
        with patch("pool.api", side_effect=lambda path, **_: responses[path]):
            self.assertEqual([job.job for job in queued("tormie")], [9002])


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


    def test_main_guard_checks_the_exact_workflow_revision(self):
        validate = runpy.run_path(str(Path(__file__).with_name("job-guard.py")))["validate"]
        repository = "getyak/tormie"
        workflow = ".github/workflows/check.yml"
        head = "a" * 40
        policy = {"repository": repository, "workflow": workflow, "head": head,
                  "run": 42, "attempt": 3, "slot": "check", "event": "push", "workflow_sha": head}
        event = {"repository": {"full_name": repository, "private": True}}
        env = {
            "GITHUB_REPOSITORY": repository, "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "3",
            "GITHUB_JOB": "check", "GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/main",
            "GITHUB_WORKFLOW_REF": f"{repository}/{workflow}@refs/heads/main",
            "GITHUB_SHA": head, "GITHUB_WORKFLOW_SHA": head,
        }
        validate(policy, event, env)
        with self.assertRaises(SystemExit):
            validate(policy, event, {**env, "GITHUB_WORKFLOW_SHA": "b" * 40})


class TormieControllerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(__file__).parent / "aliyun" / "tormie-controller.py"
        with patch.object(sys, "path", [str(path.parent), *sys.path]):
            cls.namespace = runpy.run_path(str(path))

    def job(self, event="pull_request"):
        return Job("tormie", 100, 2, 101, "getyak-linux-100-2-check", "",
                   ".github/workflows/check.yml", "a" * 40, event)

    def test_main_must_match_the_current_ref(self):
        job = self.job("push")
        approve = self.namespace["approve"]
        with patch.dict(approve.__globals__, {"api": lambda _: {"object": {"sha": "b" * 40}}}):
            self.assertIsNone(approve(job))
        with patch.dict(approve.__globals__, {"api": lambda _: {"object": {"sha": job.head}}}):
            self.assertEqual(approve(job)["workflow_sha"], job.head)

    def test_approve_only_current_private_pull_request_and_exact_merge(self):
        repository = {"full_name": "getyak/tormie", "private": True}
        job = self.job()
        head = {"repo": repository, "sha": job.head}
        base = {"repo": repository, "sha": "b" * 40, "ref": "main"}
        recorded = {"number": 15, "head": head, "base": base}
        pr = {**recorded, "state": "open", "merge_commit_sha": "c" * 40}
        run = {"event": "pull_request", "path": job.workflow, "head_sha": job.head,
               "run_attempt": job.attempt, "head_repository": repository,
               "pull_requests": [recorded]}
        commit = {"parents": [{"sha": base["sha"]}, {"sha": job.head}]}
        root = "repos/getyak/tormie"
        responses = {f"{root}/actions/runs/100/attempts/2": run,
                     f"{root}/pulls/15": pr, f"{root}/git/commits/{'c' * 40}": commit}
        approve = self.namespace["approve"]
        with patch.dict(approve.__globals__, {"api": responses.__getitem__,
                                             "approve_workflow": lambda *_: True}):
            policy = approve(job)
            self.assertEqual(policy["pr"], 15)
            self.assertEqual(policy["workflow_sha"], "c" * 40)
            self.assertEqual(policy["base"], "b" * 40)
            for obj, key, value in (
                (run, "run_attempt", 1), (run, "pull_requests", []),
                (run, "head_repository", {"full_name": "fork/tormie", "private": True}),
                (pr, "state", "closed"), (pr, "head", {"repo": repository, "sha": "d" * 40}),
                (pr, "base", {**base, "ref": "other"}),
                (commit, "parents", [{"sha": base["sha"]}, {"sha": "d" * 40}]),
            ):
                with self.subTest(key=key), patch.dict(obj, {key: value}):
                    self.assertIsNone(approve(job))

    def test_changed_workflow_requires_approved_head(self):
        approve = self.namespace["approve_workflow"]
        root = "repos/getyak/tormie"
        workflow = f"{root}/contents/.github/workflows/check.yml"
        responses = {f"{workflow}?ref=base": {"sha": "same"},
                     f"{workflow}?ref=merge": {"sha": "same"}}
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / "approved-pr-head"
            with patch.dict(approve.__globals__, {"api": lambda path, **_: responses.get(path),
                                                 "APPROVAL": approval}):
                self.assertTrue(approve("merge", "base", "head"))
                responses[f"{workflow}?ref=merge"] = {"sha": "different"}
                self.assertFalse(approve("merge", "base", "head"))
                approval.write_text("head\n")
                approval.chmod(0o644)
                self.assertFalse(approve("merge", "base", "head"))
                approval.chmod(0o600)
                self.assertTrue(approve("merge", "base", "head"))
                self.assertFalse(approve("merge", "base", "other"))


if __name__ == "__main__":
    unittest.main()
