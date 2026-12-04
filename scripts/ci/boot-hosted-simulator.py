"""Boot an existing simulator on an isolated GitHub-hosted worker."""
import json
import os
import subprocess
import sys


def main():
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
        raise SystemExit('This device selector requires a GitHub-hosted Actions worker.')
    device_type, runtime = {
        'iphone': ('iPhone', 'iOS-26'),
        'watch': ('Apple Watch SE 3 (40mm)', 'watchOS-26'),
    }[sys.argv[1]]
    devices = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '--json']))['devices']
    choices = [device for identifier, items in devices.items() if runtime in identifier
               for device in items if device.get('isAvailable') and device['name'].startswith(device_type)]
    choices.sort(key=lambda device: (device['state'] != 'Booted', 'Pro' not in device['name'], device['name']))
    if not choices:
        raise SystemExit(f'No available {device_type} simulator for {runtime} on this runner.')
    device = choices[0]
    udid = device['udid']
    if device['state'] != 'Booted':
        subprocess.run(['xcrun', 'simctl', 'boot', udid], check=True)
    subprocess.run(['xcrun', 'simctl', 'bootstatus', udid, '-b'], check=True, stdout=sys.stderr)
    print(f'TORMIE_CI_DEVICE={udid}')


if __name__ == '__main__':
    main()
