import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

import run_temporary_check as operator


class TemporaryCheckTests(unittest.TestCase):
    def test_route_cleanup_deletes_only_its_pr_variable(self):
        owned = {"value": json.dumps({"target": json.dumps(["one-job"])}, separators=(",", ":"))}
        with patch.object(operator, "gh", side_effect=[None, None, owned, owned, None, None]) as api:
            with self.assertRaisesRegex(RuntimeError, "job failed"):
                with operator.temporary_route(7, "target", "one-job"):
                    raise RuntimeError("job failed")
        value = api.call_args_list[1].args[-1].split("=", 1)[1]
        self.assertEqual(json.loads(json.loads(value)["target"]), ["one-job"])
        delete = api.call_args_list[4]
        self.assertEqual(delete.args[1:3], ("--method", "DELETE"))
        self.assertTrue(delete.args[-1].endswith("/TORMIE_LOCAL_CHECK_ROUTE_PR_7"))

    def test_existing_route_is_never_replaced(self):
        with patch.object(operator, "gh", return_value={"value": '["owner"]'}) as api:
            with self.assertRaisesRegex(RuntimeError, "already owns"):
                with operator.temporary_route(7, "target", "another"):
                    self.fail("The new runner must not start")
            api.assert_called_once()

    def test_retry_transient_read_but_do_not_repeat_a_post(self):
        unavailable = subprocess.CompletedProcess([], 1, "", "gh: HTTP 502")
        available = subprocess.CompletedProcess([], 0, '{"ok":true}', "")
        with patch.object(operator.subprocess, "run", side_effect=[unavailable, available]) as call, \
                patch.object(operator.time, "sleep"):
            self.assertEqual(operator.gh("api", "repos/test"), {"ok": True})
            self.assertEqual(call.call_count, 2)
        with patch.object(operator.subprocess, "run", return_value=unavailable) as call:
            with self.assertRaisesRegex(operator.GitHubError, "POST repos/test failed"):
                operator.gh("api", "--method", "POST", "repos/test")
            call.assert_called_once()

    def test_cached_runner_is_verified_before_extraction(self):
        package = {
            "os": "osx", "architecture": "arm64", "sha256_checksum": "0" * 64,
            "download_url": "https://github.com/actions/runner/releases/download/"
                            "v2.338.2/actions-runner-osx-arm64-2.338.2.tar.gz",
        }
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(operator, "gh", return_value=[package]), \
                patch.object(operator.subprocess, "run") as invoke:
            root = Path(directory)
            archive = root / "cached.tar.gz"
            archive.write_bytes(b"invalid")
            with self.assertRaisesRegex(RuntimeError, "checksum mismatch"):
                operator.install_runner(root, archive)
            invoke.assert_not_called()
            self.assertTrue(archive.is_file())

    def test_stale_main_ref_stops_before_registration(self):
        with patch.object(operator, "gh", return_value={"object": {"sha": "new"}}):
            with self.assertRaisesRegex(RuntimeError, "live main ref changed"):
                operator.require_current_base("old")

    def test_rejects_a_hosted_job_even_if_completed(self):
        with patch.object(operator, "run_state", return_value={"run_attempt": 2}), \
                patch.object(operator, "attempt_job", return_value={
            "labels": ["ubuntu-latest"], "status": "completed",
        }):
            with self.assertRaisesRegex(RuntimeError, "unique label"):
                operator.wait_for_job(1, 2, "one-job", Mock(), 5)

    def test_completed_job_without_checkout_cannot_pass(self):
        with patch.object(operator, "run_state", return_value={"run_attempt": 2}), \
                patch.object(operator, "attempt_job", return_value={
            "labels": ["one-job"], "status": "completed", "runner_name": "one-job",
            "runner_id": 1, "conclusion": "success",
            "steps": [{"name": "Complete job", "conclusion": "success"}],
        }):
            with self.assertRaisesRegex(RuntimeError, "checkout verification"):
                operator.wait_for_job(1, 2, "one-job", Mock(), 5)


if __name__ == "__main__":
    unittest.main()
