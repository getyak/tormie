"""Reject incomplete CI evidence without launching Xcode or a simulator."""
import importlib.util
import io
from pathlib import Path
import re
import unittest
from unittest.mock import patch, mock_open
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location('shared_native', Path(__file__).with_name('shared_native.py'))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
watch_spec = importlib.util.spec_from_file_location('watch_ui', Path(__file__).resolve().parents[2] / 'apps/watch/Tests/run-ui.py')
watch_ui = importlib.util.module_from_spec(watch_spec)
watch_spec.loader.exec_module(watch_ui)


class SummaryTests(unittest.TestCase):
    def iphone(self):
        source = (native.REPO / 'apps/ios/Tests/InteractionAudit/UITests.swift').read_text()
        methods = set(re.findall(r'^\s*func\s+(test\w+)\s*\(', source, re.MULTILINE))
        methods.remove('testPRODUCT04CrossClientSync')
        return {'result': 'Passed', 'failedTests': 0, 'expectedFailures': 0,
                'totalTestCount': len(methods), 'passedTests': len(methods) - 4, 'skippedTests': 4}

    def test_full_mandatory_suites_pass(self):
        native.validate_summary(self.iphone(), 'iphone')
        native.validate_summary({**self.iphone(), 'totalTestCount': 4, 'passedTests': 4, 'skippedTests': 0}, 'watch')

    def test_zero_all_skip_cancelled_failed_and_incomplete_phone_fail(self):
        full = self.iphone()
        total = full['totalTestCount']
        for delta in [{'result': 'Skipped'}, {'result': 'Cancelled'}, {'totalTestCount': 0, 'passedTests': 0, 'skippedTests': 0},
                      {'passedTests': 0, 'skippedTests': total}, {'passedTests': total - 5, 'skippedTests': 5},
                      {'failedTests': 1}, {'expectedFailures': 1}, {'totalTestCount': total + 1},
                      {'totalTestCount': total - 1, 'passedTests': total - 5, 'skippedTests': 4},
                      {'totalTestCount': 44, 'passedTests': 40, 'skippedTests': 4}]:
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                native.validate_summary({**full, **delta}, 'iphone')

    def test_watch_cannot_skip_or_omit_a_case(self):
        with self.assertRaises(ValueError):
            native.validate_summary({**self.iphone(), 'totalTestCount': 4, 'passedTests': 3, 'skippedTests': 1}, 'watch')


class ArtifactTests(unittest.TestCase):
    artifact = '/Volumes/DataSSD/BuildArtifacts/managed/ai-test-tormie-native-ci.synthetic'

    def child(self, candidate, expected, directory=True):
        env = {'RUNNER_ENVIRONMENT': 'self-hosted', 'GITHUB_REPOSITORY': 'getyak/tormie',
               'TORMIE_LOCAL_CI_HEAD': 'reviewed-head', 'TORMIE_LOCAL_CI_BASE': 'reviewed-base',
               'TORMIE_LOCAL_CI_REASON': 'Synthetic path validation'}
        if expected is not None: env['TORMIE_NATIVE_ARTIFACT'] = expected
        with patch.dict(native.os.environ, env, clear=True), patch.object(native.sys, 'argv', ['shared_native.py', '--phone', candidate]), \
             patch.object(native.subprocess, 'check_output', return_value='reviewed-head\n'), patch.object(native, 'command'), \
             patch.object(Path, 'is_dir', return_value=directory), patch.object(native, 'phone') as phone:
            native.main()
            phone.assert_called_once_with(Path(candidate).resolve())

    def test_parent_registered_datassd_artifact_reaches_the_guarded_phone_stage(self):
        try:
            self.child(self.artifact, self.artifact)
        except SystemExit as error:
            self.fail('The parent-registered DataSSD artifact was rejected: ' + str(error))

    def test_other_or_missing_parent_artifact_cannot_select_a_child_output_directory(self):
        for expected in [None, '', self.artifact + '-other']:
            with self.subTest(expected=expected), self.assertRaises(SystemExit):
                self.child(self.artifact, expected)

    def test_legacy_tmp_other_tasks_nested_paths_and_files_are_rejected(self):
        for candidate in ['/private/tmp/ai-test-tormie-native-ci.synthetic',
                          '/Volumes/DataSSD/BuildArtifacts/managed/ai-test-other-ci.synthetic',
                          self.artifact + '/nested',
                          '/Volumes/DataSSD/BuildArtifacts/managed-other/ai-test-tormie-native-ci.synthetic',
                          '/Volumes/DataSSD/BuildArtifacts/managed/ai-test-tormie-native-ci.']:
            with self.subTest(candidate=candidate), self.assertRaises(SystemExit):
                self.child(candidate, candidate)
        with self.assertRaises(SystemExit):
            self.child(self.artifact, self.artifact, directory=False)

    def test_parent_passes_its_allocated_artifact_to_each_guarded_child(self):
        env = {'RUNNER_ENVIRONMENT': 'self-hosted', 'GITHUB_REPOSITORY': 'getyak/tormie',
               'TORMIE_LOCAL_CI_HEAD': 'reviewed-head', 'TORMIE_LOCAL_CI_BASE': 'reviewed-base',
               'TORMIE_LOCAL_CI_REASON': 'Synthetic path validation', 'GITHUB_RUN_ID': '123', 'GITHUB_ENV': '/synthetic/github-env'}
        with patch.dict(native.os.environ, env, clear=True), patch.object(native.sys, 'argv', ['shared_native.py']), \
             patch.object(native.subprocess, 'check_output', side_effect=['reviewed-head\n', self.artifact + '\n']), \
             patch.object(native.subprocess, 'run'), patch.object(native.shutil, 'disk_usage') as usage, \
             patch.object(Path, 'exists', return_value=False), patch.object(Path, 'is_symlink', return_value=False), \
             patch.object(Path, 'mkdir'), patch.object(Path, 'symlink_to'), patch('builtins.open', mock_open()), \
             patch.object(native, 'command') as command:
            usage.return_value.free = 20 * 1024**3
            native.main()
        children = [call for call in command.call_args_list if 'env' in call.kwargs]
        self.assertEqual([(call.args[0][3], call.args[0][-2]) for call in children],
                         [('primary', '--phone'), ('primary', '--phone-ui'), ('watch', '--watch')])
        self.assertEqual([call.kwargs['env'].get('TORMIE_NATIVE_ARTIFACT') for call in children],
                         [self.artifact] * 3)


class WatchArtifactTests(unittest.TestCase):
    artifact = '/Volumes/DataSSD/BuildArtifacts/managed/ai-test-tormie-native-ci.synthetic'

    class Accepted(Exception): pass

    def child(self, candidate, expected=None, ci=False, directory=True, hosted=False, hosted_environment=None):
        env = {'DEV_IOS_SESSION_ID': 'synthetic-session', 'DEV_IOS_PROFILE': 'watch', 'IOS_SIMULATOR_ID': 'synthetic-watch'}
        if ci: env['RUNNER_ENVIRONMENT'] = 'self-hosted'
        if expected is not None: env['TORMIE_NATIVE_ARTIFACT'] = expected
        if hosted_environment:
            env.update(hosted_environment)
        args = SimpleNamespace(artifact=candidate, device='synthetic-watch', phase='ci', only=[], hosted=hosted)
        with patch.dict(watch_ui.os.environ, env, clear=True), patch.object(Path, 'is_dir', return_value=directory), \
             patch.object(Path, 'mkdir', side_effect=self.Accepted), \
             patch.object(watch_ui.subprocess, 'check_output', side_effect=AssertionError('Path checks must not query devices.')):
            try:
                watch_ui.run(args)
            except self.Accepted:
                return
        self.fail('The Watch artifact gate did not reach its output stage.')

    def test_managed_watch_qa_and_exact_self_hosted_ci_roots_are_accepted(self):
        for candidate, ci in [(self.artifact, True), ('/Volumes/DataSSD/BuildArtifacts/managed/ai-test-watch-qa.synthetic', False)]:
            with self.subTest(candidate=candidate):
                try:
                    self.child(candidate, candidate if ci else None, ci=ci)
                except SystemExit as error:
                    self.fail('The managed Watch artifact was rejected: ' + str(error))

    def test_legacy_tmp_nested_siblings_and_non_directories_are_rejected(self):
        for candidate in ['/private/tmp/ai-test-watch-qa.synthetic', self.artifact + '/nested',
                          '/Volumes/DataSSD/BuildArtifacts/managed-sibling/ai-test-watch-qa.synthetic',
                          '/Volumes/DataSSD/BuildArtifacts/managed/watch-qa.synthetic',
                          '/Volumes/DataSSD/BuildArtifacts/managed/ai-test-']:
            with self.subTest(candidate=candidate), self.assertRaises(SystemExit):
                self.child(candidate)
        with self.assertRaises(SystemExit):
            self.child(self.artifact, directory=False)

    def test_self_hosted_watch_requires_the_exact_parent_registered_root(self):
        for expected in [None, '', self.artifact + '-other']:
            with self.subTest(expected=expected), self.assertRaises(SystemExit):
                self.child(self.artifact, expected, ci=True)

    def test_hosted_watch_only_uses_the_dedicated_worker_directory(self):
        temp = '/synthetic/hosted-runner-temp'
        allowed = temp + '/tormie-watch-ui'
        environment = {'GITHUB_ACTIONS': 'true', 'RUNNER_ENVIRONMENT': 'github-hosted', 'RUNNER_TEMP': temp}
        self.child(allowed, hosted=True, hosted_environment=environment)
        for candidate, config, exists in [
            (allowed, {}, True),
            (allowed, {**environment, 'RUNNER_ENVIRONMENT': 'self-hosted'}, True),
            (allowed, {**environment, 'RUNNER_TEMP': ''}, True),
            (allowed, environment, False),
            (allowed + '/nested', environment, True),
            (self.artifact, environment, True),
        ]:
            with self.subTest(candidate=candidate, config=config, exists=exists), self.assertRaises(SystemExit):
                self.child(candidate, hosted=True, hosted_environment=config, directory=exists)


class WatchBundleTests(unittest.TestCase):
    bundle = 'com.tormie.qa.watch390.run8e69e162733d44d4a08d54bcc36ebae3'
    command = ['xcodebuild', 'test']
    device = 'synthetic-watch'
    inventory = ['xcrun', 'simctl', 'listapps', device]

    def test_existing_qa_app_and_runner_are_preserved(self):
        for identifier in (self.bundle, self.bundle + '.tests.xctrunner'):
            with self.subTest(identifier=identifier), patch.object(watch_ui.subprocess, 'check_output', return_value=identifier), \
                 patch.object(watch_ui.subprocess, 'run') as run:
                with self.assertRaises(SystemExit):
                    watch_ui.run_ui_tests(self.command, self.device, self.bundle, None)
                run.assert_not_called()

    def test_success_and_failure_only_remove_this_runs_qa_app_and_runner(self):
        remaining = watch_ui.subprocess.CompletedProcess(self.inventory, 0, stdout='com.tormie.qa.watch390')
        for error in (None, watch_ui.subprocess.CalledProcessError(1, self.command)):
            with self.subTest(error=error), patch.object(watch_ui.subprocess, 'check_output', return_value='com.tormie.qa.watch390'), \
                 patch.object(watch_ui.subprocess, 'run', side_effect=[error, None, None, remaining]) as run:
                if error is None:
                    watch_ui.run_ui_tests(self.command, self.device, self.bundle, None)
                else:
                    with self.assertRaises(watch_ui.subprocess.CalledProcessError):
                        watch_ui.run_ui_tests(self.command, self.device, self.bundle, None)
                self.assertEqual([call.args[0] for call in run.call_args_list], [self.command,
                    ['xcrun', 'simctl', 'uninstall', self.device, self.bundle + '.tests.xctrunner'],
                    ['xcrun', 'simctl', 'uninstall', self.device, self.bundle], self.inventory])

    def test_cleanup_failure_is_reported_without_hiding_the_test_failure(self):
        remaining = watch_ui.subprocess.CompletedProcess(self.inventory, 0, stdout=self.bundle + '.tests.xctrunner')
        failure = watch_ui.subprocess.CalledProcessError(42, self.command)
        for error, expected in ((None, SystemExit), (failure, watch_ui.subprocess.CalledProcessError)):
            output = io.StringIO()
            with self.subTest(error=error), patch.object(watch_ui.subprocess, 'check_output', return_value=''), \
                 patch.object(watch_ui.subprocess, 'run', side_effect=[error, None, None, remaining]):
                with self.assertRaises(expected):
                    watch_ui.run_ui_tests(self.command, self.device, self.bundle, output)
                self.assertIn(self.bundle, output.getvalue())


if __name__ == '__main__': unittest.main()
