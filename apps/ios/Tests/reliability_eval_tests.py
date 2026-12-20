import json
from pathlib import Path
import tempfile
import unittest

from reliability_eval import SCALE, SUITES, device_report, evaluate


class ReliabilityGates(unittest.TestCase):
    @staticmethod
    def evidence():
        return [f"PASS {case} synthetic" for case in SUITES["storage"]] + [
            f"METRIC rows={n} baseBytes={max(1, n * 2000)} maxDraftBytes=313 medianMicros=9"
            for n in SCALE
        ]

    def test_storage_requires_each_scenario_once(self):
        lines = self.evidence()
        self.assertTrue(evaluate("storage", "\n".join(lines), 0)["pass"])
        for altered in ([], lines[1:], lines + [lines[0]], lines + ["PASS UNKNOWN-01"], lines + ["FAIL bad"]):
            self.assertFalse(evaluate("storage", "\n".join(altered), 0)["pass"])
        self.assertFalse(evaluate("storage", "\n".join(lines), 1)["pass"])

    def test_rejects_scale_regressions_and_undersized_fixtures(self):
        output = "\n".join(self.evidence())
        for altered in (output.replace("313", "1025"), output.replace("20000000", "80"),
                        output.replace("rows=5092", "rows=500"), output.replace("medianMicros", "ms")):
            self.assertFalse(evaluate("storage", altered, 0)["pass"])

    def test_device_report_needs_complete_fresh_run_boundaries(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "receipt"
            lines = ["START", *self.evidence(), "DONE"]
            path.write_text(json.dumps(lines))
            self.assertTrue(device_report(path)["pass"])
            for bad in (lines[:-1], lines[1:], lines + lines, ["START", "FAILED", "DONE"]):
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    device_report(path)

    def test_case_names_are_unique_across_suites(self):
        names = [case for suite in SUITES.values() for case in suite]
        self.assertEqual(len(names), len(set(names)))


if __name__ == "__main__":
    unittest.main()
