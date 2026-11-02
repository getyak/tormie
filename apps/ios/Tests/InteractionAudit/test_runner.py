"""Host-only evidence/identity regressions; no service, Xcode or Simulator."""
import importlib.util
import pathlib
import tempfile
import types
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location('interaction_audit_runner', pathlib.Path(__file__).with_name('run.py'))
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)


class StopAtPreparation(Exception):
    pass


class RunnerBoundaryTests(unittest.TestCase):
    def test_legacy_phase_evidence_is_rejected_before_preparation_without_overwrite(self):
        for name in ['service-final.log', 'metadata-final.json', 'build-final.log', 'ui-final.log',
                     'trace-final.log', 'cpu-final.txt', 'profile-final.trace', 'final.xcresult',
                     'events-final-test02.jsonl', 'final-records.png']:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                evidence = root / name
                original = b'original first-failure evidence\x00\xff\n'
                evidence.write_bytes(original)
                args = types.SimpleNamespace(artifact=str(root), phase='final')
                with mock.patch.object(pathlib.Path, 'home', return_value=root), \
                     mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=40 * 1024**3)), \
                     mock.patch.object(audit, 'prepare') as prepare, \
                     mock.patch.object(audit.subprocess, 'Popen') as launch:
                    with self.assertRaisesRegex(SystemExit, 'fresh --phase'):
                        audit.run(args)
                    prepare.assert_not_called()
                    launch.assert_not_called()
                self.assertEqual(evidence.read_bytes(), original)
                self.assertEqual(list(root.iterdir()), [evidence])

    def test_fresh_phase_reaches_preparation_and_failed_attempt_stays_reserved(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            old = root / 'metadata-final.json'
            old.write_bytes(b'previous revision\n')
            args = types.SimpleNamespace(artifact=str(root), phase='retry', source_ref=None)
            with mock.patch.object(pathlib.Path, 'home', return_value=root), \
                 mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=40 * 1024**3)), \
                 mock.patch.object(audit, 'prepare', side_effect=StopAtPreparation) as prepare, \
                 mock.patch.object(audit.subprocess, 'Popen') as launch:
                with self.assertRaises(StopAtPreparation):
                    audit.run(args)
                prepare.assert_called_once_with(root.resolve(), None, 'retry')
                launch.assert_not_called()
            marker = root / '.phase-retry.started.json'
            reserved = marker.read_bytes()
            with self.assertRaisesRegex(SystemExit, 'fresh --phase'):
                audit.reserve_phase(root, 'retry')
            self.assertEqual(marker.read_bytes(), reserved)
            self.assertEqual(old.read_bytes(), b'previous revision\n')

    def test_pid_requires_exact_own_executable_path(self):
        own = pathlib.Path('/tmp/installed/InteractionQA.app/InteractionQA')
        foreign = '/tmp/another-container/InteractionQA.app/InteractionQA'
        self.assertIsNone(audit.exact_executable_pid(f' 101 {foreign}\n102 InteractionQA\n', own))
        self.assertEqual(audit.exact_executable_pid(f'101 {foreign}\n 202 {own}\n', own), '202')
        self.assertIsNone(audit.exact_executable_pid(f'202 {own} --other-arguments\n', own))


if __name__ == '__main__':
    unittest.main()
