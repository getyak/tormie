#!/usr/bin/env python3
"""Run native interaction checks against a disposable synthetic-only service."""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import plistlib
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


def prepare(root, revision, phase):
    sources = root / 'qa-src'
    sources.mkdir(exist_ok=True)
    names = [p.name for p in (REPO / 'apps/ios').glob('*.swift') if p.name not in ['Tormie.swift', 'TormieReleaseApp.swift']]
    for name in names:
        text = source_text(name, revision)
        text = text.replace('@Environment(\\.accessibilityReduceMotion) private var reduceMotion', 'private var reduceMotion: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_REDUCE_MOTION"] == "1" || UIAccessibility.isReduceMotionEnabled }')
        if name == 'LiveRecordCard.swift':
            text = text.replace('private func toggleExpansion() {', 'private func toggleExpansion() {\n    QAMetrics.mark("expansion-request", ["id": record.id, "expanded": !expanded])')
            text = text.replace('TapGesture(count: 2).onEnded { onEdit() }', 'TapGesture(count: 2).onEnded { QAMetrics.mark("double-tap"); onEdit() }')
            text = text.replace('exclusively(before: TapGesture(count: 1).onEnded {', 'exclusively(before: TapGesture(count: 1).onEnded {\n          QAMetrics.mark("single-tap")')
        if name == 'LiveWorkspace.swift':
            text = text.replace('private func changePage(_ next: Int) {', 'private func changePage(_ next: Int) {\n    QAMetrics.mark("page-request", ["next": next])')
            text = text.replace('.onChange(of: tab) { _, _ in stopVoiceForNavigation();', '.onChange(of: tab) { _, next in QAMetrics.mark("page-changed", ["next": next]); stopVoiceForNavigation();')
            text = text.replace('.animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)', '.animation(.spring(duration: 0.18, bounce: 0), value: configuration.isPressed)\n      .onChange(of: configuration.isPressed) { _, next in QAMetrics.mark("press-state", ["pressed": next]) }')
        if name == 'RecordSwipePriority.swift':
            text = text.replace('guard let gate, gate.state == .ended else { return }', 'guard let gate, gate.state == .ended else { return }; QAMetrics.mark("row-pan-ended")')
            if 'revealOwner' in text:
                text = text.replace('func detach() {', 'func detach() {\n    if revealOwner?.cell === cell, cell != nil { QAMetrics.mark("row-owner-detach", ["id": recordID ?? ""]) }')
            text = text.replace('@objc private func clearReveal() {', '@objc private func clearReveal() {\n    QAMetrics.mark("row-tap-reset", ["id": recordID ?? ""])')
            text = text.replace('let velocity = pan.velocity(in: pan.view)', 'let velocity = pan.velocity(in: pan.view)\n    QAMetrics.mark("row-gate-begin", ["id": recordID ?? "", "x": velocity.x, "y": velocity.y, "nativeSwiped": cell?.configurationState.isSwiped ?? false])')
            text = text.replace('direction.revealed = cell != nil && revealOwner?.cell === cell', 'direction.revealed = cell != nil && revealOwner?.cell === cell\n      QAMetrics.mark("row-touch", ["id": recordID ?? "", "revealed": direction.revealed])')
        write_changed(sources / name, text)
    for name, output in [('Host.swift', 'QAHost.swift'), ('UITests.swift', 'UITests.swift')]:
        text = (HERE / name).read_text().replace('__AUDIT_ROOT__', str(root)).replace('__AUDIT_PHASE__', phase)
        write_changed(root / output, text)
    info = plistlib.loads((REPO / 'apps/ios/Release/Info.plist').read_bytes())
    info['CFBundleDisplayName'] = 'Tormie QA GET-366'
    info['CFBundleURLTypes'] = []
    info['NSAppTransportSecurity'] = {'NSAllowsLocalNetworking': True}
    write_changed(root / 'Info.plist', plistlib.dumps(info))
    entitlements = {'application-identifier': 'TORMIETEST.com.tormie.qa.get366', 'com.apple.developer.team-identifier': 'TORMIETEST', 'keychain-access-groups': ['TORMIETEST.com.tormie.qa.get366']}
    write_changed(root / 'qa-entitlements.plist', plistlib.dumps(entitlements))
    assets = root / 'TormieAssets'
    assets.mkdir(exist_ok=True)
    for name in ['app-icon', 'idle', 'wave', 'listening', 'thinking', 'saved', 'rest', 'photo']:
        shutil.copy2(REPO / 'design/assets/tormie' / f'{name}.png', assets / f'{name}.png')
    project = {
        'name': 'InteractionQA', 'options': {'deploymentTarget': {'iOS': '26.0'}},
        'settings': {'base': {'SWIFT_VERSION': '5.0', 'CODE_SIGNING_ALLOWED': 'NO', 'SWIFT_OPTIMIZATION_LEVEL': '-O', 'SWIFT_COMPILATION_MODE': 'wholemodule'}},
        'targets': {
            'InteractionQA': {'type': 'application', 'platform': 'iOS', 'sources': ['qa-src', 'QAHost.swift', {'path': 'TormieAssets', 'type': 'folder', 'buildPhase': 'resources'}], 'settings': {'base': {
                'PRODUCT_BUNDLE_IDENTIFIER': 'com.tormie.qa.get366', 'INFOPLIST_FILE': 'Info.plist', 'GENERATE_INFOPLIST_FILE': 'NO', 'TARGETED_DEVICE_FAMILY': '1', 'MARKETING_VERSION': '0.1.0', 'CURRENT_PROJECT_VERSION': '1',
                'OTHER_LDFLAGS': f'$(inherited) -Wl,-sectcreate,__TEXT,__entitlements,{root}/qa-entitlements.plist'}}},
            'InteractionQATests': {'type': 'bundle.ui-testing', 'platform': 'iOS', 'sources': ['UITests.swift'], 'dependencies': [{'target': 'InteractionQA'}], 'settings': {'base': {'PRODUCT_BUNDLE_IDENTIFIER': 'com.tormie.qa.get366.tests', 'GENERATE_INFOPLIST_FILE': 'YES', 'TEST_TARGET_NAME': 'InteractionQA'}}},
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
    (root / 'synthetic-image.png').write_bytes(png)
    auth = json.loads((root / 'synthetic-auth.json').read_text())
    headers = {'Authorization': 'Bearer ' + auth['access_token'], 'X-Filename': 'synthetic-get366.png', 'Content-Type': 'image/png', 'X-Content-SHA256': hashlib.sha256(png).hexdigest()}
    endpoint = config['origin'] + '/api/v1/'
    with urllib.request.urlopen(urllib.request.Request(endpoint + 'assets', data=png, headers=headers), timeout=10) as response:
        asset = json.load(response)['asset']
    headers.update({'Content-Type': 'application/json', 'Idempotency-Key': str(uuid.uuid4())})
    body = {'text': 'SYNTHETIC GET-366 IMAGE. ' + 'Image and text keep their width. ' * 20, 'kind': 'image', 'assets': [asset['id']], 'captured_at': (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=90)).isoformat(), 'meta': {'source': 'ios'}}
    with urllib.request.urlopen(urllib.request.Request(endpoint + 'records', data=json.dumps(body).encode(), headers=headers), timeout=10) as response:
        record = json.load(response)['record']
    config.update(image_record=record['id'], records=5001)
    (root / 'synthetic-config.json').write_text(json.dumps(config))


def run(args):
    root = pathlib.Path(args.artifact).resolve()
    if not root.is_dir() or any(c in str(root) for c in [' ', ',', '\n', '"', '\\']):
        raise SystemExit('Use an existing registered artifact directory without spaces, commas or escape characters.')
    if (pathlib.Path.home() / '.agent-pause').exists():
        raise SystemExit('Agent pause is active; heavy native checks were not started.')
    if shutil.disk_usage(root).free < 30 * 1024**3:
        raise SystemExit('Below the 30 GiB resource floor; reclaim proven disposable artifacts first.')
    prepare(root, args.source_ref, args.phase)
    config_path = root / 'synthetic-config.json'
    if config_path.exists(): config_path.rename(root / f'synthetic-config-before-{args.phase}-{time.time_ns()}.json')
    server_log = open(root / f'service-{args.phase}.log', 'w')
    server = subprocess.Popen(['node', str(HERE / 'service.mjs'), str(REPO), str(root)], cwd=REPO, stdout=server_log, stderr=subprocess.STDOUT)
    trace = None
    trace_log = None
    try:
        deadline = time.monotonic() + 15
        while not config_path.exists():
            if server.poll() is not None or time.monotonic() > deadline: raise RuntimeError('Synthetic service did not become ready; inspect its scoped log.')
            time.sleep(0.1)
        config = json.loads(config_path.read_text()); seed_image(root, config)
        metadata = {'revision': subprocess.check_output(['git', 'rev-parse', args.source_ref or 'HEAD'], cwd=REPO).decode().strip(), 'phase': args.phase, 'configuration': 'Release -O', 'device': args.device, 'records': 5001, 'messages': 100, 'synthetic': True, 'instrumentation': 'QA-only touch/action/frame timestamps and weak pager-offset sampling; reduced-motion branch injected locally'}
        (root / f'metadata-{args.phase}.json').write_text(json.dumps(metadata, indent=2))
        base = ['-project', root / 'InteractionQA.xcodeproj', '-scheme', 'InteractionQA', '-configuration', 'Release', '-destination', 'id=' + args.device, '-derivedDataPath', root / 'DerivedData', 'CODE_SIGNING_ALLOWED=NO', 'ONLY_ACTIVE_ARCH=YES']
        with open(root / f'build-{args.phase}.log', 'w') as log:
            command(['/usr/bin/xcodebuild', 'build-for-testing', *base, '-jobs', '2'], stdout=log, stderr=subprocess.STDOUT)
        command(['codesign', '--force', '--sign', '-', root / 'DerivedData/Build/Products/Release-iphonesimulator/InteractionQA.app'])
        # Replace only this harness's runner so XCTest cannot reuse a loaded
        # test bundle from an earlier source/phase. The QA app/cache is retained.
        subprocess.run(['xcrun', 'simctl', 'terminate', args.device, 'com.tormie.qa.get366.tests.xctrunner'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(['xcrun', 'simctl', 'uninstall', args.device, 'com.tormie.qa.get366.tests.xctrunner'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if args.trace:
            trace_log = open(root / f'trace-{args.phase}.log', 'w')
            trace = subprocess.Popen(['xcrun', 'xctrace', 'record', '--template', args.trace_template, '--device', args.device, '--all-processes', '--time-limit', '60s', '--output', str(root / f'profile-{args.phase}.trace')], stdout=trace_log, stderr=subprocess.STDOUT)
        selected = []
        for name in args.only:
            selected.append('-only-testing:InteractionQATests/InteractionQATests/' + name)
        with open(root / f'ui-{args.phase}.log', 'w') as log:
            test = subprocess.Popen([str(x) for x in ['/usr/bin/xcodebuild', 'test-without-building', *base, '-parallel-testing-enabled', 'NO', '-resultBundlePath', root / f'{args.phase}.xcresult', *selected]], stdout=log, stderr=subprocess.STDOUT)
            sampler = None
            if args.cpu_sample:
                deadline = time.monotonic() + 25
                while test.poll() is None and time.monotonic() < deadline:
                    probe = subprocess.run(['xcrun', 'simctl', 'get_app_container', args.device, 'com.tormie.qa.get366', 'app'], capture_output=True, text=True)
                    executable = probe.stdout.strip() + '/InteractionQA' if probe.returncode == 0 else None
                    processes = subprocess.check_output(['ps', '-axo', 'pid=,comm=']).decode().splitlines()
                    match = next((line.split(None, 1)[0] for line in processes if len(line.split(None, 1)) == 2 and line.split(None, 1)[1].strip() == executable), None)
                    if match:
                        sampler = subprocess.Popen(['/usr/bin/sample', match, '15', '5', '-file', str(root / f'cpu-{args.phase}.txt')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                        break
                    time.sleep(0.25)
            result = test.wait()
            if sampler is not None:
                try: sampler.wait(timeout=20)
                except subprocess.TimeoutExpired: sampler.terminate(); sampler.wait(timeout=5)
                print(json.dumps({'cpu_sample_exit_code': sampler.returncode}))
            if result: raise subprocess.CalledProcessError(result, test.args)
        print(json.dumps({'phase': args.phase, 'ui_tests': 'passed', 'artifact': str(root)}))
    finally:
        if trace is not None:
            if trace.poll() is None: trace.send_signal(2)
            try: trace.wait(timeout=15)
            except subprocess.TimeoutExpired: trace.terminate(); trace.wait(timeout=5)
            print(json.dumps({'trace_exit_code': trace.returncode, 'trace_log': str(root / f'trace-{args.phase}.log')}))
        if trace_log: trace_log.close()
        server.terminate()
        try: server.wait(timeout=10)
        except subprocess.TimeoutExpired: server.kill(); server.wait()
        server_log.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifact', required=True)
    parser.add_argument('--device')
    parser.add_argument('--phase', default='final')
    parser.add_argument('--source-ref')
    parser.add_argument('--only', action='append', default=[])
    parser.add_argument('--trace', action='store_true')
    parser.add_argument('--trace-template', default='SwiftUI', choices=['SwiftUI', 'Time Profiler'])
    parser.add_argument('--cpu-sample', action='store_true', help='Capture only the running QA app process with the macOS CPU sampler')
    parser.add_argument('--inside-session', action='store_true', help=argparse.SUPPRESS)
    options = parser.parse_args()
    if not options.phase.replace('-', '').isalnum(): parser.error('phase must contain only letters, numbers and hyphens')
    if not options.device: options.device = subprocess.check_output([str(GUARD), 'select', '--profile', 'primary']).decode().strip()
    if not options.inside_session:
        forwarded = sys.argv[1:]
        if '--device' not in forwarded: forwarded += ['--device', options.device]
        sys.exit(subprocess.call([str(GUARD), 'run', '--udid', options.device, '--timeout', '2400', '--', sys.executable, str(pathlib.Path(__file__).resolve()), *forwarded, '--inside-session'], cwd=REPO))
    run(options)
