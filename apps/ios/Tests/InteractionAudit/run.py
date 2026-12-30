#!/usr/bin/env python3
"""Run native interaction checks against a disposable synthetic-only service."""
import argparse
import contextlib
import datetime
import hashlib
import json
import os
import pathlib
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.request
import uuid
import zlib
import binascii

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[3]
GUARD = pathlib.Path.home() / '.local/bin/dev-ios-session'
QA_BUNDLE = os.environ.get('TORMIE_QA_BUNDLE', 'com.tormie.qa.get366')
PRODUCT04_TEST = 'testPRODUCT04CrossClientSync'
SERVICE_STARTUP_SECONDS = 120
if not QA_BUNDLE.startswith('com.tormie.qa.') or not QA_BUNDLE.replace('.', '').isalnum():
    raise SystemExit('Use an isolated com.tormie.qa.* bundle identifier.')


def build_jobs(environment):
    value = environment.get('TORMIE_QA_XCODE_JOBS', '2')
    if value not in ['1', '2']:
        raise ValueError('TORMIE_QA_XCODE_JOBS must be 1 or 2.')
    return int(value)


def test_methods():
    return set(re.findall(r'^\s*func\s+(test\w+)\s*\(', (HERE / 'UITests.swift').read_text(), re.MULTILINE))


def suite_methods(suite):
    # Keep the numbered interaction scenarios together. Every other UI case,
    # including newly added cases, runs in the independent workspace job.
    methods = test_methods() - {PRODUCT04_TEST}
    numbered = {name for name in methods if re.match(r'^test[0-9]', name)}
    return sorted({'acceptance': numbered, 'workspace': methods - numbered}[suite])


def validate_selected_tests(selected):
    if not selected:
        return
    methods = test_methods()
    for name in selected:
        if name not in methods:
            raise SystemExit(f'Use --only with an existing plain test method name, without a class prefix or parentheses: {name!r}')


def validate_test_summary(data, selected, suite=None):
    methods = test_methods()
    expected = len(set(selected)) if selected else len(methods - {PRODUCT04_TEST})
    if suite and sorted(selected) != suite_methods(suite):
        raise ValueError('Incomplete native UI suite selection.')
    # Only the numbered suite contains the four optional real-provider cases.
    allowed_skips = 4 if not selected or suite == 'acceptance' else 0
    passed = data.get('passedTests', 0)
    skipped = data.get('skippedTests', 0)
    if (expected <= 0 or data.get('result') != 'Passed' or data.get('totalTestCount') != expected
            or data.get('failedTests') != 0 or data.get('expectedFailures', 0) != 0
            or passed <= 0 or skipped < 0 or skipped > allowed_skips
            or passed + skipped != expected):
        raise ValueError('The native UI run did not execute and pass its required test selection.')


def validate_test_phase(root, phase):
    # XCTest can report all expected methods passing while executing a cached
    # runner from another build. Require receipts from both compiled targets.
    with (root / f'ui-{phase}.log').open(errors='replace') as log:
        observed = {found.group(1) for line in log
                    if (found := re.search(r'Audit harness phase: ([A-Za-z0-9-]+)', line))}
    receipt = root / f'{phase}-host.txt'
    if observed != {phase} or not receipt.is_file() or receipt.read_text() != phase:
        raise ValueError('The QA runner or app did not execute the requested phase. Use a fresh isolated QA bundle.')


def phase_evidence(root, phase):
    exact = {f'{phase}.xcresult', f'.phase-{phase}.started.json'}
    exact.update(f'{kind}-{phase}{suffix}' for kind, suffix in [
        ('service', '.log'), ('metadata', '.json'), ('build', '.log'),
        ('ui', '.log'), ('trace', '.log'), ('profile', '.trace'), ('cpu', '.txt')])
    prefixes = (f'events-{phase}-', f'{phase}-', f'synthetic-config-before-{phase}-')
    return sorted(path.name for path in root.iterdir() if path.name in exact or path.name.startswith(prefixes))


def reserve_phase(root, phase):
    """Reserve even failed attempts before preparing sources or replacing evidence."""
    existing = phase_evidence(root, phase)
    if existing:
        raise SystemExit(f'Phase {phase!r} already has evidence ({existing[0]}). Choose a fresh --phase.')
    try:
        with (root / f'.phase-{phase}.started.json').open('x') as marker:
            json.dump({'phase': phase, 'started_at': datetime.datetime.now(datetime.timezone.utc).isoformat()}, marker)
    except FileExistsError:
        raise SystemExit(f'Phase {phase!r} is already reserved. Choose a fresh --phase.')


def exact_executable_pid(processes, executable):
    """Match ps's complete executable path, never its basename or command arguments."""
    for line in processes.splitlines():
        fields = line.strip().split(None, 1)
        if len(fields) == 2 and fields[0].isdigit() and fields[1] == str(executable):
            return fields[0]
    return None


def current_qa_pid(device):
    try:
        probe = subprocess.run(['xcrun', 'simctl', 'get_app_container', device, QA_BUNDLE, 'app'], capture_output=True, text=True)
    except OSError:
        return None
    if probe.returncode != 0:
        return None
    container = pathlib.Path(probe.stdout.strip())
    if not container.is_absolute() or container.suffix != '.app':
        return None
    try:
        info = plistlib.loads((container / 'Info.plist').read_bytes())
    except (OSError, plistlib.InvalidFileException, ValueError):
        return None
    if info.get('CFBundleIdentifier') != QA_BUNDLE or info.get('CFBundleExecutable') != 'InteractionQA':
        return None
    try:
        processes = subprocess.check_output(['ps', '-axo', 'pid=,comm='], text=True)
    except (OSError, subprocess.SubprocessError):
        return None
    return exact_executable_pid(processes, container / 'InteractionQA')


def wait_for_qa_pid(test, device, previous_pid):
    deadline = time.monotonic() + 25
    while test.poll() is None and time.monotonic() < deadline:
        pid = current_qa_pid(device)
        if pid is not None and pid != previous_pid:
            return pid
        time.sleep(0.25)
    return None


def finish_process(process, timeout=10, interrupt=False):
    """Bound cleanup to the exact child, including interruption/error paths."""
    if process.poll() is None and interrupt:
        try:
            process.send_signal(2)
        except ProcessLookupError:
            pass
    try:
        process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def command(arguments, **kwargs):
    return subprocess.run([str(x) for x in arguments], check=True, **kwargs)


def write_changed(path, content):
    data = content.encode() if isinstance(content, str) else content
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)


def source_text(name, revision):
    if revision:
        return subprocess.check_output(['git', 'show', f'{revision}:apps/ios/{name}'], cwd=REPO).decode()
    return (REPO / 'apps/ios' / name).read_text()


def source_names(revision):
    if revision:
        names = subprocess.check_output(['git', 'ls-tree', '-z', '--name-only', f'{revision}:apps/ios'], cwd=REPO).decode().split('\0')
    else:
        names = [path.name for path in (REPO / 'apps/ios').glob('*.swift')]
    return sorted(name for name in names if name.endswith('.swift') and name != 'TormieReleaseApp.swift')


def prepare(root, revision, phase, *, product04=False):
    # Keep baseline/current generated sources separate, including files removed
    # from a later revision. Earlier phase evidence must remain inspectable.
    sources = root / f'qa-src-{phase}'
    sources.mkdir(exist_ok=True)
    names = source_names(revision)
    share = False
    for name in names:
        text = source_text(name, revision)
        text = text.replace('@Environment(\\.accessibilityReduceMotion) private var reduceMotion', 'private var reduceMotion: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_REDUCE_MOTION"] == "1" || UIAccessibility.isReduceMotionEnabled }')
        text = text.replace('@Environment(\\.accessibilityReduceTransparency) private var reduceTransparency', 'private var reduceTransparency: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_REDUCE_TRANSPARENCY"] == "1" || UIAccessibility.isReduceTransparencyEnabled }')
        if name == 'LiveCore.swift':
            # The empty-inbox scenario needs a clean local outbox, including
            # on its second launch. Never delete conflicts from other tests.
            root_component = '.first!.appendingPathComponent("Tormie-Accounts")'
            text = text.replace(root_component, """.first!.appendingPathComponent(
        ProcessInfo.processInfo.environment["TORMIE_QA_EMPTY_OUTBOX"] == "1"
          ? "Tormie-QA-Sync-Inbox" : "Tormie-Accounts")""", 1)
        if name == 'SystemCaptureCore.swift':
            if 'struct SystemShareSelection:' in text:
                share = True
                extension = source_text('Extensions/Share/ShareViewController.swift', revision)
                write_changed(sources / 'ShareViewController.swift', extension)
            text = text.replace('  static func live() throws -> Self {', """  static func live() throws -> Self {
    if ProcessInfo.processInfo.environment["TORMIE_QA_SHARE"] == "1" {
      return Self(root: URL(fileURLWithPath: QAMetrics.root).appendingPathComponent("synthetic-share-journal"))
    }
    if ProcessInfo.processInfo.environment["TORMIE_QA_SYSTEM_JOURNAL"] == "1" {
      return Self(root: URL(fileURLWithPath: QAMetrics.root).appendingPathComponent("synthetic-system-journal"))
    }""", 1)
        if name == 'ChatAttachmentPicker.swift':
            # Use a generated portrait instead of accessing the tester's Photos library.
            text = text.replace('if allowed, !recent.isEmpty {', """if ProcessInfo.processInfo.environment["TORMIE_QA_IMPORT_PHOTO"] == "recent" {
        Button("Synthetic recent photo") {
          Task { await selectRecent(URL(fileURLWithPath: QAMetrics.root + "/synthetic-portrait.png"), "image/png") }
        }.accessibilityIdentifier("qa-recent")
      } else if allowed, !recent.isEmpty {""", 1)
        if name == 'LiveSheets.swift':
            text = text.replace('      correctionError = success ? nil : language.text(.iosEditCheckpointFailed)',
                '''      if success, let draft {
        QAMetrics.mark("transcript-checkpoint", ["id": draft.slot.recordID, "bytes": draft.text.utf8.count])
      }
      correctionError = success ? nil : language.text(.iosEditCheckpointFailed)''', 1)
            # A durable checkpoint, not a fixed delay, permits interruption.
            text = text.replace('let success = await write.value\n      if isCurrent, !closing, ticket == requestID, !write.isCancelled { checkpointFailed = !success }',
                '''let success = await write.value
      if isCurrent, !closing, ticket == requestID, !write.isCancelled {
        checkpointFailed = !success
        if success, let value {
          QAMetrics.mark("record-editor-checkpoint", ["id": value.slot.recordID, "bytes": value.text.utf8.count,
            "additions": value.additions.count])
        }
      }''', 1)
            # Older baseline writers had one staging method for both pickers.
            selected_photo = ('_ = await stageAttachment(url, input: .photoPicker)'
                              if 'func stageAttachment(_ url: URL, input: AttachmentInput)' in text
                              else 'await attach(url)')
            text = text.replace('if startWithPhotos {\n', """let fixture = ProcessInfo.processInfo.environment["TORMIE_QA_IMPORT_PHOTO"]
          ?? (QAMetrics.product04PhotoImport ? "synthetic" : nil)
        if let fixture, ["synthetic", "capture-retry"].contains(fixture), stagedAttachment == nil {
          for suffix in ["-image.png", "-portrait.png"] {
            let url = URL(fileURLWithPath: QAMetrics.root + "/" + fixture + suffix)
            if fixture == "capture-retry" {
              // PRODUCT05 enables capture feedback for two selected photos.
              // Files imports must never inherit that preference.
              __SELECTED_PHOTO__
            } else {
              await attach(url)
            }
          }
        } else if startWithPhotos {
""".replace("__SELECTED_PHOTO__", selected_photo), 1)
            # The Photos provider is substituted inside the button action only.
            # The editor, file staging, revision and asset upload remain real.
            text = text.replace('focused = false; choosePhoto = true\n          }.disabled(!canAppend', """if ProcessInfo.processInfo.environment["TORMIE_QA_EDIT_PHOTO"] == "1" {
              prepareAttachments {
                do {
                  try await addAttachment(URL(fileURLWithPath: QAMetrics.root + "/synthetic-portrait.png"))
                  return 0
                } catch { return 1 }
              }
            } else { focused = false; choosePhoto = true }
          }.disabled(!canAppend""", 1)
        if name == 'SystemCaptureBridge.swift':
            # Leave the same closed audio and recording-phase manifest that
            # survive an interruption. Never open a real microphone.
            text = text.replace('    context = next\n    discoverRecordings()', '''    context = next
    let interrupt = URL(fileURLWithPath: QAMetrics.root + "/seed-interrupted-voice")
    if ProcessInfo.processInfo.environment["TORMIE_QA_SYSTEM_JOURNAL"] == "1",
      FileManager.default.fileExists(atPath: interrupt.path) {
      try FileManager.default.removeItem(at: interrupt)
      let storage = SystemRecordingDraftStore()
      let draft = try storage.begin(account: next.account)
      try QAMetrics.writeOfflineVoiceFixture(to: storage.audioURL(draft))
      QAMetrics.mark("interrupted-original", ["id": draft.id.uuidString.lowercased(), "url": storage.audioURL(draft).path])
    }
    discoverRecordings()''', 1)
        if name == 'SystemRecordingCore.swift':
            # Fail only the selected synthetic recording's metadata write.
            # No capacity, permissions or protection settings change on disk.
            point = '    try writeManifest(JSONEncoder().encode(draft), destination ?? manifest(draft))'
            if point in text:
                text = text.replace(point, """    if ProcessInfo.processInfo.environment["TORMIE_QA_RECORDING_DRAFT"] == "1",
       FileManager.default.fileExists(atPath: manifest(draft).deletingPathExtension().appendingPathExtension("qa-full").path) {
      throw CocoaError(.fileWriteOutOfSpace)
    }
""" + point, 1)
        if name == 'SystemRecording.swift' and 'func reloadDrafts(store:' in text:
            seam = '  func openDraft(_ draft: SystemRecordingDraft) {'
            if text.count(seam) != 1:
                raise RuntimeError('Expected a single recording review opener')
            text = text.replace(seam, """  func qaBindWriter(_ delivery: SystemRecordingDelivery?, store: WorkspaceStore?) {
    guard let delivery, let target = delivery.writingTarget, let store,
      target == store.writingRecordingTarget, let current = result, !current.isSaved else { return }
    reviewDelivery = delivery
    result = .init(draft: current.draft, duration: current.duration, destination: .writing,
      transcript: current.transcript, isSaved: false, needsReviewCheckpoint: current.needsReviewCheckpoint,
      allowsTranscriptionOnSave: true)
    store.currentWritingRecorder = { [weak self] in self?.writingTarget }
  }
""" + seam, 1)
        if name == 'SystemRecordingViews.swift':
            # Seed the real local journal without depending on the simulator microphone.
            reloads = ('        recording.reloadDrafts(store: store)\n', '        recording.reloadDrafts()\n')
            if sum(text.count(p) for p in reloads) != 1:
                raise RuntimeError('Expected a single recording reload in SystemRecordingViews')
            reload = next(p for p in reloads if p in text)
            writer = reload == reloads[0]
            prepare_writer = """            if destination == .writing {
              draft.prepareReview(duration: 445, terminal: nil, continuous: false,
                localText: nil, provisional: draft.preview ?? "")
            }
""" if writer else ''
            bind_writer = '            if destination == .writing { recording.qaBindWriter(delivery, store: store) }\n' if writer else ''
            text = text.replace(reload, """        if ProcessInfo.processInfo.environment["TORMIE_QA_RECORDING_DRAFT"] == "1", sessionID == nil,
          let context = try? SystemCaptureJournal.live().currentContext() {
          do {
            let storage = SystemRecordingDraftStore()
            var draft = try storage.begin(account: context.account)
            draft.preview = "明天上午去看展。回来的路上，记得去街角的书店取书。\\n\\n下午三点，和小林聊聊新项目的第一版。"
            try QAMetrics.writeOfflineVoiceFixture(to: storage.audioURL(draft))
""" + prepare_writer + """            try storage.ready(draft)
    """ + reload + """            recording.openDraft(draft)
""" + bind_writer + """            sessionID = draft.id
            QAMetrics.mark("recording-draft-fixture", ["id": draft.id.uuidString.lowercased(), "url": storage.audioURL(draft).path])
            return
          } catch { recording.error = error.localizedDescription }
        }
""" + reload, 1)
        if name == 'LiveRecordCard.swift':
            # Only compress the elapsed-time threshold in the isolated host.
            # GET and POST still pass through the real workspace and HTTP routes.
            text = text.replace('let delay = progress.timeIntervalSinceNow + 90',
                'let delay = progress.timeIntervalSinceNow + 0.5')
            text = text.replace('private func setExpansion(_ next: Bool) {', 'private func setExpansion(_ next: Bool) {\n    QAMetrics.mark("set-expansion", ["id": record.id, "old": expanded, "next": next])')
            text = text.replace('longPressedAt = ProcessInfo.processInfo.systemUptime', 'QAMetrics.mark("card-long-press", ["id": record.id]); longPressedAt = ProcessInfo.processInfo.systemUptime')
            text = text.replace('private func toggleExpansion() {', 'private func toggleExpansion() {\n    QAMetrics.mark("expansion-request", ["id": record.id, "expanded": !expanded])')
            text = text.replace('TapGesture(count: 2).onEnded { onEdit() }', 'TapGesture(count: 2).onEnded { QAMetrics.mark("double-tap"); onEdit() }')
            text = text.replace('exclusively(before: TapGesture(count: 1).onEnded {', 'exclusively(before: TapGesture(count: 1).onEnded {\n          QAMetrics.mark("single-tap");')
        if name == 'LiveWorkspace.swift':
            # QA offline-recorder launches use the in-app VoiceCapture module.
            # The generated QA bundle has no capture App Group, so the system
            # recording coordinator would fail before the stand-in microphone.
            text = text.replace(
                '  private func openRecorder(destination: SystemRecordingDestination = .notes) {',
                '''  private func openRecorder(destination: SystemRecordingDestination = .notes) {
    if QAMetrics.offlineVoiceStandIn {
      guard !voiceActive else { return }
      voiceNotice = nil; voiceLocked = false
      voiceStartTask = Task { await voiceCapture.start() }
      return
    }''', 1)
            text = text.replace('var readingWidth = false', 'var readingWidth = false\n  var qaBubbleSample = ""', 1)
            text = text.replace('ChatMessageSurface(fromUser: false, readingWidth: readingWidth, indicator: { EmptyView() }) {', '''let qaBubbleSample = text == "SYNTHETIC quick reply." ? "short"
      : text.hasPrefix("SYNTHETIC architecture answer.") ? "reading" : ""
    ChatMessageSurface(fromUser: false, readingWidth: readingWidth, qaBubbleSample: qaBubbleSample, indicator: { EmptyView() }) {''', 1)
            text = text.replace('.frame(maxWidth: readingWidth ? 680 : nil, alignment: .leading)', '''.frame(maxWidth: readingWidth ? 680 : nil, alignment: .leading)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width in
          if !qaBubbleSample.isEmpty { QAMetrics.mark("assistant-bubble-width", ["sample": qaBubbleSample, "width": width]) }
        }''', 1)
            text = text.replace(
                'private func presentShare(_ document: ShareCardDocument, owner: WorkspaceIdentity?, session: UUID) {',
                'private func presentShare(_ document: ShareCardDocument, owner: WorkspaceIdentity?, session: UUID) {\n'
                '    QAMetrics.mark("record-share-request", ["ownerMatches": owner != nil && owner == store.identity, "sessionMatches": session == store.writingSessionID])', 1)
            # Drive the UIKit notification in the generated QA app. The
            # simulator's framebuffer screenshot does not deliver that event.
            text = text.replace('content.overlay(alignment: .bottomTrailing) {\n      if let suggestion',
                '''content.overlay(alignment: .bottomLeading) {
      if enabled, ProcessInfo.processInfo.environment["TORMIE_QA_SCREENSHOT_EVENT"] == "1" {
        Button("Simulate screenshot event") {
          NotificationCenter.default.post(name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        }.padding(.leading, 16).padding(.bottom, bottomInset + 4)
          .accessibilityIdentifier("qa-screenshot-event")
      }
    }.overlay(alignment: .bottomTrailing) {
      if let suggestion''', 1)
            text = text.replace('let candidates = records().filter { ShareCardDocument.record($0).hasContent }',
                'let candidates = records().filter { ShareCardDocument.record($0).hasContent }\n      QAMetrics.mark("screenshot-share-candidates", ["count": candidates.count])', 1)
            text = text.replace('.onChange(of: store.messages.last?.id) { _, _ in followTail(proxy) }', '.onChange(of: store.messages.last?.id) { _, _ in QAMetrics.completedReply(store.messages.last); followTail(proxy) }')
            text = text.replace('.onChange(of: store.messages.last?.id) { _, _ in settleViewport(proxy) }', '.onChange(of: store.messages.last?.id) { _, _ in QAMetrics.completedReply(store.messages.last); settleViewport(proxy) }')
            text = text.replace('latest.update(distance: metrics.distance, viewport: metrics.height)', 'QAMetrics.chatGeometry(distance: metrics.distance, height: metrics.height)\n            latest.update(distance: metrics.distance, viewport: metrics.height)')
            text = text.replace('private func followTail(_ proxy: ScrollViewProxy) {', 'private func followTail(_ proxy: ScrollViewProxy) {\n    QAMetrics.mark("chat-follow-request", ["active": tracker.active, "following": tracker.policy.mayFollow, "distance": tracker.policy.distance])')
            text = text.replace('latest.update(distance: new.bottomDistance, viewport: new.height)', 'QAMetrics.chatGeometry(distance: new.bottomDistance, height: new.height)\n      latest.update(distance: new.bottomDistance, viewport: new.height)')
            text = text.replace('private func settleViewport(_ proxy: ScrollViewProxy, afterContent: Bool = false) {', 'private func settleViewport(_ proxy: ScrollViewProxy, afterContent: Bool = false) {\n    QAMetrics.mark("chat-settlement-request", ["afterContent": afterContent])')
            start = text.find('private func settleViewport(_ proxy: ScrollViewProxy, afterContent: Bool = false) {')
            end = text.find('private func followTail(_ proxy: ScrollViewProxy) {', start)
            if start >= 0 and end > start:
                section = text[start:end].replace('scrollToBottom(proxy)', 'QAMetrics.mark("chat-settlement-execute"); scrollToBottom(proxy)')
                text = text[:start] + section + text[end:]
            # Other controls, including Retry, share the same SwiftUI button initializer.
            start = text.find('private struct ReturnToLatestButton: View {')
            end = text.find('\n}', start)
            if start >= 0 and end > start:
                section = text[start:end].replace('Button(action: action) {', 'Button { QAMetrics.mark("return-latest"); action() } label: {', 1)
                text = text[:start] + section + text[end:]
            text = text.replace('latest.update(distance: new.offset, viewport: new.viewportHeight - new.topInset - new.bottomInset)', 'latest.update(distance: new.offset, viewport: new.viewportHeight - new.topInset - new.bottomInset)\n      QAMetrics.recordsGeometry(offset: new.offset, height: new.viewportHeight, top: new.topInset, bottom: new.bottomInset, visible: latest.visible)')
            text = text.replace('private func changePage(_ next: Int) {', 'private func changePage(_ next: Int) {\n    QAMetrics.mark("page-request", ["next": next])')
            text = text.replace('.onChange(of: tab) { _, _ in stopVoiceForNavigation();', '.onChange(of: tab) { _, next in QAMetrics.mark("page-changed", ["next": next]); stopVoiceForNavigation();')
            text = text.replace('.onChange(of: tab) { _, next in stopVoiceForNavigation();', '.onChange(of: tab) { _, next in QAMetrics.mark("page-changed", ["next": next]); stopVoiceForNavigation();')
            text = text.replace('.animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)', '.animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)\n      .onChange(of: configuration.isPressed) { _, next in QAMetrics.mark("press-state", ["pressed": next]) }')
        if name in ('NativeCaptureControls.swift', 'VoiceTrackingButton.swift'):
            text = text.replace('.sensoryFeedback(.selection, trigger: cancelArmed)',
                '.onAppear { QAMetrics.mark("voice-module-holding", ["holding": holding]) }\n      .onChange(of: holding) { _, next in QAMetrics.mark("voice-module-holding", ["holding": next]) }\n      .sensoryFeedback(.selection, trigger: cancelArmed)')
            text = text.replace('levels.append(capture.microphoneLevel())', 'levels.append(QAMetrics.microphoneLevel(capture.microphoneLevel()))')
            text = text.replace('view.activation = activation; view.interrupted = interrupted',
                'view.activation = activation; view.interrupted = interrupted\n    if identifier == "chat-voice" || identifier == "chat-input-voice" { let rect = view.convert(view.bounds, to: view.window); QAMetrics.mark("chat-voice-update", ["view": String(ObjectIdentifier(view).hashValue), "active": active, "tracking": view.isTracking, "x": rect.midX, "y": rect.midY]) }')
            text = text.replace('origin = touch.location(in: window)',
                'origin = touch.location(in: window)\n    if accessibilityIdentifier == "chat-voice" || accessibilityIdentifier == "chat-input-voice" { QAMetrics.mark("chat-voice-touch", ["phase": "begin", "view": String(ObjectIdentifier(self).hashValue)]) }')
            text = text.replace('override func endTracking(_ touch: UITouch?, with event: UIEvent?) {',
                'override func endTracking(_ touch: UITouch?, with event: UIEvent?) {\n    if accessibilityIdentifier == "chat-voice" || accessibilityIdentifier == "chat-input-voice" { QAMetrics.mark("chat-voice-touch", ["phase": "end", "view": String(ObjectIdentifier(self).hashValue)]) }')
            text = text.replace('private func send(_ next: VoicePressIntent.Action) {',
                'private func send(_ next: VoicePressIntent.Action) {\n    if accessibilityIdentifier == "chat-voice" || accessibilityIdentifier == "chat-input-voice" { QAMetrics.mark("chat-voice-action", ["action": String(describing: next), "view": String(ObjectIdentifier(self).hashValue)]) }')
        if name == 'LiveChatComposer.swift':
            # The synthetic microphone belongs to ChatVoiceController. The
            # system recorder requires an App Group absent from the QA bundle.
            for entry, stand_in in [
                ('case .voice: openRecorder()',
                 'case .voice: if QAMetrics.chatVoiceStandIn { voice = true } else { openRecorder() }'),
                # Keep the production language setup before the device-only recorder.
                ('focused = false; openRecorder()',
                 'focused = false; if QAMetrics.chatVoiceStandIn { chatVoice.handsFree(store) } else { openRecorder() }'),
            ]:
                if text.count(entry) != 1:
                    raise RuntimeError('Update the synthetic chat recorder entry point: ' + entry)
                text = text.replace(entry, stand_in, 1)
        if name == 'VoiceCapture.swift':
            # Only the generated QA app substitutes permission and the audio engine.
            # Production attempt/owner guards, manifests, controller, UIKit tracking
            # and the durable original-message path remain in use.
            text = text.replace('let permitted = await AVAudioApplication.requestRecordPermission()',
                'let permitted = await QAMetrics.voicePermission()')
            text = text.replace('let attempt = startAttempt.begin(ownerKey: owner.storageKey)',
                'let attempt = startAttempt.begin(ownerKey: owner.storageKey)\n    if QAMetrics.chatVoiceStandIn { QAMetrics.chatVoiceAttempt = attempt }')
            text = text.replace('try AVAudioSession.sharedInstance().setCategory(.record, mode: .measurement)',
                'if QAMetrics.offlineVoiceStandIn {\n        try QAMetrics.writeOfflineVoiceFixture(to: url)\n        selectedID = draft.id; startedAt = Date(); recording = true; drafts.insert(draft, at: 0)\n        QAMetrics.mark("offline-voice-started", ["id": draft.id.uuidString.lowercased()]); return\n      }\n      if QAMetrics.chatVoiceStandIn {\n        try QAMetrics.writeOfflineVoiceFixture(to: url, chatID: draft.id)\n        selectedID = draft.id; startedAt = Date(); recording = true; drafts.insert(draft, at: 0)\n        QAMetrics.mark("chat-voice-started", ["id": draft.id.uuidString]); return\n      }\n      try AVAudioSession.sharedInstance().setCategory(.record, mode: .measurement)')
            text = text.replace('guard let engine else { return }',
                'guard let engine else {\n      if QAMetrics.offlineVoiceStandIn, recording, let owner = identity, let id = selectedID {\n        duration = startedAt.map { max(0, Date().timeIntervalSince($0)) } ?? 0; recording = false; startedAt = nil\n        do { try storage.finish(identity: owner, id: id); reload() }\n        catch { self.error = "The synthetic recording could not be finalized." }\n        return\n      }\n      if QAMetrics.chatVoiceStandIn, recording, let owner = identity, let id = selectedID {\n        duration = startedAt.map { max(0, Date().timeIntervalSince($0)) } ?? 0; recording = false; startedAt = nil\n        try? storage.finish(identity: owner, id: id); reload()\n        let draft = try? storage.load(identity: owner, id: id)\n        let bytes = draft.flatMap { try? Data(contentsOf: storage.audioURL(identity: owner, draft: $0)) }\n        QAMetrics.mark("chat-voice-stopped", ["id": id.uuidString, "recording": recording, "starting": starting, "phase": draft?.phase ?? "missing", "bytesRetained": bytes != nil && bytes == (try? Data(contentsOf: QAMetrics.chatVoiceFixture(id.uuidString))), "attemptAccepted": QAMetrics.chatVoiceAttempt.map { startAttempt.accepts($0, ownerKey: owner.storageKey) } ?? false])\n      }; return\n    }')

        if name == 'ChatComposerMedia.swift':
            text = text.replace('player.play(); playing = true;',
                'player.play(); QAMetrics.mark("voice-play-called"); playing = true;', 1)
            text = text.replace('let current = next.currentTime().seconds',
                '''let current = next.currentTime().seconds
            if self.speed != 1, current.isFinite, next.timeControlStatus == .playing {
              QAMetrics.mark("voice-speed-observed", ["rate": Double(next.rate), "seconds": current])
            }''', 1)
            text = text.replace('func prepare(localURL: URL?, durationHint: Double?) async {',
                'func prepare(localURL: URL?, durationHint: Double?) async {\n    QAMetrics.mark("voice-player-prepare")')
            text = text.replace('release(); error = "This recording couldn’t play. Tap Play to retry."',
                'if let issue = player?.currentItem?.error ?? player?.error { let error = issue as NSError; QAMetrics.mark("voice-player-failure", ["domain": error.domain, "code": error.code]) }\n      release(); error = "This recording couldn’t play. Tap Play to retry."')
            text = text.replace('private func seekAndPlay(_ seconds: Double) {',
                'private func seekAndPlay(_ seconds: Double) {\n    QAMetrics.mark("waveform-commit", ["seconds": seconds])')
            text = text.replace('showRecordings = capture.selected == nil',
                'showRecordings = capture.selected == nil\n      if QAMetrics.chatVoiceStandIn { QAMetrics.voiceReviewEntry(capture, active: voice.active) }')
        if name == 'VoiceWaveform.swift':
            text = text.replace('  @objc private func tapped(_ gesture: UITapGestureRecognizer) {', '''
  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if recognizer is UITapGestureRecognizer {
      let point = touch.location(in: self)
      QAMetrics.mark("waveform-touch", ["x": Double(point.x), "width": Double(bounds.width)])
    }
    return true
  }
  @objc private func tapped(_ gesture: UITapGestureRecognizer) {
    QAMetrics.mark("waveform-tap", ["ready": onCommit != nil, "duration": duration])
''')
            text = text.replace('@objc func step(_ link: CADisplayLink) {',
                '@objc func step(_ link: CADisplayLink) {\n    QAMetrics.playheadTicks += 1')
            text = text.replace('position = min(duration, max(0, seconds))\n    updatePosition(updatesAccessibility: false)',
                'position = min(duration, max(0, seconds))\n    QAMetrics.playheadSample(seconds)\n    updatePosition(updatesAccessibility: false)')
            text = text.replace('if changed { rebuild() }',
                'if changed { rebuild(); QAMetrics.mark("waveform-data", ["status": waveform?.status ?? "none", "bins": waveform?.peaks.count ?? 0]) }')
            text = text.replace('case .began, .changed:\n      pendingPosition',
                'case .began, .changed:\n      if gesture.state == .began, ProcessInfo.processInfo.environment["TORMIE_QA_WAVEFORM_CANCEL"] == "1" {\n        QAMetrics.mark("waveform-cancel-injected")\n        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { gesture.isEnabled = false; gesture.isEnabled = true }\n      }\n      pendingPosition')
            text = text.replace('case .cancelled, .failed:\n      pendingPosition',
                'case .cancelled, .failed:\n      QAMetrics.mark("waveform-cancelled")\n      pendingPosition')

        if name == 'WorkspaceStore.swift':
            point = '    let file = try await chatFiles.url(media, owner: owner)\n    guard !Task.isCancelled, epoch == connectionOwnerEpoch'
            if text.count(point) != 1:
                raise RuntimeError('Expected a single verified pending audio URL boundary.')
            text = text.replace(point, '''    let file = try await chatFiles.url(media, owner: owner)
    if ProcessInfo.processInfo.environment["TORMIE_QA_OFFLINE_RECORDER"] == "1" {
      QAMetrics.mark("verified-local-recording", ["id": id.uuidString.lowercased(), "file": file.path])
    }
    guard !Task.isCancelled, epoch == connectionOwnerEpoch''', 1)
            if product04:
                # Both pre-decision baselines and current workspaces report
                # only after the throwing save returns. Never mark a draft write.
                saves = re.findall(r'^      try await cache\.save\(state, revision: diskRevision'
                                   r'(?:, decisions: diskDecisions, confirming: decision)?\)\n', text, re.M)
                if len(saves) != 1:
                    raise RuntimeError('Expected a single durable workspace checkpoint for Product Eval instrumentation.')
                checkpoint = saves[0]
                text = text.replace(checkpoint, checkpoint + '      QAMetrics.saveProduct04Outbox(state.pending.items)\n', 1)
            # Count each reference invocation in the generated QA client only.
            # Log identity/version, never the record's original text or draft.
            reference_entry = ('func referenceRecord(_ record: ServiceRecord) {\n'
                               '    guard record.version > 0 else { return }\n'
                               '    referenceSelectionRevision &+= 1\n')
            text = text.replace(reference_entry, reference_entry +
                '    QAMetrics.mark("reference-selected", ["id": record.id, "version": record.version, "revision": referenceSelectionRevision])\n', 1)
            text = text.replace('messageDraft = next\n    replySelectionRevision &+= 1',
                'messageDraft = next\n    replySelectionRevision &+= 1\n    QAMetrics.mark("chat-reply-selected", ["id": message.id, "revision": replySelectionRevision])')
        if name == 'ChatMessageActions.swift':
            text = text.replace('if !wasArmed, swipe.armed {',
                'QAMetrics.mark("chat-swipe", ["travel": travel, "armed": swipe.armed, "phase": String(describing: phase), "touchY": anchorY])\n        if !wasArmed, swipe.armed {')
        if name == 'RecordSwipePriority.swift':
            text = text.replace('guard let gate, gate.state == .ended else { return }', 'guard let gate, gate.state == .ended else { return }; QAMetrics.mark("row-pan-ended")')
            if 'revealOwner' in text:
                text = text.replace('func detach() {', 'func detach() {\n    if revealOwner?.cell === cell, cell != nil { QAMetrics.mark("row-owner-detach", ["id": recordID ?? ""]) }')
            text = text.replace('@objc private func clearReveal() {', '@objc private func clearReveal() {\n    QAMetrics.mark("row-tap-reset", ["id": recordID ?? ""])')
            text = text.replace('let velocity = pan.velocity(in: pan.view)', 'let velocity = pan.velocity(in: pan.view)\n    QAMetrics.mark("row-gate-begin", ["id": recordID ?? "", "x": velocity.x, "y": velocity.y, "nativeSwiped": cell?.configurationState.isSwiped ?? false])')
            text = text.replace('direction.revealed = cell != nil && revealOwner?.cell === cell', 'direction.revealed = cell != nil && revealOwner?.cell === cell\n      QAMetrics.mark("row-touch", ["id": recordID ?? "", "revealed": direction.revealed])')
        if name == 'ShareCardStudio.swift':
            text = text.replace('    switch destination {\n    case .wechat: handoffStatus = "Quote copied.', '''    if QAMetrics.observeLocalSharing {
      QAMetrics.mark("share-pasteboard", ["text": UIPasteboard.general.string ?? ""])
    }
    switch destination {
    case .wechat: handoffStatus = "Quote copied.''', 1)
            text = text.replace('          export = payload', '''          if QAMetrics.observeLocalSharing, let file = payload.files.first, let bytes = try? Data(contentsOf: file) {
            let evidence = URL(fileURLWithPath: QAMetrics.root + "/share-" + QAMetrics.run + ".png")
            try? bytes.write(to: evidence, options: .atomic)
          }
          export = payload''', 1)
        if name == 'ServiceClient.swift':
            # QA-only conversation routing keeps real test-account sends in an
            # explicitly isolated conversation. Release clients are unchanged.
            text = text.replace('var items = [URLQueryItem(name: "limit", value: "60")]',
                'var items = [URLQueryItem(name: "limit", value: "60")]\n    if let id = ProcessInfo.processInfo.environment["TORMIE_QA_CONVERSATION"], UUID(uuidString: id) != nil { items.append(URLQueryItem(name: "conversation_id", value: id)) }')
            text = text.replace('if analyzeImages { value["analyze_images"] = true }',
                'if let id = ProcessInfo.processInfo.environment["TORMIE_QA_CONVERSATION"], UUID(uuidString: id) != nil { value["conversation_id"] = id }\n    if analyzeImages { value["analyze_images"] = true }')
        write_changed(sources / name, text)
    if 'WatchPhoneBridge.swift' in names:
        # Copy only iPhone-facing shared contracts from the same source
        # revision. Never pull the Watch @main entry into the iPhone host.
        for name in ['WatchProtocol.swift', 'WatchCaptureJournal.swift', 'WatchMessages.swift']:
            if revision:
                text = subprocess.check_output(['git', 'show', f'{revision}:apps/watch/{name}'], cwd=REPO).decode()
            else:
                text = (REPO / 'apps/watch' / name).read_text()
            write_changed(sources / name, text)
    for name, output in [('Host.swift', 'QAHost.swift'), ('UITests.swift', 'UITests.swift')]:
        text = (HERE / name).read_text().replace('__AUDIT_ROOT__', str(root)).replace('__AUDIT_PHASE__', phase).replace('__AUDIT_BUNDLE__', QA_BUNDLE)
        write_changed(root / output, text)
    evidence_sources = root / f'evidence-source-{phase}'
    evidence_sources.mkdir(exist_ok=True)
    for generated in ['QAHost.swift', 'UITests.swift']:
        shutil.copy2(root / generated, evidence_sources / generated)
    for harness in ['run.py', 'service.mjs']:
        shutil.copy2(HERE / harness, evidence_sources / harness)
    info = plistlib.loads((REPO / 'apps/ios/Release/Info.plist').read_bytes())
    info['CFBundleDisplayName'] = 'Tormie QA ' + QA_BUNDLE.rsplit('.', 1)[-1].upper()
    info['CFBundleURLTypes'] = []
    info['NSAppTransportSecurity'] = {'NSAllowsLocalNetworking': True}
    write_changed(root / 'Info.plist', plistlib.dumps(info))
    entitlements = {'application-identifier': 'TORMIETEST.' + QA_BUNDLE, 'com.apple.developer.team-identifier': 'TORMIETEST', 'keychain-access-groups': ['TORMIETEST.' + QA_BUNDLE]}
    write_changed(root / 'qa-entitlements.plist', plistlib.dumps(entitlements))
    shutil.copytree(REPO / 'apps/ios/Resources/ConnectApps', root / 'ConnectApps', dirs_exist_ok=True, ignore=shutil.ignore_patterns('*.md'))
    assets = root / 'TormieAssets'
    assets.mkdir(exist_ok=True)
    for name in ['app-icon', 'idle', 'wave', 'listening', 'thinking', 'saved', 'rest', 'photo']:
        shutil.copy2(REPO / 'design/assets/tormie' / f'{name}.png', assets / f'{name}.png')
    portraits = assets / 'Agents'
    portraits.mkdir(exist_ok=True)
    for name in ('pi', 'codex', 'claude'):
        shutil.copy2(REPO / 'apps/website/public/assets/agents' / f'{name}.png', portraits / f'{name}.png')
    fonts = assets / 'Fonts'
    fonts.mkdir(exist_ok=True)
    for font in (REPO / 'design/fonts').glob('*.ttf'):
        shutil.copy2(font, fonts / font.name)
    project = {
        'name': 'InteractionQA', 'options': {'deploymentTarget': {'iOS': '26.0'}},
        'settings': {'base': {'SWIFT_VERSION': '5.0', 'CODE_SIGNING_ALLOWED': 'NO', 'SWIFT_OPTIMIZATION_LEVEL': '-O', 'SWIFT_COMPILATION_MODE': 'wholemodule'}},
        'targets': {
            'InteractionQA': {'type': 'application', 'platform': 'iOS', 'sources': [sources.name, 'QAHost.swift', {'path': 'ConnectApps', 'type': 'folder', 'buildPhase': 'resources'}, {'path': 'TormieAssets', 'type': 'folder', 'buildPhase': 'resources'}], 'settings': {'base': {
                'SWIFT_ACTIVE_COMPILATION_CONDITIONS': '$(inherited) TORMIE_QA_SHARE' if share else '$(inherited)',
                'PRODUCT_BUNDLE_IDENTIFIER': QA_BUNDLE, 'INFOPLIST_FILE': 'Info.plist', 'GENERATE_INFOPLIST_FILE': 'NO', 'TARGETED_DEVICE_FAMILY': '1', 'MARKETING_VERSION': '0.1.0', 'CURRENT_PROJECT_VERSION': '1',
                'OTHER_LDFLAGS': f'$(inherited) -Wl,-sectcreate,__TEXT,__entitlements,{root}/qa-entitlements.plist'}}},
            'InteractionQATests': {'type': 'bundle.ui-testing', 'platform': 'iOS', 'sources': ['UITests.swift'], 'dependencies': [{'target': 'InteractionQA'}], 'settings': {'base': {'PRODUCT_BUNDLE_IDENTIFIER': QA_BUNDLE + '.tests', 'GENERATE_INFOPLIST_FILE': 'YES', 'TEST_TARGET_NAME': 'InteractionQA'}}},
        },
        'schemes': {'InteractionQA': {'build': {'targets': {'InteractionQA': 'all', 'InteractionQATests': ['test']}}, 'test': {'config': 'Release', 'targets': ['InteractionQATests']}}},
    }
    write_changed(root / 'project.yml', json.dumps(project, indent=2))
    command(['xcodegen', 'generate', '--spec', root / 'project.yml', '--project', root])


def seed_image(root, config):
    width, height = 3840, 2160
    rows = [b'\0' + b''.join(bytes(((x // 160 * 17) % 256, (y // 160 * 23) % 256, 130)) for x in range(width)) for y in range(height)]
    def chunk(kind, data):
        return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', binascii.crc32(kind + data) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b'')
    # The captured original has its own fingerprint. The separately seeded
    # remote-only share fixture must still need a download after this capture.
    capture = png[:-12] + chunk(b'tEXt', b'Synthetic source\0device capture') + png[-12:]
    (root / 'synthetic-image.png').write_bytes(capture)
    command(['sips', '-Z', '960', '-r', '90', root / 'synthetic-image.png',
             '--out', root / 'synthetic-portrait.png'], stdout=subprocess.DEVNULL)
    # This scenario needs fresh originals even after the standard capture cases upload the same images.
    for name in ('image', 'portrait'):
        original = (root / f'synthetic-{name}.png').read_bytes()
        (root / f'capture-retry-{name}.png').write_bytes(
            original[:-12] + chunk(b'tEXt', b'Synthetic fixture\0offline capture retry') + original[-12:])
    command(['sips', '-Z', '960', '-s', 'format', 'heic', root / 'synthetic-image.png',
             '--out', root / 'synthetic-system.HEIC'], stdout=subprocess.DEVNULL)
    auth = json.loads((root / 'synthetic-auth.json').read_text())
    headers = {'Authorization': 'Bearer ' + auth['access_token'], 'X-Filename': 'synthetic-get366.png', 'Content-Type': 'image/png', 'X-Content-SHA256': hashlib.sha256(png).hexdigest()}
    endpoint = config['origin'] + '/api/v1/'
    with urllib.request.urlopen(urllib.request.Request(endpoint + 'assets', data=png, headers=headers), timeout=10) as response:
        asset = json.load(response)['asset']
    headers.update({'Content-Type': 'application/json', 'Idempotency-Key': str(uuid.uuid4())})
    body = {'text': 'SYNTHETIC GET-366 IMAGE. ' + 'Image and text keep their width. ' * 20, 'kind': 'image', 'assets': [asset['id']], 'captured_at': (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=90)).isoformat(), 'meta': {'source': 'ios'}}
    with urllib.request.urlopen(urllib.request.Request(endpoint + 'records', data=json.dumps(body).encode(), headers=headers), timeout=10) as response:
        record = json.load(response)['record']
    config.update(image_record=record['id'], records=config.get('records', 5000) + 1)
    (root / 'synthetic-config.json').write_text(json.dumps(config))


def run(args):
    only = getattr(args, 'only', [])
    validate_selected_tests(only)
    product04 = PRODUCT04_TEST in only
    jobs = build_jobs(os.environ)
    root = pathlib.Path(args.artifact).resolve()
    if not root.is_dir() or any(c in str(root) for c in [' ', ',', '\n', '"', '\\']):
        raise SystemExit('Use an existing registered artifact directory without spaces, commas or escape characters.')
    exception = getattr(args, 'pause_exception_reason', None)
    if (pathlib.Path.home() / '.agent-pause').exists() and not exception:
        raise SystemExit('Agent pause is active; heavy native checks were not started.')
    if exception:
        print(json.dumps({'owner_approved_pause_exception': exception, 'global_pause_preserved': True}))
    if shutil.disk_usage(root).free < 10 * 1024**3:
        raise SystemExit('Below the 10 GiB resource floor; reclaim proven disposable artifacts first.')
    reserve_phase(root, args.phase)
    prepare(root, args.source_ref, args.phase, product04=product04)
    ffmpeg = shutil.which(os.environ.get('TORMIE_FFMPEG_PATH') or 'ffmpeg')
    if not ffmpeg or not pathlib.Path(ffmpeg).is_absolute():
        raise RuntimeError('Synthetic voice checks require FFmpeg. Install it or set TORMIE_FFMPEG_PATH to its absolute path.')
    config_path = root / 'synthetic-config.json'
    if config_path.exists(): config_path.rename(root / f'synthetic-config-before-{args.phase}-{time.time_ns()}.json')
    focused_fixture = len(only) == 1 and only[0] in {
        'testInterruptedOriginalIsOfferedAfterColdLaunch',
        PRODUCT04_TEST, 'testPRODUCT05CaptureRetriesAreIdempotent', 'testPRODUCT07OfflineLocalSharing',
        'testOfflineEditWhileCommittedReplyIsMissing',
        'testOfflineCorrectAttachedVoiceWithoutChangingCaption',
        'testOfflineCityWalkRestoresVoicePhotosAndEditsTogether',
        'testOfflineInterruptedComparisonRecoversUnsavedWordsAndPhoto',
        'testNoteCalendar', 'testNoteViewOptions', 'testProduct22CitationsReturnToSameReadingPosition',
        'testProduct23MainReferenceUsesGrantedTodayAndSpaceContext',
        'testProduct24ReviewsEditsAndSavesOneNote',
    }
    if only and set(only) <= {'test54RecordingReviewEditsAndDiscardsTheLocalDraft', 'test55RecordingReviewFinishesWhileEditing',
                              'test56RecordingPreviewRequiresAnExplicitChoice'}:
        focused_fixture = True
    # Every child is registered immediately, before the next operation can fail.
    # ExitStack keeps its log open until cleanup has reaped that exact process.
    with contextlib.ExitStack() as cleanup:
        if product04:
            cleanup.callback((root / 'product04-sign-in.json').unlink, missing_ok=True)
        server_log = cleanup.enter_context(open(root / f'service-{args.phase}.log', 'x'))
        server = subprocess.Popen(
            ['node', str(HERE / 'service.mjs'), str(REPO), str(root)], cwd=REPO,
            env={**os.environ, 'TORMIE_FFMPEG_PATH': ffmpeg, 'TORMIE_QA_PRODUCT04': '1' if product04 else '0',
                 'TORMIE_QA_CALENDAR': '1' if only in (['testNoteCalendar'], ['testNoteViewOptions']) else '0',
                 'TORMIE_QA_SEED_RECORDS': '24' if focused_fixture else '5000'},
            stdout=server_log, stderr=subprocess.STDOUT,
        )
        cleanup.callback(finish_process, server, timeout=0, interrupt=True)
        deadline = time.monotonic() + SERVICE_STARTUP_SECONDS
        while not config_path.exists():
            status = server.poll()
            if status is not None:
                raise RuntimeError(f'Synthetic service exited before readiness with status {status}. See its scoped log.')
            if time.monotonic() > deadline:
                raise RuntimeError(f'Synthetic service startup did not finish in {SERVICE_STARTUP_SECONDS}s. See its scoped log.')
            time.sleep(0.1)
        config = json.loads(config_path.read_text()); seed_image(root, config)
        metadata = {'revision': subprocess.check_output(['git', 'rev-parse', args.source_ref or 'HEAD'], cwd=REPO).decode().strip(), 'phase': args.phase, 'configuration': 'Release -O', 'device': args.device, 'records': config['records'], 'messages': 100, 'synthetic': True, 'instrumentation': 'QA-only touch/action/frame timestamps, weak pager sampling, bounded post-reply native viewport probes; reduced-motion branch injected locally; deterministic meter in synthetic recorder; optional UIKit waveform cancellation in generated QA source only'}
        metadata['owner_approved_pause_exception'] = exception
        metadata['qa_bundle'] = QA_BUNDLE
        metadata['working_tree_diff_sha256'] = hashlib.sha256(subprocess.check_output(['git', 'diff', 'HEAD'], cwd=REPO)).hexdigest()
        if (root / 'live-chat-config.json').exists():
            metadata['live_chat_demo'] = {'real_service': True, 'real_provider': True, 'synthetic_content': True,
                'routing': 'QA-only explicit isolated conversation; product views unchanged',
                'cases': ['test15RealMarkdownReplyAndQuote', 'test16RealChatKeyboardCycles', 'test17RealMarkdownAccessibilityAndReducedMotion']}
        with (root / f'metadata-{args.phase}.json').open('x') as metadata_file:
            json.dump(metadata, metadata_file, indent=2)
        base = ['-project', root / 'InteractionQA.xcodeproj', '-scheme', 'InteractionQA', '-configuration', 'Release', '-destination', 'id=' + args.device, '-derivedDataPath', root / 'DerivedData', 'CODE_SIGNING_ALLOWED=NO', 'ONLY_ACTIVE_ARCH=YES']
        separate_native_session = not args.inside_session
        build_gate = ([GUARD.with_name('dev-heavy-run'), 'run', '--project', 'tormie', '--kind', 'xcode',
                       '--task', args.phase, '--'] if separate_native_session else [])
        with open(root / f'build-{args.phase}.log', 'x') as log:
            command([*build_gate, '/usr/bin/xcodebuild', 'build-for-testing', *base, '-jobs', str(jobs)], stdout=log, stderr=subprocess.STDOUT)
        command(['codesign', '--force', '--sign', '-', root / 'DerivedData/Build/Products/Release-iphonesimulator/InteractionQA.app'])
        if args.fresh_app and not separate_native_session:
            # This exact invocation's isolated QA app only; never erase a device.
            subprocess.run(['xcrun', 'simctl', 'uninstall', args.device, QA_BUNDLE], check=True)
        # Replace only this harness's runner so XCTest cannot reuse a loaded
        # test bundle from an earlier source/phase. The QA app/cache is retained.
        if not separate_native_session:
            subprocess.run(['xcrun', 'simctl', 'terminate', args.device, QA_BUNDLE + '.tests.xctrunner'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(['xcrun', 'simctl', 'uninstall', args.device, QA_BUNDLE + '.tests.xctrunner'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        readers = None
        if product04:
            readers_log = cleanup.enter_context(open(root / f'desktop-{args.phase}.log', 'x'))
            readers = subprocess.Popen(['node', str(HERE / 'product04-desktop.mjs'), str(root), args.phase],
                cwd=REPO, stdout=readers_log, stderr=subprocess.STDOUT)
            cleanup.callback(finish_process, readers, timeout=10, interrupt=True)
            ready = root / f'product04-{args.phase}-desktop-ready.json'
            deadline = time.monotonic() + 65
            while not ready.exists():
                if readers.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError(f'Case 4 desktop readers did not become ready. See desktop-{args.phase}.log.')
                time.sleep(0.15)
        video = None
        if getattr(args, 'record_video', False):
            video_log = cleanup.enter_context(open(root / f'video-{args.phase}.log', 'x'))
            video = subprocess.Popen(['xcrun', 'simctl', 'io', args.device, 'recordVideo', '--codec=h264', str(root / f'video-{args.phase}.mp4')], stdout=video_log, stderr=subprocess.STDOUT)
            cleanup.callback(finish_process, video, timeout=10, interrupt=True)
        diagnostics = args.trace or args.cpu_sample
        previous_pid = current_qa_pid(args.device) if diagnostics else None
        selected = ['-only-testing:InteractionQATests/InteractionQATests/' + name for name in args.only]
        if not args.only:
            selected.append('-skip-testing:InteractionQATests/InteractionQATests/' + PRODUCT04_TEST)
        log = cleanup.enter_context(open(root / f'ui-{args.phase}.log', 'x'))
        test_arguments = ['/usr/bin/xcodebuild', 'test-without-building', *base, '-parallel-testing-enabled', 'NO',
                          '-resultBundlePath', root / f'{args.phase}.xcresult', *selected]
        if separate_native_session:
            # The desktop readers must open their account before the simulator
            # session starts. Run only native steps inside the device lease.
            prepare_runner = '''
device=$1; bundle=$2; fresh=$3; shift 3
if [ "$fresh" = yes ]; then xcrun simctl uninstall "$device" "$bundle" || exit "$?"; fi
xcrun simctl terminate "$device" "$bundle.tests.xctrunner" >/dev/null 2>&1
xcrun simctl uninstall "$device" "$bundle.tests.xctrunner" >/dev/null 2>&1
exec "$@"
'''
            test_arguments = [GUARD, 'run', '--udid', args.device, '--timeout', '2400', '--', '/bin/sh', '-c', prepare_runner,
                              'case04-native-test', args.device, QA_BUNDLE, 'yes' if args.fresh_app else 'no', *test_arguments]
        test = subprocess.Popen([str(argument) for argument in test_arguments], stdout=log, stderr=subprocess.STDOUT)
        cleanup.callback(finish_process, test, timeout=0, interrupt=True)
        trace = sampler = None
        if diagnostics:
            pid = wait_for_qa_pid(test, args.device, previous_pid)
            if pid is None:
                print(json.dumps({'diagnostics': 'unavailable', 'reason': 'No freshly launched QA executable PID was verified; no trace or sample started.'}))
            else:
                if args.trace:
                    trace_log = cleanup.enter_context(open(root / f'trace-{args.phase}.log', 'x'))
                    trace = subprocess.Popen(['xcrun', 'xctrace', 'record', '--template', args.trace_template, '--device', args.device, '--attach', pid, '--time-limit', '60s', '--output', str(root / f'profile-{args.phase}.trace')], stdout=trace_log, stderr=subprocess.STDOUT)
                    cleanup.callback(finish_process, trace, timeout=15, interrupt=True)
                if args.cpu_sample:
                    sampler = subprocess.Popen(['/usr/bin/sample', pid, '15', '5', '-file', str(root / f'cpu-{args.phase}.txt')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    cleanup.callback(finish_process, sampler, timeout=20)
        result = test.wait()
        if sampler is not None:
            finish_process(sampler, timeout=20)
            print(json.dumps({'cpu_sample_exit_code': sampler.returncode}))
        if trace is not None:
            finish_process(trace, timeout=15, interrupt=True)
            print(json.dumps({'trace_exit_code': trace.returncode, 'trace_log': str(root / f'trace-{args.phase}.log'), 'trace_requires_inspection': True}))
        if result: raise subprocess.CalledProcessError(result, test.args)
        if readers is not None and readers.wait(timeout=20):
            raise RuntimeError(f'Case 4 desktop readers failed. See desktop-{args.phase}.log.')
        summary = json.loads(subprocess.check_output(['xcrun', 'xcresulttool', 'get', 'test-results', 'summary',
            '--path', str(root / f'{args.phase}.xcresult'), '--format', 'json']))
        (root / f'{args.phase}-summary.json').write_text(json.dumps(summary, indent=2) + '\n')
        validate_test_summary(summary, args.only, getattr(args, 'suite', None))
        validate_test_phase(root, args.phase)
        print(json.dumps({'phase': args.phase, 'ui_tests': 'passed', 'executed': summary['totalTestCount'],
                         'passed': summary['passedTests'], 'skipped': summary['skippedTests'], 'artifact': str(root)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifact', required=True)
    parser.add_argument('--device')
    parser.add_argument('--phase', default='final')
    parser.add_argument('--source-ref')
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument('--only', action='append', default=[])
    selection.add_argument('--suite', choices=['acceptance', 'workspace'])
    parser.add_argument('--trace', action='store_true')
    parser.add_argument('--trace-template', default='SwiftUI', choices=['SwiftUI', 'Time Profiler'])
    parser.add_argument('--record-video', action='store_true', help='Record this isolated QA session; stop only its owned recorder at closeout.')
    parser.add_argument('--fresh-app', action='store_true', help='Reset only this exact isolated QA app before the first test, preserving prior phase evidence.')
    parser.add_argument('--cpu-sample', action='store_true', help='Capture only the running QA app process with the macOS CPU sampler')
    parser.add_argument('--inside-session', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--pause-exception-reason', help='Only after explicit owner approval: record the one-run exception without changing the global pause marker.')
    options = parser.parse_args()
    if options.suite:
        options.only = suite_methods(options.suite)
        if not options.only: parser.error('Empty native UI suite')
    validate_selected_tests(options.only)
    if not options.phase.replace('-', '').isalnum(): parser.error('phase must contain only letters, numbers and hyphens')
    if not options.device: options.device = subprocess.check_output([str(GUARD), 'select', '--profile', 'primary']).decode().strip()
    split_desktop_case = PRODUCT04_TEST in options.only and not (options.trace or options.record_video or options.cpu_sample)
    if not options.inside_session and not split_desktop_case:
        forwarded = sys.argv[1:]
        if '--device' not in forwarded: forwarded += ['--device', options.device]
        sys.exit(subprocess.call([str(GUARD), 'run', '--udid', options.device, '--timeout', '2400', '--', sys.executable, str(pathlib.Path(__file__).resolve()), *forwarded, '--inside-session'], cwd=REPO))
    run(options)
