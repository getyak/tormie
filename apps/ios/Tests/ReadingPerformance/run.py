#!/usr/bin/env python3
"""Optimized native components; synthetic-only, isolated bundle, no input events."""
import argparse
import hashlib
import json
import pathlib
import plistlib
import subprocess
import time
import uuid

HERE = pathlib.Path(__file__).resolve().parent
IOS = HERE.parents[1]
REPO = IOS.parents[1]


def run(args, log=None):
    return subprocess.run([str(x) for x in args], check=True, stdout=log, stderr=subprocess.STDOUT if log else None)


def instrument(name, text):
    if name == 'WorkspaceStore.swift':
        text = text.replace('private func applyRecords(', 'func applyRecords(', 1)
    if name == 'LiveRecordCard.swift':
        text = text.replace('var body: some View {', 'var body: some View {\n    let _ = { ReadingProbe.rowBodies += 1; ReadingProbe.expanded[record.id] = expanded }()', 1)
        target = '.onChange(of: record.version) { _, _ in expanded = false }'
        if target not in text:
            raise ValueError('Missing record observation instrumentation point')
        text = text.replace(target, target + '''
      .onReceive(ReadingProbe.expand) { id in if id == record.id { toggleExpansion() } }
      .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { ReadingProbe.frames[record.id] = $0 }
      .onAppear { ReadingProbe.visible.insert(record.id) }
      .onDisappear { ReadingProbe.visible.remove(record.id) }''', 1)
    if name == 'LiveWorkspace.swift':
        target = '.tabViewStyle(.page(indexDisplayMode: .never))'
        if text.count(target) != 1:
            raise ValueError('Missing unique native pager instrumentation point')
        text = text.replace(target, target + '.onReceive(ReadingProbe.page) { tab = $0 }', 1)
    return text


def validate(result):
    required = {
        'Record and conversation drafts survive page round trips', 'Long original can expand',
        'Expanded original survives a page round trip', 'Reading anchor survives a page round trip',
        'Background insertion preserves the visible reading anchor',
        'Pending capture section preserves the reading anchor', 'Pending acknowledgement preserves the reading anchor',
        'Connection status appearance preserves the reading anchor', 'Connection status removal preserves the reading anchor',
        'Final-page footer removal preserves the reading anchor',
        'Large prepend preserves a recycled reading anchor',
    }
    failures = [row['name'] + ' (' + str(row['records']) + ')' for row in result['checks'] if not row['pass']]
    for size in [60, 5000, 15000]:
        found = {row['name'] for row in result['checks'] if row['records'] == size}
        failures.extend('Missing ' + name + ' (' + str(size) + ')' for name in sorted(required - found))
        rows = [row for row in result['samples'] if row['records'] == size]
        if len(rows) != 6 or any(not 0 < row['rowBodies'] < 100 for row in rows):
            failures.append('Bounded card calculation at ' + str(size))
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--device', required=True, help='Already booted disposable Simulator UUID')
    parser.add_argument('--output', required=True, type=pathlib.Path, help='New evidence directory outside the repository')
    args = parser.parse_args()
    root = args.output.resolve()
    if root == REPO or REPO in root.parents:
        parser.error('Runtime evidence must remain outside the repository')
    devices = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'booted', '--json']))
    if not any(d['udid'] == args.device and d['state'] == 'Booted' for group in devices['devices'].values() for d in group):
        parser.error('The selected Simulator is not booted; none was started or changed')
    root.mkdir(parents=True, exist_ok=False)
    sources = root / 'source'; sources.mkdir()
    names = sorted(p for p in IOS.glob('*.swift') if p.name not in ['Tormie.swift', 'TormieReleaseApp.swift'])
    for source in names:
        (sources / source.name).write_text(instrument(source.name, source.read_text()))
    host = root / 'Host.swift'; host.write_bytes((HERE / 'Host.swift').read_bytes())
    app = root / 'ReadingProbe.app'; app.mkdir()
    bundle = 'com.tormie.qa.reading.' + uuid.uuid4().hex
    (app / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': bundle, 'CFBundleName': 'ReadingProbe',
        'CFBundleExecutable': 'ReadingProbe', 'CFBundleVersion': '1', 'CFBundlePackageType': 'APPL',
        'MinimumOSVersion': '26.0', 'UIDeviceFamily': [1], 'UILaunchScreen': {}}))
    sdk = subprocess.check_output(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path'], text=True).strip()
    arch = subprocess.check_output(['uname', '-m'], text=True).strip()
    if arch not in ['arm64', 'x86_64']:
        parser.error('Unsupported Simulator architecture')
    metadata = {'commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip(),
        'configuration': '-O, programmatic full AccountWorkspace, synthetic only', 'device': args.device,
        'sources': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(sources.glob('*.swift'))},
        'hostSHA256': hashlib.sha256(host.read_bytes()).hexdigest()}
    (root / 'metadata.json').write_text(json.dumps(metadata, indent=2))
    with (root / 'build.log').open('w') as log:
        run(['xcrun', '--sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-O', '-target', arch + '-apple-ios26.0-simulator',
             '-sdk', sdk, '-module-name', 'ReadingProbe', *sorted(sources.glob('*.swift')), host, '-o', app / 'ReadingProbe'], log)
    run(['codesign', '--force', '--sign', '-', app])
    installed = False
    try:
        run(['xcrun', 'simctl', 'install', args.device, app]); installed = True
        run(['xcrun', 'simctl', 'launch', args.device, bundle])
        container = pathlib.Path(subprocess.check_output(['xcrun', 'simctl', 'get_app_container', args.device, bundle, 'data'], text=True).strip())
        result_path = container / 'Documents/reading-results.json'
        deadline = time.monotonic() + 120
        while not result_path.exists():
            if time.monotonic() > deadline:
                raise TimeoutError('Synthetic native probe did not complete; build and sources retained')
            time.sleep(0.25)
        result = json.loads(result_path.read_text())
        (root / 'results.json').write_text(json.dumps(result, indent=2))
        failures = validate(result)
        for size in [60, 5000, 15000]:
            print(size, [row['rowBodies'] for row in result['samples'] if row['records'] == size])
        for row in result['checks']:
            print('PASS' if row['pass'] else 'FAIL', row['records'], row['name'])
        if failures:
            raise SystemExit('\n'.join(failures))
        print('PASS 18 bounded page transitions and 33 native state-continuity checks')
    finally:
        if installed:
            subprocess.run(['xcrun', 'simctl', 'terminate', args.device, bundle], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(['xcrun', 'simctl', 'uninstall', args.device, bundle], check=True)


if __name__ == '__main__':
    main()
