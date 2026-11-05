"""Reject incomplete CI evidence without launching Xcode or a simulator."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('shared_native', Path(__file__).with_name('shared_native.py'))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


class SummaryTests(unittest.TestCase):
    def iphone(self):
        return {'result': 'Passed', 'failedTests': 0, 'expectedFailures': 0,
                'totalTestCount': 41, 'passedTests': 37, 'skippedTests': 4}

    def test_full_mandatory_suites_pass(self):
        native.validate_summary(self.iphone(), 'iphone')
        native.validate_summary({**self.iphone(), 'totalTestCount': 4, 'passedTests': 4, 'skippedTests': 0}, 'watch')

    def test_zero_all_skip_cancelled_failed_and_incomplete_phone_fail(self):
        for delta in [{'result': 'Skipped'}, {'result': 'Cancelled'}, {'totalTestCount': 0, 'passedTests': 0, 'skippedTests': 0},
                      {'passedTests': 0, 'skippedTests': 41}, {'passedTests': 36, 'skippedTests': 5},
                      {'failedTests': 1}, {'expectedFailures': 1}, {'totalTestCount': 40}]:
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                native.validate_summary({**self.iphone(), **delta}, 'iphone')

    def test_watch_cannot_skip_or_omit_a_case(self):
        with self.assertRaises(ValueError):
            native.validate_summary({**self.iphone(), 'totalTestCount': 4, 'passedTests': 3, 'skippedTests': 1}, 'watch')


if __name__ == '__main__': unittest.main()
