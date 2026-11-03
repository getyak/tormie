import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location('reading_runner', pathlib.Path(__file__).with_name('run.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class ReadingEvidenceTests(unittest.TestCase):
    def test_whole_library_calculation_is_rejected(self):
        result = {'checks': [], 'samples': [dict(records=n, rowBodies=n) for n in [60, 5000, 15000] for _ in range(6)]}
        self.assertIn('Bounded card calculation at 5000', runner.validate(result))
        self.assertIn('Bounded card calculation at 15000', runner.validate(result))

    def test_missing_transition_samples_are_rejected(self):
        failures = runner.validate({'checks': [], 'samples': []})
        self.assertIn('Bounded card calculation at 60', failures)

    def test_missing_state_checks_cannot_claim_continuity(self):
        result = {'checks': [], 'samples': [dict(records=n, rowBodies=4) for n in [60, 5000, 15000] for _ in range(6)]}
        failures = runner.validate(result)
        self.assertTrue(any('Missing Pending capture section' in message for message in failures))

    def test_missing_native_pager_hook_fails_instrumentation(self):
        with self.assertRaisesRegex(ValueError, 'unique native pager'):
            runner.instrument('LiveWorkspace.swift', 'Synthetic source without a native pager')


if __name__ == '__main__':
    unittest.main()
