"""Run the complete native checks on the shared Mac under its session guard.

Used only by the explicitly routed, independently reviewed temporary CI job.
It does not install a daemon, create/erase a device, sign a release or use accounts.
"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

REPO = Path(__file__).resolve().parents[2]
GUARD = Path.home() / '.local/bin/dev-ios-session'
STORAGE = Path.home() / '.local/bin/dev-storage-guard'
ARTIFACTS = Path('/Volumes/DataSSD/BuildArtifacts/managed')


def command(args, **kwargs):
    return subprocess.run([str(x) for x in args], check=True, cwd=REPO, **kwargs)


def stage(root, name, args):
    with (root / (name + '.log')).open('x') as log:
        result = subprocess.run([str(x) for x in args], cwd=REPO, stdout=log, stderr=subprocess.STDOUT)
    print(json.dumps({'stage': name, 'exit': result.returncode}), flush=True)
    print('\n'.join((root / (name + '.log')).read_text(errors='replace').splitlines()[-8:]), flush=True)
    if result.returncode: raise SystemExit(result.returncode)


def validate_summary(data, suite):
    if suite == 'iphone':
        source = (REPO / 'apps/ios/Tests/InteractionAudit/UITests.swift').read_text()
        methods = set(re.findall(r'^\s*func\s+(test\w+)\s*\(', source, re.MULTILINE))
        # Cross-client sync has its own browser-backed acceptance run.
        methods.remove('testPRODUCT04CrossClientSync')
        total, minimum = len(methods), len(methods) - 4
    elif suite == 'watch':
        total = minimum = 4
    else:
        raise ValueError('Unknown native UI suite: ' + suite)
    if (data.get('result') != 'Passed' or data.get('failedTests') != 0
            or data.get('expectedFailures', 0) != 0 or data.get('totalTestCount') != total
            or data.get('passedTests', 0) < max(1, minimum)
            or data.get('passedTests', 0) + data.get('skippedTests', 0) != total):
        raise ValueError('The complete mandatory ' + suite + ' UI suite did not pass.')


def summarize(root, result, filename, suite):
    data = json.loads(subprocess.check_output(['xcrun', 'xcresulttool', 'get', 'test-results', 'summary', '--path', str(result), '--format', 'json']))
    (root / filename).write_text(json.dumps(data, indent=2) + '\n')
    print(json.dumps({'xcresult': str(result), 'result': data['result'], 'passed': data['passedTests'],
                      'failed': data['failedTests'], 'skipped': data['skippedTests']}), flush=True)
    validate_summary(data, suite)


def registered_artifact(value, expected):
    if not expected or not Path(value).is_absolute() or not Path(expected).is_absolute():
        raise SystemExit('Use the parent-registered CI artifact.')
    root = Path(value).resolve()
    prefix = 'ai-test-tormie-native-ci.'
    if (root != Path(expected).resolve() or root.parent != ARTIFACTS
            or not root.name.startswith(prefix) or root.name == prefix or not root.is_dir()):
        raise SystemExit('Use the parent-registered CI artifact.')
    return root


def primary_device():
    if not os.environ.get('DEV_IOS_SESSION_ID') or os.environ.get('DEV_IOS_PROFILE') != 'primary':
        raise SystemExit('The shared native job requires the Primary iPhone session.')
    device = os.environ['IOS_SIMULATOR_ID']
    command(['xcrun', 'simctl', 'bootstatus', device, '-b'])
    return device


def phone(root):
    device = primary_device()
    stage(root, 'native-host', ['bash', 'apps/ios/test.sh'])
    stage(root, 'watch-host', ['sh', 'apps/watch/test.sh', root / 'watch-host'])
    stage(root, 'watch-types', ['sh', 'apps/watch/check-types.sh'])
    stage(root, 'signing-package', ['python3', 'scripts/release/test_ios_signing.py'])
    stage(root, 'distribution', ['node', '--test', 'scripts/release/internal-distribution.test.mjs'])
    stage(root, 'qa-runner', ['python3', 'apps/ios/Tests/InteractionAudit/test_runner.py'])
    stage(root, 'simulator-app', ['bash', 'apps/ios/build.sh'])
    stage(root, 'release-resources', ['python3', 'apps/ios/prepare-release.py'])
    stage(root, 'release-project', ['xcodegen', 'generate', '--spec', 'apps/ios/project.yml'])
    # This worker validates all four targets for its native architecture;
    # the default hosted workflow retains its existing generic build command.
    stage(root, 'extensions', ['xcodebuild', '-project', 'apps/ios/Tormie.xcodeproj', '-scheme', 'Tormie',
          '-configuration', 'Debug', '-destination', 'generic/platform=iOS Simulator',
          '-derivedDataPath', root / 'extensions', '-jobs', '1', 'CODE_SIGNING_ALLOWED=NO', 'ONLY_ACTIVE_ARCH=YES', 'build'])
    stage(root, 'writing-editor', ['bash', 'apps/ios/test-markdown-editor.sh', device])
    stage(root, 'keychain', ['bash', 'apps/ios/test-keychain.sh', device])
    stage(root, 'voice-tracking', ['bash', 'apps/ios/test-voice-tracking.sh', device])


def phone_ui(root):
    device = primary_device()
    try:
        stage(root, 'iphone-ui', ['python3', 'apps/ios/Tests/InteractionAudit/run.py', '--artifact', root,
              '--phase', 'ci', '--device', device, '--fresh-app', '--inside-session', '--pause-exception-reason',
              os.environ.get('TORMIE_LOCAL_CI_REASON', '')])
        summarize(root, root / 'ci.xcresult', 'iphone-ui-summary.json', 'iphone')
    finally:
        for bundle in [os.environ['TORMIE_QA_BUNDLE'], os.environ['TORMIE_QA_BUNDLE'] + '.tests.xctrunner']:
            subprocess.run(['xcrun', 'simctl', 'uninstall', device, bundle], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def watch(root):
    if not os.environ.get('DEV_IOS_SESSION_ID') or os.environ.get('DEV_IOS_PROFILE') != 'watch':
        raise SystemExit('Watch UI requires its own guarded Watch profile.')
    device = os.environ['IOS_SIMULATOR_ID']
    inventory = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', '--json']))['devices']
    matches = [item for runtime, items in inventory.items() if 'watchOS' in runtime for item in items if item['udid'] == device]
    if len(matches) != 1: raise SystemExit('The selected Watch is unavailable.')
    if matches[0]['state'] != 'Booted': command(['xcrun', 'simctl', 'boot', device])
    command(['xcrun', 'simctl', 'bootstatus', device, '-b'])
    stage(root, 'watch-ui', ['python3', 'apps/watch/Tests/run-ui.py', '--artifact', root, '--device', device, '--phase', 'ci'])
    summarize(root, root / 'watch-ui-ci/tests.xcresult', 'watch-ui-summary.json', 'watch')


def main():
    if os.environ.get('RUNNER_ENVIRONMENT') != 'self-hosted': raise SystemExit('Use the hosted workflow steps on a hosted VM.')
    if os.environ.get('GITHUB_REPOSITORY') != 'getyak/tormie': raise SystemExit('Unexpected repository.')
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip()
    if actual != os.environ.get('TORMIE_LOCAL_CI_HEAD'): raise SystemExit('Checkout differs from the reviewed head.')
    if (Path.home() / '.agent-pause').exists() and not os.environ.get('TORMIE_LOCAL_CI_REASON', '').strip():
        raise SystemExit('The host pause requires an explicit task-specific acceptance authorization.')
    command(['git', 'merge-base', '--is-ancestor', os.environ['TORMIE_LOCAL_CI_BASE'], 'HEAD'])
    if len(sys.argv) == 3:
        root = registered_artifact(sys.argv[2], os.environ.get('TORMIE_NATIVE_ARTIFACT'))
        {'--phone': phone, '--phone-ui': phone_ui, '--watch': watch}[sys.argv[1]](root)
        return
    # Resource warnings are diagnostic; the disk floor and session ownership
    # below are hard gates. No shared service is stopped on a warning.
    subprocess.run([str(STORAGE), 'resources'])
    subprocess.run([str(STORAGE), 'audit'])
    if shutil.disk_usage(REPO).free < 10 * 1024**3: raise SystemExit('Reclaim completed artifacts before native CI.')
    root = Path(subprocess.check_output([str(STORAGE), 'new-artifact', 'tormie-native-ci'], text=True).strip()).resolve()
    with open(os.environ['GITHUB_ENV'], 'a') as env: env.write('TORMIE_NATIVE_ARTIFACT=' + str(root) + '\n')
    build = REPO / 'apps/ios/build'
    if build.exists() or build.is_symlink(): raise SystemExit('Preserve the existing build directory; CI needs a fresh checkout.')
    (root / 'build').mkdir()
    build.symlink_to(root / 'build', target_is_directory=True)
    env = os.environ.copy()
    env.update(IOS_XCODE_JOBS='1', TORMIE_QA_XCODE_JOBS='1', TORMIE_QA_BUNDLE='com.tormie.qa.ci' + env['GITHUB_RUN_ID'],
               TORMIE_EXTENSION_BUILD_ROOT=str(root / 'extensions'), TORMIE_NATIVE_ARTIFACT=str(root))
    # The session manager closes a task-owned boot after device smoke checks.
    # XCTest then owns its own session and the manager preserves borrowed devices.
    for phase in ('--phone', '--phone-ui'):
        command([GUARD, 'run', '--profile', 'primary', '--timeout', '2000', '--',
                 sys.executable, __file__, phase, root], env=env)
    command([GUARD, 'run', '--profile', 'watch', '--reason', 'Tormie real serial GitHub CI Watch UI', '--timeout', '600',
             '--', sys.executable, __file__, '--watch', root], env=env)


if __name__ == '__main__':
    main()
