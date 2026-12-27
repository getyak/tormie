#!/usr/bin/env python3
"""Run synthetic Watch UI checks in an explicitly selected task-owned simulator.

Use an isolated GitHub-hosted worker or dev-ios-session's machine-wide lock.
The host is watch-only and uses
an isolated QA bundle; production Watch source is copied without rewriting it.
The injected caption scene tests layout, not microphone/ASR or WatchConnectivity.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import uuid

REPO = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent


def run_ui_tests(command, device, bundle, output):
    inventory = ['xcrun', 'simctl', 'listapps', device]
    installed = subprocess.check_output(inventory, text=True)
    if bundle in installed:
        raise SystemExit('The Watch QA app or test runner is already installed. Preserve its data.')
    passed = False
    try:
        subprocess.run(command, stdout=output, stderr=subprocess.STDOUT, check=True)
        passed = True
    finally:
        for identifier in (bundle + '.tests.xctrunner', bundle):
            subprocess.run(['xcrun', 'simctl', 'uninstall', device, identifier],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        verification = subprocess.run(inventory, capture_output=True, text=True)
        if verification.returncode or bundle in verification.stdout:
            message = "Could not verify removal of this run's Watch QA app and runner: " + bundle
            print(message, file=output, flush=True)
            if passed:
                raise SystemExit(message)


def run(args):
    root = Path(args.artifact).resolve()
    if args.hosted:
        if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
            raise SystemExit('The hosted mode requires a GitHub-hosted Actions worker.')
        runner_temp = os.environ.get('RUNNER_TEMP')
        if not runner_temp or root != Path(runner_temp).resolve() / 'tormie-watch-ui' or not root.is_dir():
            raise SystemExit('Use the hosted job’s dedicated Watch artifact directory.')
    else:
        if not os.environ.get('DEV_IOS_SESSION_ID') or os.environ.get('DEV_IOS_PROFILE') != 'watch' or os.environ.get('IOS_SIMULATOR_ID') != args.device:
            raise SystemExit('Run under the exact dev-ios-session Watch profile with a Watch QA reason.')
        if (not Path(args.artifact).is_absolute() or root.parent != Path('/Volumes/DataSSD/BuildArtifacts/managed')
                or not root.name.startswith('ai-test-') or root.name == 'ai-test-' or not root.is_dir()):
            raise SystemExit('Use a registered artifact directory.')
        if os.environ.get('RUNNER_ENVIRONMENT') == 'self-hosted':
            expected = os.environ.get('TORMIE_NATIVE_ARTIFACT')
            if not expected or not Path(expected).is_absolute() or root != Path(expected).resolve():
                raise SystemExit('Use the parent-registered CI artifact.')
    root = root / ('watch-ui-' + args.phase)
    root.mkdir(exist_ok=False)
    devices = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', '--json']))
    chosen = [(runtime, item) for runtime, items in devices['devices'].items() for item in items if item['udid'] == args.device]
    if len(chosen) != 1 or 'watchOS' not in chosen[0][0] or chosen[0][1]['state'] != 'Booted':
        raise SystemExit('Select an existing booted task-owned Watch simulator.')
    sources = root / 'Sources'
    sources.mkdir()
    names = ['WatchProtocol.swift', 'WatchMessages.swift', 'WatchCaptureJournal.swift',
             'WatchComponents.swift', 'WatchRecorder.swift', 'WatchSession.swift', 'WatchViews.swift']
    originals = [REPO / 'apps/watch' / name for name in names]
    originals += [REPO / 'apps/ios' / name for name in ['InterfaceLanguage.swift', 'InterfaceCatalog.swift', 'SystemCaptureCore.swift', 'LiveCaptionCore.swift', 'LiveCaptionAudio.swift']]
    manifest = {}
    for source in originals:
        shutil.copy2(source, sources / source.name)
        manifest[str(source.relative_to(REPO))] = hashlib.sha256(source.read_bytes()).hexdigest()
    shutil.copy2(HERE / 'QAHost.swift', sources / 'QAHost.swift')
    shutil.copy2(HERE / 'UITests.swift', root / 'UITests.swift')
    info = plistlib.loads((REPO / 'apps/watch/Info.plist').read_bytes())
    info.pop('WKCompanionAppBundleIdentifier', None)
    info['WKWatchOnly'] = True
    info['CFBundleDisplayName'] = 'Tormie QA'
    (root / 'Info.plist').write_bytes(plistlib.dumps(info))
    bundle = 'com.tormie.qa.watch390.run' + uuid.uuid4().hex
    project = {
        'name': 'WatchQA', 'options': {'deploymentTarget': {'watchOS': '26.0'}},
        'settings': {'base': {'SWIFT_VERSION': '5.0', 'CODE_SIGNING_ALLOWED': 'NO', 'TARGETED_DEVICE_FAMILY': '4',
                              'MARKETING_VERSION': '0.1.0', 'CURRENT_PROJECT_VERSION': '1'}},
        'targets': {
            'WatchQA': {'type': 'application', 'platform': 'watchOS', 'sources': ['Sources'],
                        'settings': {'base': {'PRODUCT_BUNDLE_IDENTIFIER': bundle,
                                             'INFOPLIST_FILE': 'Info.plist', 'GENERATE_INFOPLIST_FILE': 'NO'}}},
            'WatchQAFlowTests': {'type': 'bundle.ui-testing', 'platform': 'watchOS', 'sources': ['UITests.swift'],
                                 'dependencies': [{'target': 'WatchQA'}],
                                 'settings': {'base': {'PRODUCT_BUNDLE_IDENTIFIER': bundle + '.tests',
                                                      'GENERATE_INFOPLIST_FILE': 'YES', 'TEST_TARGET_NAME': 'WatchQA'}}},
        },
        'schemes': {'WatchQA': {'build': {'targets': {'WatchQA': 'all', 'WatchQAFlowTests': ['test']}},
                               'run': {'executable': 'WatchQA'},
                               'test': {'config': 'Debug', 'targets': ['WatchQAFlowTests']}}},
    }
    (root / 'project.json').write_text(json.dumps(project, indent=2) + '\n')
    (root / 'source-manifest.json').write_text(json.dumps({'source': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip(),
        'productionFileSHA256': manifest, 'synthetic': True, 'bundleIdentifier': bundle,
        'hostDifferences': ['isolated QA identifier', 'watch-only launch configuration',
        'synthetic seed in test entry', 'explicit fixture for caption layout only']}, indent=2) + '\n')
    subprocess.run(['xcodegen', 'generate', '--spec', str(root / 'project.json'), '--project', str(root)], check=True)
    with (root / 'xcodebuild.log').open('x') as output:
        command = ['xcodebuild', '-project', str(root / 'WatchQA.xcodeproj'), '-scheme', 'WatchQA',
                        '-configuration', 'Debug', '-destination', 'platform=watchOS Simulator,id=' + args.device,
                        '-derivedDataPath', str(root / 'DerivedData'), '-resultBundlePath', str(root / 'tests.xcresult'),
                        '-jobs', '1', '-parallel-testing-enabled', 'NO', 'CODE_SIGNING_ALLOWED=NO', 'test']
        command += ['-only-testing:WatchQAFlowTests/WatchFlowTests/' + name for name in args.only]
        run_ui_tests(command, args.device, bundle, output)
    summary = json.loads(subprocess.check_output(['xcrun', 'xcresulttool', 'get', 'test-results', 'summary',
                                                  '--path', str(root / 'tests.xcresult'), '--format', 'json']))
    (root / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    expected = len(set(args.only)) if args.only else 4
    if (summary.get('result') != 'Passed' or summary.get('totalTestCount') != expected
            or summary.get('passedTests') != expected or summary.get('failedTests') != 0
            or summary.get('skippedTests') != 0 or summary.get('expectedFailures', 0) != 0):
        raise SystemExit(f'All {expected} selected Watch interaction tests must run and pass.')
    print(json.dumps({'watchUI': 'passed', 'device': args.device, 'artifact': str(root)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--artifact', required=True)
    parser.add_argument('--device', required=True)
    parser.add_argument('--phase', required=True)
    parser.add_argument('--only', action='append', default=[])
    parser.add_argument('--hosted', action='store_true')
    options = parser.parse_args()
    if not options.phase.replace('-', '').isalnum():
        parser.error('Use a simple unique phase name.')
    if options.hosted and options.only:
        parser.error('The hosted gate must exercise all Watch interaction tests.')
    run(options)
