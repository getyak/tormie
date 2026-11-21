"""Exercise the production queue with isolated state and synthetic commands."""

import importlib.machinery
import importlib.util
import json
import multiprocessing
import os
import signal
from pathlib import Path
from types import SimpleNamespace
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


loader = importlib.machinery.SourceFileLoader("heavy_queue", str(Path(__file__).with_name("dev-heavy-run")))
spec = importlib.util.spec_from_loader(loader.name, loader)
queue = importlib.util.module_from_spec(spec)
loader.exec_module(queue)


def submit(root, project, kind, code, timeout=3):
    with patch.object(queue, "in_legacy_job", return_value=False), patch.object(queue, "legacy_busy", return_value=[]), patch.object(
        queue, "resource_gate", return_value={"free_gib": 25.0, "pressure": 1}
    ):
        result = queue.run(root, project, kind, project, [sys.executable, "-c", code], timeout)
    raise SystemExit(result)


class HeavyQueueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "queue"

    def events(self):
        if not (self.root / "events.jsonl").exists():
            return []
        return [json.loads(line) for line in (self.root / "events.jsonl").read_text().splitlines()]

    def wait_for(self, phase, project):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if any(e["phase"] == phase and e["project"] == project for e in self.events()):
                return
            time.sleep(0.03)
        self.fail(f"No {phase} receipt for {project}")

    def test_three_kinds_share_one_slot_and_report_wait(self):
        ctx = multiprocessing.get_context("fork")
        tasks = [
            ctx.Process(target=submit, args=(self.root, project, kind, code))
            for project, kind, code in [
                ("tormie", "xcode", "import time; time.sleep(1.0)"),
                ("leafhour", "simulator", "pass"),
                ("roamorrow", "ci", "raise SystemExit(7)"),
            ]
        ]
        tasks[0].start()
        self.wait_for("started", "tormie")
        tasks[1].start()
        tasks[2].start()
        self.wait_for("queued", "leafhour")
        self.wait_for("queued", "roamorrow")
        for task in tasks:
            task.join(8)
            self.assertFalse(task.is_alive())
        self.assertEqual([task.exitcode for task in tasks], [0, 0, 7])
        events = self.events()
        current = None
        for event in events:
            if event["phase"] == "started":
                self.assertIsNone(current)
                current = event["id"]
            if event["phase"] == "finished":
                self.assertEqual(current, event["id"])
                current = None
        self.assertIsNone(current)
        report = queue.report(events, None, None)
        self.assertEqual(report["totals"]["started"], 3)
        self.assertEqual(report["totals"]["passed"], 2)
        self.assertEqual(report["totals"]["failed"], 1)
        self.assertGreater(report["wait_seconds"]["max"], 0.4)

    def test_denied_gate_never_starts_command_and_releases_slot(self):
        with patch.object(queue, "in_legacy_job", return_value=False), patch.object(queue, "legacy_busy", return_value=[]), patch.object(
            queue, "resource_gate", side_effect=queue.GateRefused("disk_low", {"free_gib": 9.9})
        ):
            self.assertEqual(queue.run(self.root, "tormie", "xcode", "probe", ["/usr/bin/false"], 0), 75)
        self.assertEqual([e["phase"] for e in self.events()], ["queued", "blocked"])
        self.assertEqual(self.events()[-1]["reason"], "disk_low")
        self.assertFalse(queue.status(self.root)["active"])

    def test_legacy_job_is_left_running(self):
        with patch.object(queue, "in_legacy_job", return_value=False), patch.object(queue, "legacy_busy", return_value=["xcodebuild"]):
            self.assertEqual(queue.run(self.root, "tormie", "xcode", "probe", ["/usr/bin/false"], 0), 75)
        self.assertEqual(self.events()[-1]["reason"], "legacy_busy")

    def test_pilot_origin_is_exact(self):
        self.assertEqual(queue.project_from_origin("git@github.com:getyak/roamorrow.git"), "roamorrow")
        self.assertEqual(queue.project_from_origin("https://github.com/getyak/Leafhour"), "leafhour")
        self.assertIsNone(queue.project_from_origin("https://elsewhere.example/getyak/tormie.git"))
        self.assertIsNone(queue.project_from_origin("https://github.com/getyak/tormie-extra"))

    def test_second_legacy_check_can_deny_after_resource_check(self):
        with patch.object(queue, "in_legacy_job", return_value=False), patch.object(
            queue, "legacy_busy", side_effect=[[], ["Runner.Worker"]]
        ), patch.object(queue, "resource_gate") as gate:
            self.assertEqual(queue.run(self.root, "tormie", "ci", "probe", ["/usr/bin/false"], 0), 75)
        gate.assert_called_once()
        self.assertEqual([e["phase"] for e in self.events()], ["queued", "waiting", "blocked"])

    def test_agent_qa_build_uses_explicit_project_from_any_directory(self):
        with patch.object(queue, "run", return_value=4) as execute:
            exit_code = queue.shim("dev-ios-session", ["run", "--", "python3", "/registered/agent_qa.py",
                                                     "--config", "/private/config", "native-build", "roamorrow"])
        self.assertEqual(exit_code, 4)
        self.assertEqual(execute.call_args.args[1:4], ("roamorrow", "xcode", "agent-qa-build"))

    def test_legacy_owned_nested_call_uses_original_command(self):
        with patch.object(queue, "in_legacy_job", return_value=True), patch.object(
            queue.os, "execvp", side_effect=SystemExit(0)
        ) as execute:
            with self.assertRaises(SystemExit):
                queue.run(self.root, "leafhour", "simulator", "probe", ["/usr/bin/true"], 0)
        execute.assert_called_once_with("/usr/bin/true", ["/usr/bin/true"])
        self.assertEqual([e["phase"] for e in self.events()], ["grandfathered"])

    def test_verified_nested_child_joins_existing_slot(self):
        module = Path(__file__).with_name("dev-heavy-run").resolve()
        nested = f"""import pathlib, runpy
queue = runpy.run_path({str(module)!r})
raise SystemExit(queue["run"](pathlib.Path({str(self.root)!r}), "tormie", "simulator", "inner", ["/usr/bin/true"], 0))
"""
        ctx = multiprocessing.get_context("fork")
        task = ctx.Process(target=submit, args=(self.root, "tormie", "ci", nested))
        task.start()
        task.join(8)
        self.assertEqual(task.exitcode, 0)
        self.assertEqual([e["kind"] for e in self.events()], ["ci", "ci", "ci"])

    def test_cancel_waiting_contender_without_interrupting_owner(self):
        ctx = multiprocessing.get_context("fork")
        running = ctx.Process(target=submit, args=(self.root, "tormie", "xcode", "import time; time.sleep(1.3)"))
        waiting = ctx.Process(target=submit, args=(self.root, "leafhour", "ci", "pass"))
        running.start()
        self.wait_for("started", "tormie")
        waiting.start()
        self.wait_for("waiting", "leafhour")
        os.kill(waiting.pid, signal.SIGTERM)
        waiting.join(8)
        running.join(8)
        self.assertEqual(waiting.exitcode, 143)
        self.assertEqual(running.exitcode, 0)
        self.assertTrue(any(e["phase"] == "cancelled" and e["project"] == "leafhour" for e in self.events()))

    def test_resource_gate_exact_floor_pause_and_critical_memory(self):
        def gates(pause, free, pressure):
            if pause or free < 10 * 2 ** 30 or pressure == 4:
                raise RuntimeError("blocked")

        for free, pressure, pause, expected in [
            (10 * 2 ** 30, 1, None, None),
            (10 * 2 ** 30 - 1, 1, None, "disk_low"),
            (10 * 2 ** 30, 4, None, "memory_critical"),
            (10 * 2 ** 30, 1, True, "paused"),
        ]:
            with self.subTest(expected=expected), patch.object(
                queue.runpy, "run_path", return_value={
                    "read_pause": lambda: pause, "check_gates": gates,
                    "recovered_disk_only_pause": lambda *_: False,
                }
            ), patch.object(queue.os, "statvfs", return_value=SimpleNamespace(f_bavail=free, f_frsize=1)), patch.object(
                queue.subprocess, "check_output", side_effect=[str(pressure), "used = 128.00M"]
            ):
                if expected is None:
                    self.assertEqual(queue.resource_gate(), {"free_gib": 10.0, "pressure": 1, "swap_gib": 0.12})
                else:
                    with self.assertRaisesRegex(queue.GateRefused, expected):
                        queue.resource_gate()

    def test_only_the_snapshotted_legacy_identity_can_continue_unqueued(self):
        self.root.mkdir()
        legacy = self.root / "legacy.json"
        legacy.write_text(json.dumps([{"pid": 55, "identity": "original start", "kind": "Runner.Worker"}]))
        with patch.object(queue.os, "getppid", return_value=57), patch.object(
            queue, "process_rows", return_value={
                57: (55, 57, "S", "child"),
                55: (1, 55, "S", "Runner.Worker"),
            }
        ):
            with patch.object(queue, "identity", return_value="original start"):
                self.assertTrue(queue.in_legacy_job(self.root))
            with patch.object(queue, "identity", return_value="new start after PID reuse"):
                self.assertFalse(queue.in_legacy_job(self.root))
            legacy.write_text("[]")
            self.assertFalse(queue.in_legacy_job(self.root))

    def test_legacy_step_continues_when_the_ledger_cannot_be_written(self):
        with patch.object(queue, "in_legacy_job", return_value=True), patch.object(
            queue, "receipt", side_effect=OSError("ledger write failed")
        ), patch.object(queue.os, "execvp", side_effect=SystemExit(0)) as execute:
            with self.assertRaises(SystemExit):
                queue.run(self.root, "tormie", "simulator", "probe", ["/usr/bin/true"], 0)
        execute.assert_called_once_with("/usr/bin/true", ["/usr/bin/true"])
