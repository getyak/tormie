import runpy
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


class MainNativePilotTest(unittest.TestCase):
    def setUp(self):
        scripts = Path(__file__).parent
        self.approve = runpy.run_path(str(scripts / "mac-pilot.py"))["approved_job"]
        self.verify = runpy.run_path(str(scripts / "mac-pre-job.py"))["verify"]
        self.repository = {"full_name": "getyak/leafhour", "private": True, "fork": False}
        self.sha = "a" * 40
        self.label = "getyak-mac-42-2-native-ios"
        self.args = SimpleNamespace(pr=None, run=42, attempt=2, job=41, head=self.sha,
                                    base=self.sha, workflow_sha=self.sha)
        self.run = {"id": 42, "run_attempt": 2, "path": ".github/workflows/ci.yml",
                    "head_sha": self.sha, "head_repository": self.repository,
                    "head_branch": "main", "event": "push"}
        self.job = {"id": 41, "run_id": 42, "run_attempt": 2, "name": "native-ios",
                    "head_sha": self.sha, "status": "queued", "labels": [self.label]}
        self.route = {"value": "enabled"}
        self.main = {"object": {"sha": self.sha}}

    def test_register_only_for_queued_current_main_push(self):
        responses = {"actions/variables/GETYAK_MAC_CI": self.route,
                     "git/ref/heads/main": self.main,
                     "actions/runs/42": self.run, "actions/jobs/41": self.job}
        with patch.dict(self.approve.__globals__, {"read": responses.__getitem__,
                                                  "gh": lambda *_: self.repository}):
            self.approve(self.args, self.label)
            for obj, key, value in [
                (self.route, "value", self.sha), (self.main, "object", {"sha": "b" * 40}),
                (self.run, "head_branch", "old"), (self.run, "event", "workflow_dispatch"),
                (self.job, "labels", ["other"]), (self.job, "run_attempt", 1),
            ]:
                with (self.subTest(key=key), patch.dict(obj, {key: value}),
                      self.assertRaises(RuntimeError)):
                    self.approve(self.args, self.label)

    def test_hook_rejects_a_changed_run_or_push(self):
        ref = "refs/heads/main"
        env = {"GITHUB_REPOSITORY": self.repository["full_name"],
               "GITHUB_WORKFLOW_REF": f"{self.repository['full_name']}/.github/workflows/ci.yml@{ref}",
               "GITHUB_WORKFLOW_SHA": self.sha, "GITHUB_SHA": self.sha, "GITHUB_REF": ref,
               "GITHUB_RUN_ID": "42", "GITHUB_RUN_ATTEMPT": "2", "GITHUB_JOB": "native-ios",
               "GITHUB_EVENT_NAME": "push"}
        event = {"repository": self.repository, "ref": ref, "after": self.sha}
        self.verify(vars(self.args), env, event)
        for obj, key, value in [
            (env, "GITHUB_EVENT_NAME", "pull_request"), (env, "GITHUB_RUN_ATTEMPT", "1"),
            (event, "ref", "refs/heads/feature"), (event, "after", "b" * 40),
            (self.repository, "private", False),
        ]:
            with (self.subTest(key=key), patch.dict(obj, {key: value}),
                  self.assertRaises(ValueError)):
                self.verify(vars(self.args), env, event)


if __name__ == "__main__":
    unittest.main()
