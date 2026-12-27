"""Host regressions and optional Swift syntax parsing; no service, build or Simulator."""
import importlib.util
import pathlib
import json
import plistlib
import shutil
import subprocess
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
    def test_recording_fixture_requires_exactly_one_reload(self):
        source = audit.source_text('SystemRecordingViews.swift', None)
        current = '        recording.reloadDrafts(store: store)\n'
        prior = '        recording.reloadDrafts()\n'
        self.assertEqual(source.count(current), 1)
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            for phase, anchor in [('current', current), ('baseline', prior), ('missing', ''), ('two', prior + current)]:
                with self.subTest(phase=phase), \
                     mock.patch.object(audit, 'source_names', return_value=['SystemRecordingViews.swift']), \
                     mock.patch.object(audit, 'source_text', return_value=source.replace(current, anchor)), \
                     mock.patch.object(audit, 'command'):
                    if phase in ('missing', 'two'):
                        with self.assertRaisesRegex(RuntimeError, 'single recording reload'):
                            audit.prepare(root, None, phase)
                        continue
                    audit.prepare(root, None, phase)
                    generated = (root / f'qa-src-{phase}/SystemRecordingViews.swift').read_text()
                    self.assertEqual(generated.count('QAMetrics.mark("recording-draft-fixture"'), 1)
                    self.assertEqual(generated.count(anchor.strip() + '\n'), 2)
                    self.assertEqual(generated.count('recording.qaBindWriter'), int(phase == 'current'))

    def test_capture_fixtures_keep_photos_imports_and_the_empty_outbox_distinct(self):
        with tempfile.TemporaryDirectory() as directory, \
             mock.patch.object(audit, 'source_names', return_value=['LiveSheets.swift', 'LiveCore.swift']), \
             mock.patch.object(audit, 'command'):
            root = pathlib.Path(directory)
            audit.prepare(root, None, 'picker')
            cache = (root / 'qa-src-picker/LiveCore.swift').read_text()
            self.assertEqual(cache.count('TORMIE_QA_EMPTY_OUTBOX'), 1)
            self.assertIn('? "Tormie-QA-Sync-Inbox" : "Tormie-Accounts"', cache)
            source = (root / 'qa-src-picker/LiveSheets.swift').read_text()
            block = source.split('if fixture == "capture-retry" {', 1)[1].split('} else if startWithPhotos', 1)[0]
            picker, files = block.split('} else {')
            self.assertIn('stageAttachment(url, input: .photoPicker)', picker)
            self.assertIn('await attach(url)', files)
            self.assertIn('stageAttachment(url, input: .files)', source)

    def test_product04_marks_only_durable_outbox_writes(self):
        workspace = audit.source_text('WorkspaceStore.swift', None)
        current = 'try await cache.save(state, revision: diskRevision, decisions: diskDecisions, confirming: decision)'
        previous = 'try await cache.save(state, revision: diskRevision)'
        mark = 'QAMetrics.saveProduct04Outbox(state.pending.items)'
        self.assertEqual(workspace.count(current), 1)
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            for phase, statement, enabled in [('current', current, True), ('baseline', previous, True),
                                              ('normal', current, False), ('missing', '', True),
                                              ('ambiguous', previous + '\n      ' + current, True)]:
                with self.subTest(phase=phase), \
                     mock.patch.object(audit, 'source_names', return_value=['WorkspaceStore.swift']), \
                     mock.patch.object(audit, 'source_text', return_value=workspace.replace(current, statement)), \
                     mock.patch.object(audit, 'command'):
                    if phase in ('missing', 'ambiguous'):
                        with self.assertRaisesRegex(RuntimeError, 'single durable workspace checkpoint'):
                            audit.prepare(root, None, phase, product04=enabled)
                        continue
                    audit.prepare(root, None, phase, product04=enabled)
                    generated = (root / f'qa-src-{phase}/WorkspaceStore.swift').read_text()
                    self.assertEqual(generated.count(mark), int(enabled))
                    if enabled:
                        self.assertIn(statement + '\n      ' + mark, generated)

    def test_reusing_a_previous_runner_or_host_cannot_validate_the_new_phase(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            log = root / 'ui-second.log'
            log.write_text('Audit harness phase: second\n')
            with self.assertRaises(ValueError):
                audit.validate_test_phase(root, 'second')
            (root / 'second-host.txt').write_text('second')
            audit.validate_test_phase(root, 'second')
            for contents in ['', 'Audit harness phase: first\n',
                             'Audit harness phase: first\nAudit harness phase: second\n']:
                log.write_text(contents)
                with self.assertRaises(ValueError):
                    audit.validate_test_phase(root, 'second')

    def test_chat_recorder_substitution_preserves_language_preparation(self):
        source = '''case .voice: openRecorder()
tap: { prepareVoiceLanguage(); focused = false; openRecorder() }, activation: .hold
'''
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            with mock.patch.object(audit, 'source_names', return_value=['LiveChatComposer.swift']), \
                 mock.patch.object(audit, 'source_text', return_value=source), \
                 mock.patch.object(audit, 'command'):
                audit.prepare(root, None, 'language')
            generated = (root / 'qa-src-language/LiveChatComposer.swift').read_text()
            self.assertIn('prepareVoiceLanguage(); focused = false; if QAMetrics.chatVoiceStandIn', generated)
            self.assertEqual(generated.count('chatVoice.handsFree(store)'), 1)
            self.assertEqual(generated.count('else { openRecorder() }'), 2)

    @unittest.skipUnless(shutil.which('swiftc'), 'Swift compiler is unavailable on this host')
    def test_reference_instrumentation_only_targets_record_selection(self):
        source = '''import Foundation
struct ServiceRecord { let id: String; let version: Int }
struct LocalAudio {
  func url(_ media: URL, owner: UUID) async throws -> URL { media }
}
enum QAMetrics { static func mark(_ event: String, _ fields: [String: Any]) {} }
struct WorkspaceStore {
  let chatFiles = LocalAudio()
  let connectionOwnerEpoch = UUID()
  func pendingAudioURL(_ id: UUID, media: URL, owner: UUID) async throws -> URL {
    let epoch = connectionOwnerEpoch
    let file = try await chatFiles.url(media, owner: owner)
    guard !Task.isCancelled, epoch == connectionOwnerEpoch else { throw CancellationError() }
    return file
  }
  var referenceSelectionRevision = 0
  var replySelectionRevision = 0
  mutating func changeConversation() {
    referenceSelectionRevision &+= 1; replySelectionRevision &+= 1
  }
  mutating func referenceRecord(_ record: ServiceRecord) {
    guard record.version > 0 else { return }
    referenceSelectionRevision &+= 1
  }
  mutating func removeReference() {
    referenceSelectionRevision &+= 1
  }
}
'''
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            with mock.patch.object(audit, 'source_names', return_value=['WorkspaceStore.swift']), \
                 mock.patch.object(audit, 'source_text', return_value=source), \
                 mock.patch.object(audit, 'command'):
                audit.prepare(root, None, 'reference-scope')
            generated = root / 'qa-src-reference-scope/WorkspaceStore.swift'
            result = subprocess.run([shutil.which('swiftc'), '-typecheck', str(generated)],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(generated.read_text().count('QAMetrics.mark("reference-selected"'), 1)
            self.assertEqual(generated.read_text().count('QAMetrics.mark("verified-local-recording"'), 1)

    @unittest.skipUnless(shutil.which('swiftc'), 'Swift parser is unavailable on this host')
    def test_instrumented_single_line_tap_closure_remains_valid_swift(self):
        source = '''struct SyntheticCard {
  func inspect() {
    TapGesture(count: 2).exclusively(before: TapGesture(count: 1).onEnded { keepDraft() })
  }
}
'''
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            with mock.patch.object(audit, 'source_names', return_value=['LiveRecordCard.swift']), \
                 mock.patch.object(audit, 'source_text', return_value=source), \
                 mock.patch.object(audit, 'command'):
                audit.prepare(root, None, 'single-line')
            generated = root / 'qa-src-single-line/LiveRecordCard.swift'
            result = subprocess.run([shutil.which('swiftc'), '-frontend', '-parse', str(generated)],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_synthetic_service_uses_the_runner_ffmpeg(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            ffmpeg = root / 'ffmpeg'
            ffmpeg.write_text('#!/bin/sh\nexit 0\n')
            ffmpeg.chmod(0o700)
            args = types.SimpleNamespace(artifact=str(root), phase='test', source_ref=None)
            with mock.patch.dict(audit.os.environ, {'PATH': str(root)}, clear=True), \
                 mock.patch.object(pathlib.Path, 'home', return_value=root), \
                 mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=40 * 1024**3)), \
                 mock.patch.object(audit, 'prepare'), \
                 mock.patch.object(audit.subprocess, 'Popen', side_effect=StopAtPreparation) as launch:
                with self.assertRaises(StopAtPreparation):
                    audit.run(args)
            settings = launch.call_args.kwargs.get('env', {})
            self.assertEqual(settings.get('TORMIE_FFMPEG_PATH'), str(ffmpeg))

    def test_hosted_suites_partition_every_ui_case_once(self):
        acceptance = set(audit.suite_methods('acceptance'))
        workspace = set(audit.suite_methods('workspace'))
        self.assertTrue(acceptance and workspace)
        self.assertTrue(acceptance.isdisjoint(workspace))
        self.assertEqual(acceptance | workspace, audit.test_methods() - {audit.PRODUCT04_TEST})
        self.assertIn('test32ComposerPrimaryNewlinesAndVoiceFallback', acceptance)
        self.assertIn('testSyncStatusFollowsAnOfflineRecordingToItsTranscript', workspace)
        for suite, tests in [('acceptance', acceptance), ('workspace', workspace)]:
            summary = {'result': 'Passed', 'totalTestCount': len(tests), 'passedTests': len(tests),
                       'failedTests': 0, 'expectedFailures': 0, 'skippedTests': 0}
            audit.validate_test_summary(summary, tests, suite)
            with self.assertRaisesRegex(ValueError, 'Incomplete'):
                audit.validate_test_summary(summary, sorted(tests)[1:], suite)
            skipped = dict(summary, passedTests=len(tests) - 1, skippedTests=1)
            if suite == 'acceptance':
                audit.validate_test_summary(skipped, tests, suite)
            else:
                with self.assertRaisesRegex(ValueError, 'did not execute'):
                    audit.validate_test_summary(skipped, tests, suite)

    def test_local_result_must_execute_every_selected_case_without_skips(self):
        selected = ['test01TapAndDoubleTap']
        passed = {'result': 'Passed', 'totalTestCount': 1, 'passedTests': 1,
                  'failedTests': 0, 'expectedFailures': 0, 'skippedTests': 0}
        audit.validate_test_summary(passed, selected)
        for change in [dict(totalTestCount=0, passedTests=0), dict(skippedTests=1, passedTests=0),
                       dict(totalTestCount=2, passedTests=2), dict(failedTests=1), dict(expectedFailures=1),
                       dict(result='Cancelled')]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, 'did not execute'):
                audit.validate_test_summary({**passed, **change}, selected)

    def test_unknown_or_prefixed_selectors_fail_before_preparation(self):
        for selected in ['testDoesNotExist', 'InteractionQATests/test01EntryAndReading', 'test01EntryAndReading()']:
            with self.subTest(selected=selected), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                args = types.SimpleNamespace(artifact=str(root), phase='invalid-selector', source_ref=None, only=[selected])
                with mock.patch.object(pathlib.Path, 'home', return_value=root), \
                     mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=40 * 1024**3)), \
                     mock.patch.object(audit, 'prepare', side_effect=AssertionError('Invalid selector reached preparation')) as prepare:
                    with self.assertRaisesRegex(SystemExit, 'plain test method'):
                        audit.run(args)
                    prepare.assert_not_called()
                self.assertEqual(list(root.iterdir()), [], 'Invalid selection cannot reserve or generate a misleading empty run')

    def test_disk_floor_blocks_only_below_ten_gib_before_preparation(self):
        for free, blocked in [(10 * 1024**3 - 1, True), (10 * 1024**3, False), (11 * 1024**3, False)]:
            with self.subTest(free=free), tempfile.TemporaryDirectory() as directory:
                root = pathlib.Path(directory)
                args = types.SimpleNamespace(artifact=str(root), phase='disk-boundary', source_ref=None)
                with mock.patch.object(pathlib.Path, 'home', return_value=root), \
                     mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=free)), \
                     mock.patch.object(audit, 'prepare', side_effect=StopAtPreparation) as prepare:
                    if blocked:
                        with self.assertRaises(SystemExit): audit.run(args)
                        prepare.assert_not_called()
                    else:
                        with self.assertRaises(StopAtPreparation): audit.run(args)
                        prepare.assert_called_once()

    def test_build_jobs_are_bounded_and_can_be_serial_on_shared_host(self):
        self.assertEqual(audit.build_jobs({}), 2)
        self.assertEqual(audit.build_jobs({'TORMIE_QA_XCODE_JOBS': '1'}), 1)
        for value in ['0', '3', '-1', 'unbounded', '1;other']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                audit.build_jobs({'TORMIE_QA_XCODE_JOBS': value})

    def test_pause_requires_explicit_owner_exception_and_marker_stays_unchanged(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            marker = root / '.agent-pause'
            original = b'incident-owned-pause\n'
            marker.write_bytes(original)
            args = types.SimpleNamespace(artifact=str(root), phase='owner-approved', source_ref=None)
            with mock.patch.object(pathlib.Path, 'home', return_value=root), \
                 mock.patch.object(audit.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=40 * 1024**3)), \
                 mock.patch.object(audit, 'prepare', side_effect=StopAtPreparation) as prepare:
                with self.assertRaisesRegex(SystemExit, 'Agent pause is active'):
                    audit.run(args)
                prepare.assert_not_called()
                args.pause_exception_reason = 'GET-372: explicit owner approval in current chat'
                with self.assertRaises(StopAtPreparation):
                    audit.run(args)
                prepare.assert_called_once()
            self.assertEqual(marker.read_bytes(), original)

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
                prepare.assert_called_once_with(root.resolve(), None, 'retry', product04=False)
                launch.assert_not_called()
            marker = root / '.phase-retry.started.json'
            reserved = marker.read_bytes()
            with self.assertRaisesRegex(SystemExit, 'fresh --phase'):
                audit.reserve_phase(root, 'retry')
            self.assertEqual(marker.read_bytes(), reserved)
            self.assertEqual(old.read_bytes(), b'previous revision\n')

    def test_preparation_uses_revision_sources_and_keeps_phase_sources_separate(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            repo = root / 'synthetic-repo'
            ios = repo / 'apps/ios'
            (ios / 'Release').mkdir(parents=True)
            (ios / 'Nested').mkdir()
            (ios / 'Core.swift').write_text('struct HistoricalCore {}\n')
            (ios / 'HistoricalOnly.swift').write_text('struct HistoricalOnly {}\n')
            (ios / 'TormieReleaseApp.swift').write_text('struct ExcludedReleaseEntry {}\n')
            (ios / 'Nested/Ignored.swift').write_text('struct NestedFile {}\n')
            (ios / 'Release/Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': 'synthetic.invalid'}))
            marks = ios / 'Resources/ConnectApps'
            marks.mkdir(parents=True)
            (marks / 'notion.png').write_bytes(b'synthetic-provider-mark')
            assets = repo / 'design/assets/tormie'
            assets.mkdir(parents=True)
            for name in ['app-icon', 'idle', 'wave', 'listening', 'thinking', 'saved', 'rest', 'photo']:
                (assets / (name + '.png')).write_bytes(b'synthetic-copy-only-asset')
            portraits = repo / 'apps/website/public/assets/agents'
            portraits.mkdir(parents=True)
            for kind in ('pi', 'codex', 'claude'):
                (portraits / f'{kind}.png').write_bytes(f'synthetic {kind} portrait'.encode())
            subprocess.run(['git', 'init', '-q', str(repo)], check=True)
            subprocess.run(['git', 'add', '.'], cwd=repo, check=True)
            subprocess.run(['git', '-c', 'user.name=Synthetic test', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'Synthetic historical sources'], cwd=repo, check=True)
            revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
            (ios / 'Core.swift').write_text('struct CurrentCore {}\n')
            (ios / 'HistoricalOnly.swift').unlink()
            (ios / 'AgentSpaceCore.swift').write_text('struct CurrentAgent {}\n')
            (ios / 'WatchPhoneBridge.swift').write_text('struct CurrentWatchBridge {}\n')
            watch = repo / 'apps/watch'
            watch.mkdir()
            for name in ['WatchProtocol.swift', 'WatchCaptureJournal.swift', 'WatchMessages.swift', 'WatchApp.swift']:
                (watch / name).write_text('// synthetic shared dependency: ' + name + '\n')
            artifact = root / 'artifact'
            artifact.mkdir()
            with mock.patch.object(audit, 'REPO', repo), mock.patch.object(audit, 'command') as generate:
                audit.prepare(artifact, None, 'current')
                current_path = artifact / json.loads((artifact / 'project.yml').read_text())['targets']['InteractionQA']['sources'][0]
                self.assertEqual({path.name for path in current_path.glob('*.swift')},
                                 {'Core.swift', 'AgentSpaceCore.swift', 'WatchPhoneBridge.swift',
                                  'WatchProtocol.swift', 'WatchCaptureJournal.swift', 'WatchMessages.swift'})
                for kind in ('pi', 'codex', 'claude'):
                    self.assertEqual((artifact / 'TormieAssets/Agents' / f'{kind}.png').read_bytes(),
                                     (portraits / f'{kind}.png').read_bytes())
                audit.prepare(artifact, revision, 'baseline')
                historical_path = artifact / json.loads((artifact / 'project.yml').read_text())['targets']['InteractionQA']['sources'][0]
                self.assertEqual(generate.call_count, 2)
            self.assertEqual({path.name for path in historical_path.glob('*.swift')}, {'Core.swift', 'HistoricalOnly.swift'})
            self.assertEqual((historical_path / 'Core.swift').read_text(), 'struct HistoricalCore {}\n')
            self.assertNotEqual(current_path, historical_path)
            self.assertEqual((current_path / 'Core.swift').read_text(), 'struct CurrentCore {}\n')
            self.assertTrue((current_path / 'AgentSpaceCore.swift').exists())

    def test_pid_requires_exact_own_executable_path(self):
        own = pathlib.Path('/tmp/installed/InteractionQA.app/InteractionQA')
        foreign = '/tmp/another-container/InteractionQA.app/InteractionQA'
        self.assertIsNone(audit.exact_executable_pid(f' 101 {foreign}\n102 InteractionQA\n', own))
        self.assertEqual(audit.exact_executable_pid(f'101 {foreign}\n 202 {own}\n', own), '202')
        self.assertIsNone(audit.exact_executable_pid(f'202 {own} --other-arguments\n', own))


if __name__ == '__main__':
    unittest.main()
